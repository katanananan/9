"""魚の大群（swarm/ のページで作った群れ・変身・トランジション）を Blender のシーンに読み込む。

ページの「Blender 用に書き出す」（または render_headless.cjs --bake）で作った
swarm_bake.json と swarm_forms.glb を、そのまま Blender のオブジェクトとアニメーションにする。
演奏シーンなど、Blender で仕上げたいカットで使う:

  - tracking_composite.py でトラッキングしたシーンに読み込めば、カメラはそのまま（実写と合う）
  - Cycles で本物の影・映り込み・被写界深度・モーションブラーが付く
  - 魚は Fish Kit の形（kit/fish/*.glb）に、泳ぐくねり（ジオメトリノード）を付ける
  - 惑星・骨・仮面・Forma の立体はページと同じ形。形が切り替わるコマ・コマ打ちもそのまま

使い方:
    # トラッキング済みのシーンに読み込んで保存
    blender shot.blend --background --python swarm/blender_import.py -- swarm_bake.json --save shot_swarm.blend

    # 固定カメラのカット（カメラも作る）。PNG 連番（透明背景, fish_####.png）までレンダリング
    blender --background --python swarm/blender_import.py -- swarm_bake.json --camera new --render fish_png/

    # Blender の画面から: 編集 > プリファレンス > アドオン > ディスクからインストールでこのファイルを入れると
    #   ファイル > インポート > Fish Swarm (.json)

オプション:
    --kit DIR        魚の glb があるフォルダ（kit/fish/*.glb の kit）。既定はこのファイルの隣の kit/
    --camera auto|new|keep
                     auto: シーンにカメラがなければ作る（既定） / new: いつも作る / keep: 作らない
    --samples N      --render のときの Cycles のサンプル数（既定 64）
    --save FILE      読み込んだシーンを .blend に保存
    --matte DIR      人のマット（tools/person_matte.py の matte_####.png）。人の位置に見えない板を立てて、
                     人より奥を通る物を人の形で隠す（演奏者のまわりを回る）。--matte-distance で人までの距離 (m)
    --render DIR     DIR/fish_####.png に透明背景でレンダリング（tools/composite.py の --layers にそのまま使える）
"""

bl_info = {
    "name": "Fish Swarm import",
    "author": "fish swarm",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "File > Import > Fish Swarm (.json)",
    "description": "swarm/ のページで作った魚の大群・変身・トランジションを読み込む",
    "category": "Import-Export",
}

import json
import math
import os
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

# three.js（Y が上）→ Blender（Z が上）: (x, y, z) → (x, -z, y)
C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
C_INV = C.inverted()
CONSTANT, LINEAR = 0, 1
SWARM = "Swarm"
ASSETS = "Swarm_Assets"


def log(msg):
    print(f"[swarm] {msg}", flush=True)


# ---------------------------------------------------------------------------------------------- コレクション
def _collection(scene, name, clear=False):
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
    if coll.name not in scene.collection.children:
        scene.collection.children.link(coll)
    if clear:
        for ob in list(coll.objects):
            ad = ob.animation_data
            if ad and ad.action and ad.action.users <= 1:
                bpy.data.actions.remove(ad.action)
            bpy.data.objects.remove(ob, do_unlink=True)
    return coll


def _exclude(scene, coll):
    def find(lc):
        if lc.collection == coll:
            return lc
        for c in lc.children:
            r = find(c)
            if r:
                return r
        return None
    for vl in scene.view_layers:
        lc = find(vl.layer_collection)
        if lc:
            lc.exclude = True
    coll.hide_render = True


# ---------------------------------------------------------------------------------------------- 形の読み込み
def _import_glb(path, coll):
    """glb を読み込み、{オブジェクト名: メッシュ} を返す（オブジェクトは assets コレクションへ）"""
    if not hasattr(bpy.ops.import_scene, "gltf"):
        import addon_utils
        addon_utils.enable("io_scene_gltf2", default_set=True)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    out = {}
    for ob in set(bpy.data.objects) - before:
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        coll.objects.link(ob)
        if ob.type == "MESH":
            out[ob.name.split(".")[0]] = ob.data
    return out


def _fish_material(mat):
    """ページと同じように、ひれの透明なところはくっきり抜く（半透明にしない）。てかりも少し抑える"""
    if mat is None or mat.node_tree is None:
        return
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return
    a = bsdf.inputs["Alpha"]
    if a.is_linked and a.links[0].from_node.type != "MATH":
        src = a.links[0].from_socket
        clip = nt.nodes.new("ShaderNodeMath")
        clip.operation = "GREATER_THAN"
        clip.inputs[1].default_value = 0.5
        nt.links.new(src, clip.inputs[0])
        nt.links.new(clip.outputs[0], a)
    bsdf.inputs["Roughness"].default_value = max(bsdf.inputs["Roughness"].default_value, 0.5)
    spec = bsdf.inputs.get("Specular IOR Level")
    if spec is not None:
        spec.default_value = 0.35
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "DITHERED"


class Assets:
    def __init__(self, scene, bake_dir, bake, kit):
        self.coll = _collection(scene, ASSETS)
        _exclude(scene, self.coll)
        self.kit = kit
        self.meshes = {}
        if bake.get("forms_glb"):
            path = os.path.join(bake_dir, bake["forms_glb"])
            if os.path.exists(path):
                self.meshes.update(_import_glb(path, self.coll))
            else:
                log(f"形のファイルがありません: {path}（惑星・骨・仮面・Forma の立体は読み込まれません）")

    def mesh(self, asset):
        if asset in self.meshes:
            return self.meshes[asset]
        if asset.startswith("fish:"):
            sid = asset[5:]
            path = os.path.join(self.kit, "fish", f"{sid}.glb")
            if not os.path.exists(path):
                log(f"魚の形がありません: {path}")
                self.meshes[asset] = None
                return None
            got = _import_glb(path, self.coll)
            me = next(iter(got.values()), None)
            if me is not None:
                me.name = f"fish_{sid}"
                for mat in me.materials:
                    _fish_material(mat)
            self.meshes[asset] = me
            return me
        log(f"形がありません: {asset}")
        self.meshes[asset] = None
        return None


# ---------------------------------------------------------------------------------------------- 泳ぎのくねり
def swim_node_group():
    """Fish Kit のくねりと同じ式: 体の横方向へ L * amp * A(s) * sin(2π(s/λ - cycle)) + 曲がり"""
    name = "Swarm Swim"
    ng = bpy.data.node_groups.get(name)
    if ng:
        return ng
    ng = bpy.data.node_groups.new(name, "GeometryNodeTree")
    it = ng.interface
    it.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    it.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    for n in ("Cycle", "Amp", "Bend", "Snout", "Length", "Lambda", "Head"):
        it.new_socket(n, in_out="INPUT", socket_type="NodeSocketFloat")
    it.new_socket("Env", in_out="INPUT", socket_type="NodeSocketVector")
    N, L = ng.nodes, ng.links
    gi = N.new("NodeGroupInput")
    go = N.new("NodeGroupOutput")
    pos = N.new("GeometryNodeInputPosition")
    sep = N.new("ShaderNodeSeparateXYZ")
    env = N.new("ShaderNodeSeparateXYZ")
    L.new(pos.outputs[0], sep.inputs[0])
    L.new(gi.outputs["Env"], env.inputs[0])

    def m(op, a, b=None, c=None):
        node = N.new("ShaderNodeMath")
        node.operation = op
        for i, v in enumerate((a, b, c)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                node.inputs[i].default_value = v
            else:
                L.new(v, node.inputs[i])
        return node.outputs[0]

    x = sep.outputs["X"]
    s = m("DIVIDE", m("SUBTRACT", gi.outputs["Snout"], x), gi.outputs["Length"])      # 頭 0 → 尾 1
    A = m("ADD", m("ADD", m("MULTIPLY", env.outputs["X"], gi.outputs["Head"]),
                   m("MULTIPLY", env.outputs["Y"], s)),
          m("MULTIPLY", env.outputs["Z"], m("MULTIPLY", s, s)))
    wave = m("SINE", m("MULTIPLY", m("SUBTRACT", m("DIVIDE", s, gi.outputs["Lambda"]), gi.outputs["Cycle"]), 2 * math.pi))
    h = m("MULTIPLY", m("MULTIPLY", gi.outputs["Length"], gi.outputs["Amp"]), m("MULTIPLY", A, wave))
    bx = m("MULTIPLY", m("SUBTRACT", s, 0.35), gi.outputs["Length"])
    h = m("ADD", h, m("MULTIPLY", m("MULTIPLY", gi.outputs["Bend"], 0.5), m("MULTIPLY", bx, bx)))
    # three.js の z（体の横）→ Blender の -y
    comb = N.new("ShaderNodeCombineXYZ")
    L.new(m("MULTIPLY", h, -1.0), comb.inputs["Y"])
    sp = N.new("GeometryNodeSetPosition")
    L.new(gi.outputs["Geometry"], sp.inputs["Geometry"])
    L.new(comb.outputs[0], sp.inputs["Offset"])
    L.new(sp.outputs[0], go.inputs[0])
    return ng


def _socket(mod, name):
    ng = mod.node_group
    item = next(i for i in ng.interface.items_tree if getattr(i, "in_out", "") == "INPUT" and i.name == name)
    props = getattr(mod, "properties", None)
    if props is not None and hasattr(props, "inputs"):            # Blender 5 以降
        p = getattr(props.inputs, item.identifier)
        return p, p.path_from_id("value")
    return None, f'modifiers["{mod.name}"]["{item.identifier}"]'   # Blender 4


def _set_input(ob, mod, name, value):
    p, path = _socket(mod, name)
    if p is not None:
        p.value = value
    else:
        mod[path.split('"]["')[1][:-2]] = value
    return path


# ---------------------------------------------------------------------------------------------- キーフレーム
def _keys(action, ob, path, index, frames, values, interp):
    fc = action.fcurve_ensure_for_datablock(ob, path, index=index) if hasattr(action, "fcurve_ensure_for_datablock") \
        else action.fcurves.new(path, index=index)
    kp = fc.keyframe_points
    kp.add(len(frames))
    co = [0.0] * (2 * len(frames))
    co[0::2] = frames
    co[1::2] = values
    kp.foreach_set("co", co)
    kp.foreach_set("interpolation", [interp] * len(frames))
    fc.update()


def _matrix(m12):
    c0, c1, c2, t = m12[0:3], m12[3:6], m12[6:9], m12[9:12]
    m = Matrix(((c0[0], c1[0], c2[0], t[0]), (c0[1], c1[1], c2[1], t[1]), (c0[2], c1[2], c2[2], t[2]), (0, 0, 0, 1)))
    return C @ m @ C_INV


def build_slot(scene, coll, assets, bake, slot, swim_ng, species):
    me = assets.mesh(slot["asset"])
    if me is None:
        return None
    f0 = bake["frame_start"]
    vis = slot["v"]
    n = len(vis)
    name = f"{slot['asset'].replace('fish:', '')}_{slot['item']:04d}"
    ob = bpy.data.objects.new(name, me)
    coll.objects.link(ob)
    ob.rotation_mode = "QUATERNION"
    step = bake.get("step", 1) > 1
    motion = CONSTANT if step else LINEAR

    frames, locs, rots, scales = [], [], [], []
    prev_q = None
    k = 0
    for i in range(n):
        if vis[i] != "1":
            continue
        loc, q, sc = _matrix(slot["m"][k * 12:(k + 1) * 12]).decompose()
        k += 1
        if prev_q is not None and prev_q.dot(q) < 0:
            q.negate()
        prev_q = q
        frames.append(f0 + i)
        locs.append(loc)
        rots.append(q)
        scales.append(sc)
    if not frames:
        bpy.data.objects.remove(ob)
        return None
    ob.location, ob.rotation_quaternion, ob.scale = locs[0], rots[0], scales[0]

    ad = ob.animation_data_create()
    act = bpy.data.actions.new(name)
    ad.action = act
    for j in range(3):
        _keys(act, ob, "location", j, frames, [v[j] for v in locs], motion)
    for j in range(4):
        _keys(act, ob, "rotation_quaternion", j, frames, [q[j] for q in rots], motion)
    # 見えないフレームは大きさ 0（切り替わりはコマで、補間しない）
    sframes, svals = [], [[], [], []]
    k = 0
    for i in range(n):
        sframes.append(f0 + i)
        if vis[i] == "1":
            for j in range(3):
                svals[j].append(scales[k][j])
            k += 1
        else:
            for j in range(3):
                svals[j].append(0.0)
    for j in range(3):
        _keys(act, ob, "scale", j, sframes, svals[j], CONSTANT)

    if slot.get("sw") and swim_ng is not None:
        sp = species.get(slot["asset"][5:])
        if sp:
            mod = ob.modifiers.new("Swim", "NODES")
            mod.node_group = swim_ng
            for key, sock in (("snout", "Snout"), ("length", "Length"), ("lambda", "Lambda"), ("head", "Head")):
                _set_input(ob, mod, sock, float(sp[key]))
            _set_input(ob, mod, "Env", tuple(sp["env"]))
            sw = slot["sw"]
            for j, sock in enumerate(("Cycle", "Amp", "Bend")):
                path = _set_input(ob, mod, sock, float(sw[j]))
                _keys(act, ob, path, 0, frames, sw[j::3], motion)
    return ob


# ---------------------------------------------------------------------------------------------- カメラ・光
def build_camera(scene, coll, bake):
    cam_data = bpy.data.cameras.new("SwarmCamera")
    cam = bpy.data.objects.new("SwarmCamera", cam_data)
    coll.objects.link(cam)
    w, h = bake["resolution"]
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = 100
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = 36
    sx, sy = bake.get("shift", [0, 0])
    cam_data.shift_x, cam_data.shift_y = sx, sy
    cam.rotation_mode = "QUATERNION"
    act = bpy.data.actions.new("SwarmCamera")
    cam.animation_data_create().action = act
    cad = cam_data.animation_data_create()
    lact = bpy.data.actions.new("SwarmCameraLens")
    cad.action = lact
    frames, locs, rots, lens = [], [], [], []
    prev = None
    for fr in bake["camera"]:
        x, y, z = fr["position"]
        qx, qy, qz, qw = fr["quaternion"]
        m = C @ (Matrix.Translation((x, y, z)) @ Quaternion((qw, qx, qy, qz)).to_matrix().to_4x4())
        loc, q, _ = m.decompose()
        if prev is not None and prev.dot(q) < 0:
            q.negate()
        prev = q
        vfov = math.radians(fr["fov"])
        hfov = 2 * math.atan(math.tan(vfov / 2) * w / h)
        frames.append(fr["frame"])
        locs.append(loc)
        rots.append(q)
        lens.append(18 / math.tan(hfov / 2))
    for j in range(3):
        _keys(act, cam, "location", j, frames, [v[j] for v in locs], LINEAR)
    for j in range(4):
        _keys(act, cam, "rotation_quaternion", j, frames, [q[j] for q in rots], LINEAR)
    _keys(lact, cam_data, "lens", 0, frames, lens, LINEAR)
    dof = bake.get("dof")
    if dof:
        cam_data.dof.use_dof = True
        cam_data.dof.aperture_fstop = dof["fNumber"]
        if dof.get("focus", 0) > 0:
            cam_data.dof.focus_distance = dof["focus"]
        else:   # ページと同じ: 人の胸の高さ（原点の 1m 上）にピント
            focus = bpy.data.objects.new("Swarm_Focus", None)
            focus.location = (0, 0, 1)
            coll.objects.link(focus)
            cam_data.dof.focus_object = focus
    scene.camera = cam
    return cam


def build_sun(coll, bake):
    s = bake.get("sun")
    if not s:
        return None
    az, el = math.radians(s["azimuth"]), math.radians(s["elevation"])
    to_sun = C.to_3x3() @ Vector((math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)))
    data = bpy.data.lights.new("SwarmSun", "SUN")
    data.energy = 3.0 * s.get("intensity", 1.0)
    col = s.get("color", "#ffffff").lstrip("#")
    data.color = _hex(col)
    data.angle = math.radians(2)
    sun = bpy.data.objects.new("SwarmSun", data)
    sun.rotation_mode = "QUATERNION"
    sun.rotation_quaternion = (-to_sun).to_track_quat("-Z", "Y")
    sun.location = to_sun * 10
    coll.objects.link(sun)
    return sun


def _hex(c):
    c = c.lstrip("#")
    return tuple(int(c[i:i + 2], 16) / 255 for i in (0, 2, 4))


def build_world(scene, bake):
    """まわりの光（ページの「空の色」）。実写に映り込む環境があるなら HDRI に置き換えるとなじむ"""
    s = bake.get("sky")
    if not s:
        return None
    world = bpy.data.worlds.new("SwarmSky")
    if world.node_tree is None:
        world.use_nodes = True
    nt = world.node_tree
    bg = next(n for n in nt.nodes if n.type == "BACKGROUND")
    srgb = [c ** 2.2 for c in _hex(s["color"])]
    bg.inputs["Color"].default_value = (*srgb, 1)
    bg.inputs["Strength"].default_value = 0.6 * s.get("intensity", 1.0)
    scene.world = world
    return world


# ---------------------------------------------------------------------------------------------- 人の後ろに回す
def add_person_holdout(scene, matte_dir, distance=None, camera=None):
    """人のマット（tools/person_matte.py の matte_####.png）を、人の位置に立てた「見えない板」にする。

    板より奥の物は、マットが白い（人がいる）ところで隠れる = 人の後ろを回る。手前の物はそのまま。
    板はカメラに貼り付いて、いつも画面いっぱい・人の距離（既定: カメラから原点の 1m 上までの奥行き）に立つ。
    """
    cam = camera or scene.camera
    if cam is None:
        raise RuntimeError("カメラがありません")
    files = sorted(f for f in os.listdir(matte_dir) if f.startswith("matte_") and f.endswith(".png"))
    if not files:
        raise RuntimeError(f"マットがありません: {matte_dir}/matte_####.png")
    last = int(files[-1][6:-4])
    coll = _collection(scene, SWARM)
    old = bpy.data.objects.get("Swarm_PersonHoldout")
    if old:
        bpy.data.objects.remove(old, do_unlink=True)

    img = bpy.data.images.load(os.path.join(os.path.abspath(matte_dir), files[0]), check_existing=True)
    img.source = "SEQUENCE"
    img.colorspace_settings.name = "Non-Color"
    mat = bpy.data.materials.new("Swarm_PersonHoldout")
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    tex.interpolation = "Linear"
    tex.extension = "CLIP"
    tex.image_user.frame_start = 1          # 画像の番号 = フレーム番号
    tex.image_user.frame_offset = 0
    tex.image_user.frame_duration = last
    tex.image_user.use_auto_refresh = True
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(tex.outputs["Color"], mix.inputs["Fac"])
    nt.links.new(nt.nodes.new("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[1])
    nt.links.new(nt.nodes.new("ShaderNodeHoldout").outputs[0], mix.inputs[2])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(mix.outputs[0], out.inputs["Surface"])

    me = bpy.data.meshes.new("Swarm_PersonHoldout")
    me.from_pydata([(-0.5, -0.5, 0), (0.5, -0.5, 0), (0.5, 0.5, 0), (-0.5, 0.5, 0)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    for li, (u, v) in zip(range(4), ((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[li].uv = (u, v)
    me.materials.append(mat)
    card = bpy.data.objects.new("Swarm_PersonHoldout", me)
    coll.objects.link(card)
    card.parent = cam
    card.matrix_parent_inverse = Matrix.Identity(4)
    for attr in ("visible_shadow", "visible_glossy", "visible_diffuse", "visible_transmission", "visible_volume_scatter"):
        if hasattr(card, attr):
            setattr(card, attr, False)

    act = bpy.data.actions.new("Swarm_PersonHoldout")
    card.animation_data_create().action = act
    rx, ry = scene.render.resolution_x, scene.render.resolution_y
    target = Vector((0, 0, 1))
    frames, cols = [], [[] for _ in range(5)]
    current = scene.frame_current
    for f in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(f)
        mw = cam.matrix_world
        fwd = -(mw.to_3x3() @ Vector((0, 0, 1))).normalized()
        d = distance if distance else max((target - mw.translation).dot(fwd), 0.2)
        data = cam.data
        fit = data.sensor_fit
        if fit == "AUTO":
            fit = "HORIZONTAL" if rx >= ry else "VERTICAL"
        if fit == "VERTICAL":
            h = d * data.sensor_height / data.lens
            w = h * rx / ry
            big = h
        else:
            w = d * data.sensor_width / data.lens
            h = w * ry / rx
            big = w
        frames.append(f)
        for col, v in zip(cols, (data.shift_x * big, data.shift_y * big, -d, w, h)):
            col.append(v)
    scene.frame_set(current)
    for j in range(3):
        _keys(act, card, "location", j, frames, cols[j], LINEAR)
    for j in range(2):
        _keys(act, card, "scale", j, frames, cols[3 + j], LINEAR)
    log(f"人の後ろに回す板を作りました（マット {files[0]} 〜 {files[-1]}）")
    return card


# ---------------------------------------------------------------------------------------------- 本体
def default_kit():
    here = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else ""
    return os.path.join(here, "kit")


def import_bake(path, scene=None, kit=None, camera="auto"):
    scene = scene or bpy.context.scene
    path = os.path.abspath(bpy.path.abspath(path))
    with open(path, encoding="utf-8") as fh:
        bake = json.load(fh)
    if bake.get("format") != "swarm-bake":
        raise RuntimeError(f"swarm_bake.json ではありません: {path}")
    bake_dir = os.path.dirname(path)
    kit = kit or default_kit()
    if not os.path.isdir(os.path.join(kit, "fish")) and os.path.isdir(os.path.join(bake_dir, "kit", "fish")):
        kit = os.path.join(bake_dir, "kit")

    scene.render.fps = int(round(bake["fps"]))
    scene.render.fps_base = scene.render.fps / bake["fps"]
    scene.frame_start, scene.frame_end = bake["frame_start"], bake["frame_end"]

    coll = _collection(scene, SWARM, clear=True)
    assets = Assets(scene, bake_dir, bake, kit)
    swim_ng = swim_node_group()
    species = bake.get("species", {})
    slots = bake["slots"]
    made = 0
    for i, slot in enumerate(slots):
        if build_slot(scene, coll, assets, bake, slot, swim_ng, species):
            made += 1
        if (i + 1) % 200 == 0:
            log(f"{i + 1}/{len(slots)}")

    has_cam = scene.camera is not None
    if camera == "new" or (camera == "auto" and not has_cam):
        build_camera(scene, coll, bake)
        log("カメラを作りました（ページのカメラと同じ動き・画角）")
    if not any(o.type == "LIGHT" for o in scene.objects):
        build_sun(coll, bake)
        log("太陽を作りました（ページの太陽の向き）")
    if scene.world is None:
        build_world(scene, bake)
        # 実写（sRGB）に重ねるので、色はそのまま出す（AgX / Filmic だと魚の色が薄くなる）
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    scene.render.film_transparent = True
    log(f"読み込み完了: {made} 個（フレーム {bake['frame_start']}〜{bake['frame_end']}"
        f"{'、' + str(bake['step']) + ' コマ打ち' if bake.get('step', 1) > 1 else ''}）")
    return coll


def render_png(scene, out_dir, samples=64):
    out_dir = os.path.abspath(bpy.path.abspath(out_dir))
    os.makedirs(out_dir, exist_ok=True)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.filepath = os.path.join(out_dir, "fish_####")
    bpy.ops.render.render(animation=True, scene=scene.name)
    log(f"レンダリング完了: {out_dir}/fish_####.png")


# ---------------------------------------------------------------------------------------------- アドオン
try:
    from bpy_extras.io_utils import ImportHelper
except ImportError:      # pragma: no cover
    ImportHelper = object


class SWARM_OT_import(bpy.types.Operator, ImportHelper):
    bl_idname = "import_scene.fish_swarm"
    bl_label = "Fish Swarm を読み込む"
    bl_options = {"REGISTER", "UNDO"}
    filename_ext = ".json"
    filter_glob: bpy.props.StringProperty(default="*.json", options={"HIDDEN"})
    kit: bpy.props.StringProperty(name="魚のフォルダ (kit)", subtype="DIR_PATH", default="")
    camera: bpy.props.EnumProperty(name="カメラ", default="auto", items=(
        ("auto", "なければ作る", ""), ("new", "いつも作る", ""), ("keep", "作らない", "")))

    def execute(self, context):
        try:
            import_bake(self.filepath, context.scene, self.kit or None, self.camera)
        except Exception as e:
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        return {"FINISHED"}


def _menu(self, context):
    self.layout.operator(SWARM_OT_import.bl_idname, text="Fish Swarm (.json)")


def register():
    bpy.utils.register_class(SWARM_OT_import)
    bpy.types.TOPBAR_MT_file_import.append(_menu)


def unregister():
    bpy.types.TOPBAR_MT_file_import.remove(_menu)
    bpy.utils.unregister_class(SWARM_OT_import)


# ---------------------------------------------------------------------------------------------- コマンドライン
def main_cli(argv):
    import argparse
    ap = argparse.ArgumentParser(prog="blender --python swarm/blender_import.py --",
                                 description="swarm_bake.json を Blender に読み込む")
    ap.add_argument("bake")
    ap.add_argument("--kit")
    ap.add_argument("--camera", choices=("auto", "new", "keep"), default="auto")
    ap.add_argument("--matte", help="人のマットのフォルダ（matte_####.png）。人の後ろを通る物を人の形で隠す")
    ap.add_argument("--matte-distance", type=float, help="人までの距離 (m)。省略でカメラから原点までの奥行き")
    ap.add_argument("--save")
    ap.add_argument("--render")
    ap.add_argument("--samples", type=int, default=64)
    args = ap.parse_args(argv)
    if not bpy.data.filepath:       # .blend を開かずに起動したら、最初の立方体などのない空のシーンから
        bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    import_bake(args.bake, scene, args.kit, args.camera)
    if args.matte:
        add_person_holdout(scene, args.matte, args.matte_distance)
    if args.save:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args.save))
        log(f"保存しました: {args.save}")
    if args.render:
        render_png(scene, args.render, args.samples)


if __name__ == "__main__":
    if "--" in sys.argv:
        main_cli(sys.argv[sys.argv.index("--") + 1:])
    else:
        register()
