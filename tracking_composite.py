"""Tracking Composite Helper — Blender のカメラトラッキング合成を自動化するアドオン／スクリプト。

実写フッテージを読み込み、
  1. 特徴点の自動検出とトラッキング
  2. カメラソルブ（誤差の大きいトラックを自動で間引いて再ソルブ）
  3. 床面の自動検出（向き・原点・スケール合わせ）
  4. シャドウキャッチャー床・ライト・サンプルの CG オブジェクト配置
  5. 実写と CG を重ねるコンポジット、レンダー／動画書き出し設定
までを行う。

使い方は 3 通り（詳しくは README.md）:

A. アドオンとして使う（おすすめ）
   編集 > プリファレンス > アドオン > 右上の ▼ > 「ディスクからインストール」でこのファイルを選ぶ。
   ムービークリップエディターのサイドバー（N キー）に「Track Comp」タブが出る。

B. テキストエディターで開いて「スクリプト実行」
   アドオンとして登録され、A と同じパネルが出る。

C. コマンドラインで全自動
   blender -b --python tracking_composite.py -- footage.mp4 --out render.mp4

対応: Blender 4.2 以降（5.x で動作確認）。
"""

bl_info = {
    "name": "Tracking Composite Helper",
    "author": "tracking-composite contributors",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "ムービークリップエディター > サイドバー (N) > Track Comp",
    "description": "自動トラッキング・カメラソルブ・床合わせ・シャドウキャッチャー・合成ノードを一括セットアップ",
    "category": "Video Tools",
}

import argparse
import math
import os
import random
import sys
from contextlib import contextmanager

import bpy
import numpy as np
from mathutils import Matrix, Vector

RIG_COLLECTION = "TC Rig"        # カメラ・床・ライト（再構築のたびに作り直す）
CG_COLLECTION = "TC CG"          # 合成する CG（既にあれば触らない）
COMPOSITOR_NAME = "Tracking Composite"
CAMERA_NAME = "TC Camera"
FLOOR_NAME = "TC Shadow Catcher"


def log(msg):
    print(f"[TrackComp] {msg}")


# ----------------------------------------------------------------------------
# 共通ユーティリティ
# ----------------------------------------------------------------------------

def _odd(v):
    v = int(round(v))
    return v if v % 2 else v + 1


@contextmanager
def clip_editor_context(clip):
    """トラッキング系オペレーター（bpy.ops.clip.*）を呼べるコンテキストを用意する。

    ムービークリップエディターが開いていなければ、一番大きいエリアを一時的に
    切り替えて使い、終わったら元に戻す。
    """
    ctx = bpy.context
    wm = ctx.window_manager
    window = ctx.window or (wm.windows[0] if wm.windows else None)
    screen = window.screen if window else ctx.screen
    if screen is None:
        raise RuntimeError("UI の画面が見つかりません（ファクトリー設定の .blend から実行してください）")

    area = ctx.area if (ctx.area and ctx.area.type == "CLIP_EDITOR") else None
    if area is None:
        area = next((a for a in screen.areas if a.type == "CLIP_EDITOR"), None)
    restore_ui_type = None
    if area is None:
        candidates = [a for a in screen.areas if a != ctx.area] or list(screen.areas)
        area = max(candidates, key=lambda a: a.width * a.height)
        restore_ui_type = area.ui_type
        area.ui_type = "CLIP_EDITOR"

    space = area.spaces.active
    space.clip = clip
    space.mode = "TRACKING"
    space.view = "CLIP"
    region = next(r for r in area.regions if r.type == "WINDOW")
    override = {"area": area, "region": region, "space_data": space, "screen": screen}
    if window is not None:
        override["window"] = window
    try:
        with ctx.temp_override(**override):
            yield space
    finally:
        if restore_ui_type is not None:
            area.ui_type = restore_ui_type


def _goto_frame(scene, space, frame):
    scene.frame_current = frame
    space.clip_user.frame_current = frame


def _tracks(clip):
    return clip.tracking.objects.active.tracks


def _reconstruction(clip):
    return clip.tracking.objects.active.reconstruction


def _select_only(clip, tracks):
    names = {t.name for t in tracks}
    for t in _tracks(clip):
        t.select = t.name in names


def _delete_tracks(clip, tracks):
    if not tracks:
        return
    _select_only(clip, tracks)
    bpy.ops.clip.delete_track()


def clip_frame_range(clip):
    start = clip.frame_start
    return start, start + clip.frame_duration - 1


def track_coverage(clip):
    """フレームごとの有効なマーカー数を返す {frame: count}。"""
    start, end = clip_frame_range(clip)
    cov = {f: 0 for f in range(start, end + 1)}
    for t in _tracks(clip):
        for m in t.markers:
            if not m.mute and m.frame in cov:
                cov[m.frame] += 1
    return cov


# ----------------------------------------------------------------------------
# 1. フッテージ読み込みとシーン設定
# ----------------------------------------------------------------------------

def load_clip(path):
    path = os.path.abspath(bpy.path.abspath(path))
    if not os.path.exists(path):
        raise FileNotFoundError(path)
    for c in bpy.data.movieclips:
        if os.path.abspath(bpy.path.abspath(c.filepath)) == path:
            return c
    return bpy.data.movieclips.load(path)


def setup_scene_from_clip(scene, clip):
    """フレーム範囲・解像度・フレームレートをフッテージに合わせる。"""
    clip.frame_start = 1
    scene.active_clip = clip
    scene.frame_start, scene.frame_end = clip_frame_range(clip)
    scene.frame_current = scene.frame_start
    scene.render.resolution_x, scene.render.resolution_y = clip.size[0], clip.size[1]
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1.0

    fps = float(clip.fps or 0.0)
    if fps > 0:
        ntsc = round(fps * 1.001)
        if abs(fps - ntsc / 1.001) < 0.005 and abs(fps - round(fps)) > 0.005:
            scene.render.fps, scene.render.fps_base = ntsc, 1.001      # 29.97 / 23.976 など
        else:
            scene.render.fps, scene.render.fps_base = max(1, round(fps)), 1.0
    log(f"シーン設定: {clip.size[0]}x{clip.size[1]}, {fps:.3f}fps, "
        f"フレーム {scene.frame_start}-{scene.frame_end}")


def set_camera_intrinsics(clip, focal_mm=None, sensor_mm=None):
    cam = clip.tracking.camera
    cam.units = "MILLIMETERS"
    if sensor_mm:
        cam.sensor_width = sensor_mm
    if focal_mm:
        cam.focal_length = focal_mm


# ----------------------------------------------------------------------------
# 2. 自動トラッキング
# ----------------------------------------------------------------------------

def configure_tracking_settings(clip):
    """解像度に応じたトラッキング初期値（パターン／サーチサイズなど）を設定する。"""
    s = clip.tracking.settings
    k = max(clip.size[0], clip.size[1]) / 1920.0
    s.default_pattern_size = max(11, _odd(21 * k))
    s.default_search_size = max(s.default_pattern_size + 20, _odd(121 * k))
    s.default_margin = max(8, int(16 * k))
    s.default_motion_model = "Loc"
    s.default_pattern_match = "PREV_FRAME"
    s.use_default_brute = True
    s.use_default_normalization = False
    s.default_correlation_min = 0.85
    s.default_frames_limit = 0
    s.use_default_red_channel = s.use_default_green_channel = s.use_default_blue_channel = True


def _detect_features(clip, scene, space, frame, want_min, want_max):
    """frame で特徴点を検出。数が want_min〜want_max に収まるよう閾値を調整する。"""
    _goto_frame(scene, space, frame)
    k = max(clip.size[0], clip.size[1]) / 1920.0
    margin = max(8, int(24 * k))
    min_distance = max(20, int(90 * k))
    threshold = 0.3
    new = []
    for attempt in range(7):
        before = {t.name for t in _tracks(clip)}
        bpy.ops.clip.detect_features(placement="FRAME", margin=margin,
                                     threshold=threshold, min_distance=min_distance)
        new = [t for t in _tracks(clip) if t.name not in before]
        if want_min <= len(new) <= want_max or attempt == 6:
            break
        if len(new) < want_min:
            threshold *= 0.35
            if threshold < 1e-4:
                break
        else:
            threshold *= 2.5
        _delete_tracks(clip, new)
        new = []
    if len(new) > want_max:  # 多すぎる分は間引く
        random.Random(frame).shuffle(new)
        _delete_tracks(clip, new[want_max:])
        new = new[:want_max]
    _select_only(clip, new)
    return new


def auto_track(clip, scene=None, min_tracks=30, max_passes=12, min_track_length=10, progress=None):
    """特徴点の検出とトラッキングを、全フレームで min_tracks 本以上になるまで繰り返す。"""
    scene = scene or bpy.context.scene
    configure_tracking_settings(clip)
    start, end = clip_frame_range(clip)
    length = end - start + 1
    gap = max(4, length // 20)
    want_min, want_max = int(min_tracks * 1.5), int(min_tracks * 4)

    with clip_editor_context(clip) as space:
        tried = []
        frame = start
        for i in range(max_passes):
            new = _detect_features(clip, scene, space, frame, want_min, want_max)
            log(f"パス {i + 1}: フレーム {frame} で特徴点 {len(new)} 個を検出 → トラッキング")
            if new:
                if frame < end:
                    _goto_frame(scene, space, frame)
                    bpy.ops.clip.track_markers(backwards=False, sequence=True)
                if frame > start:
                    _select_only(clip, new)
                    _goto_frame(scene, space, frame)
                    bpy.ops.clip.track_markers(backwards=True, sequence=True)
            tried.append(frame)
            if progress:
                progress((i + 1) / max_passes)

            cov = track_coverage(clip)
            weak = [f for f, c in sorted(cov.items())
                    if c < min_tracks and all(abs(f - t) >= gap for t in tried)]
            if not weak:
                break
            frame = weak[0]

        # 短すぎるトラックを削除
        min_len = max(3, min(min_track_length, length // 3))
        for t in _tracks(clip):
            t.select = True
        bpy.ops.clip.clean_tracks(frames=min_len, error=0.0, action="DELETE_TRACK")
        _goto_frame(scene, space, start)

    cov = track_coverage(clip)
    worst = min(cov.values()) if cov else 0
    log(f"トラッキング完了: トラック {len(_tracks(clip))} 本, 1 フレームあたり最少 {worst} 本")
    return worst


# ----------------------------------------------------------------------------
# 3. カメラソルブ
# ----------------------------------------------------------------------------

def solve_camera(clip, refine_focal=False, tripod=False, target_error=0.3,
                 clean_iterations=3, scene=None):
    """カメラソルブ。誤差の大きいトラックを削除して再ソルブを繰り返す。平均誤差(px)を返す。"""
    scene = scene or bpy.context.scene
    s = clip.tracking.settings
    s.use_keyframe_selection = True
    s.use_tripod_solver = tripod
    s.refine_intrinsics_focal_length = bool(refine_focal) and not tripod
    s.refine_intrinsics_principal_point = False
    s.refine_intrinsics_radial_distortion = False
    s.refine_intrinsics_tangential_distortion = False
    recon = _reconstruction(clip)

    with clip_editor_context(clip) as space:
        _goto_frame(scene, space, clip_frame_range(clip)[0])
        bpy.ops.clip.solve_camera()
        if not recon.is_valid and refine_focal:
            log("ソルブ失敗。焦点距離の推定を切って再試行します")
            s.refine_intrinsics_focal_length = False
            bpy.ops.clip.solve_camera()
        if not recon.is_valid:
            raise RuntimeError(
                "カメラソルブに失敗しました。トラックが少ない／視差が足りない可能性があります。"
                "三脚でパンしただけの素材なら tripod を有効にしてください。")
        log(f"ソルブ: 平均誤差 {recon.average_error:.3f}px, 焦点距離 {clip.tracking.camera.focal_length:.2f}mm")

        for _ in range(clean_iterations):
            err = recon.average_error
            if err <= target_error:
                break
            limit = max(target_error * 2.0, err * 2.5)
            bad = [t for t in _tracks(clip) if t.has_bundle and t.average_error > limit]
            remaining = sum(1 for t in _tracks(clip) if t.has_bundle) - len(bad)
            if not bad or remaining < 16:
                break
            _delete_tracks(clip, bad)
            bpy.ops.clip.solve_camera()
            if not recon.is_valid:
                raise RuntimeError("クリーンアップ後のソルブに失敗しました")
            log(f"誤差 {limit:.2f}px 超のトラック {len(bad)} 本を削除 → 平均誤差 {recon.average_error:.3f}px")

    return recon.average_error


def solve_quality_label(err):
    if err < 0.3:
        return "とても良い"
    if err < 0.5:
        return "良い"
    if err < 1.0:
        return "まあまあ（CG が少し滑るかも）"
    return "悪い（トラックの見直し推奨）"


# ----------------------------------------------------------------------------
# 4. 床面の自動検出（シーンの向き・原点・スケール）
# ----------------------------------------------------------------------------

def _fit_plane(points):
    """最小二乗で平面を当てはめる → (法線, 重心)。points: (N,3) ndarray"""
    c = points.mean(axis=0)
    _, _, vt = np.linalg.svd(points - c, full_matrices=False)
    return Vector(vt[-1]), Vector(c)


def _ransac_floor(pts, up, cam_mean, thr, iterations=2000, max_tilt_deg=40.0, seed=0):
    """カメラより下にある、水平に近い平面のうち点が一番多く乗るものを探す。"""
    rng = np.random.default_rng(seed)
    n_pts = len(pts)
    idx = rng.integers(0, n_pts, size=(iterations, 3))
    a, b, c = pts[idx[:, 0]], pts[idx[:, 1]], pts[idx[:, 2]]
    normals = np.cross(b - a, c - a)
    lengths = np.linalg.norm(normals, axis=1)
    ok = lengths > 1e-12
    normals = normals[ok] / lengths[ok, None]
    a = a[ok]
    normals[normals @ up < 0] *= -1.0
    d =-np.einsum("ij,ij->i", normals, a)
    ok = (normals @ up > math.cos(math.radians(max_tilt_deg))) & (normals @ cam_mean + d > 0)
    normals, d = normals[ok], d[ok]
    if len(normals) == 0:
        return None
    counts = (np.abs(pts @ normals.T + d) < thr).sum(axis=0)
    best = int(np.argmax(counts))
    return np.abs(pts @ normals[best] + d[best]) < thr


def compute_floor_alignment(clip, camera_height=1.5, seed=0):
    """再構成空間 → ワールドの変換行列を求める。

    バンドル（3D 化されたトラック点）から RANSAC で「カメラの下にある水平な面」を探し、
      - その面を Z=0 の床
      - 画面中央やや下が床に当たる点を原点
      - カメラの向きを +Y
      - 床からのカメラ高さが camera_height[m]
    になるような行列を返す。
    """
    tracking = clip.tracking
    recon = _reconstruction(clip)
    cams = list(recon.cameras)
    if not cams:
        raise RuntimeError("ソルブ済みのカメラがありません。先にカメラソルブをしてください")
    tracks = [t for t in _tracks(clip) if t.has_bundle]
    if len(tracks) < 8:
        raise RuntimeError("3D 化されたトラックが少なすぎます")

    errors = np.array([t.average_error for t in tracks])
    pts = np.array([tuple(t.bundle) for t in tracks])
    pts = pts[errors <= max(np.percentile(errors, 90), 1e-6)]    # 誤差の大きい上位 10% は使わない

    cam_pos = [c.matrix.to_translation() for c in cams]
    cam_mean = sum(cam_pos, Vector()) / len(cam_pos)
    up = sum((c.matrix.to_3x3() @ Vector((0, 1, 0)) for c in cams), Vector()).normalized()

    scale_ref = float(np.median(np.linalg.norm(pts - np.array(cam_mean), axis=1)))
    inliers = _ransac_floor(pts, np.array(up), np.array(cam_mean), thr=0.02 * scale_ref, seed=seed)
    n_inliers = int(inliers.sum()) if inliers is not None else 0

    if n_inliers >= 6:
        normal, center = _fit_plane(pts[inliers])
    else:
        log("床面が見つからないため、カメラの上方向と一番低い点群から床を推定します")
        normal = up
        low = float(np.percentile(pts @ np.array(up), 10))
        center = cam_mean - up * (cam_mean.dot(up) - low)
    if normal.dot(up) < 0:
        normal = -normal
    d = -normal.dot(center)

    # 原点: 中間フレームのカメラから「画面中央やや下」へのレイと床の交点
    mid = cams[len(cams) // 2].matrix
    fpx = tracking.camera.focal_length_pixels
    w, h = clip.size
    ray_local = Vector((0.0, (0.35 - 0.5) * h / fpx, -1.0)).normalized()
    origin_ray = mid.to_3x3() @ ray_local
    cam_o = mid.to_translation()
    denom = normal.dot(origin_ray)
    origin = None
    if denom < -1e-6:
        t = -(normal.dot(cam_o) + d) / denom
        if 0 < t < scale_ref * 5:
            origin = cam_o + origin_ray * t
    if origin is None:
        origin = center - normal * (normal.dot(center) + d)

    # 軸: Z=床の法線, Y=カメラの向きを床に投影した方向
    fwd = mid.to_3x3() @ Vector((0, 0, -1))
    y_axis = fwd - normal * fwd.dot(normal)
    if y_axis.length < 1e-6:
        y_axis = (mid.to_3x3() @ Vector((0, 1, 0)))
        y_axis -= normal * y_axis.dot(normal)
    y_axis.normalize()
    x_axis = y_axis.cross(normal).normalized()

    heights = [normal.dot(p) + d for p in cam_pos]
    cam_h = sum(heights) / len(heights)
    scale = camera_height / cam_h if cam_h > 1e-9 else 1.0

    rot = Matrix((x_axis, y_axis, normal))          # 行 = 新しい軸（R^T）
    align = Matrix.Scale(scale, 4) @ rot.to_4x4() @ Matrix.Translation(-origin)
    log(f"床面: 点 {n_inliers}/{len(pts)} 個, カメラ高さ {camera_height}m に合わせてスケール {scale:.3f}")
    return align


# ----------------------------------------------------------------------------
# 5. 合成シーンの構築
# ----------------------------------------------------------------------------

def _ensure_collection(scene, name, clear=False):
    coll = bpy.data.collections.get(name)
    if coll is None:
        coll = bpy.data.collections.new(name)
    if coll.name not in scene.collection.children:
        scene.collection.children.link(coll)
    if clear:
        for ob in list(coll.objects):
            data = ob.data
            bpy.data.objects.remove(ob, do_unlink=True)
            if data is not None and data.users == 0:
                for kind, store in ((bpy.types.Mesh, bpy.data.meshes),
                                    (bpy.types.Camera, bpy.data.cameras),
                                    (bpy.types.Light, bpy.data.lights)):
                    if isinstance(data, kind):
                        store.remove(data)
                        break
    return coll


def _link(ob, coll):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    coll.objects.link(ob)


def create_tracked_camera(scene, clip, coll, align):
    cam_data = bpy.data.cameras.new(CAMERA_NAME)
    cam = bpy.data.objects.new(CAMERA_NAME, cam_data)
    coll.objects.link(cam)

    tc = clip.tracking.camera
    w, h = clip.size
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = tc.sensor_width
    cam_data.lens = tc.focal_length
    pp = getattr(tc, "principal_point_pixels", None) or getattr(tc, "principal", None)
    if pp is not None:
        cam_data.shift_x = (0.5 * w - pp[0]) / w
        cam_data.shift_y = (0.5 * h - pp[1]) / w
    cam_data.clip_start = 0.01
    cam_data.clip_end = 1000.0

    # ビューポートで実写を背景に表示
    cam_data.show_background_images = True
    bg = cam_data.background_images.new()
    bg.source = "MOVIE_CLIP"
    bg.clip = clip
    bg.alpha = 1.0

    con = cam.constraints.new("CAMERA_SOLVER")
    con.use_active_clip = True
    cam.matrix_world = align           # 再構成空間 → ワールド（床合わせ）
    scene.camera = cam
    return cam


def create_shadow_catcher(coll, size):
    mesh = bpy.data.meshes.new(FLOOR_NAME)
    s = size / 2
    mesh.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    mesh.update()
    floor = bpy.data.objects.new(FLOOR_NAME, mesh)
    coll.objects.link(floor)
    floor.is_shadow_catcher = True     # Cycles: 影だけを実写に落とす
    floor.display_type = "WIRE"        # ビューポートで実写が見えるように
    return floor


def create_lighting(scene, coll, camera_height):
    sun_data = bpy.data.lights.new("TC Sun", "SUN")
    sun_data.energy = 3.0
    sun_data.angle = math.radians(5)
    sun = bpy.data.objects.new("TC Sun", sun_data)
    sun.rotation_euler = (math.radians(45), 0.0, math.radians(30))
    sun.location = (0, 0, camera_height * 3)
    coll.objects.link(sun)

    world = scene.world or bpy.data.worlds.new("TC World")
    scene.world = world
    if hasattr(world, "use_nodes") and not world.use_nodes:
        world.use_nodes = True
    bgn = next((n for n in world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if bgn is not None and not bgn.inputs["Color"].is_linked:
        bgn.inputs["Color"].default_value = (0.6, 0.62, 0.65, 1.0)
        bgn.inputs["Strength"].default_value = 0.5
    return sun


def _object_bounds(objs):
    lo = Vector((math.inf,) * 3)
    hi = Vector((-math.inf,) * 3)
    for ob in objs:
        if ob.type not in {"MESH", "CURVE", "SURFACE", "META", "FONT"}:
            continue
        for corner in ob.bound_box:
            v = ob.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, v))
            hi = Vector(map(max, hi, v))
    return lo, hi


def add_sample_object(coll, camera_height):
    """サンプルの CG（つやのあるスザンヌ）を原点の床の上に置く。"""
    size = camera_height * 0.25
    mesh = bpy.data.meshes.new("TC Suzanne")
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_monkey(bm)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new("TC Suzanne", mesh)
    coll.objects.link(ob)
    ob.rotation_euler = (math.radians(-20), 0, 0)      # 少しうつむかせて座らせる
    ob.scale = (size / 1.4,) * 3
    sub = ob.modifiers.new("Subdivision", "SUBSURF")
    sub.levels, sub.render_levels = 2, 2

    mat = bpy.data.materials.new("TC Glossy")
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.8, 0.25, 0.05, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.25
    mesh.materials.append(mat)

    bpy.context.view_layer.update()
    lo, hi = _object_bounds([ob])
    ob.location.z -= lo.z
    return [ob]


def import_object(path, coll):
    """モデルファイル（.glb/.gltf/.fbx/.obj/.blend）を読み込み、底面中心を原点の床に置く。"""
    path = os.path.abspath(bpy.path.abspath(path))
    ext = os.path.splitext(path)[1].lower()
    before = set(bpy.data.objects)
    if ext in {".glb", ".gltf"}:
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (src, dst):
            dst.objects = list(src.objects)
        for ob in dst.objects:
            if ob is not None and ob.type not in {"CAMERA", "LIGHT"}:
                coll.objects.link(ob)
    else:
        raise ValueError(f"未対応の形式です: {ext}")
    new = [ob for ob in bpy.data.objects if ob not in before]
    for ob in new:
        if ob.name in bpy.context.scene.objects:
            _link(ob, coll)
    bpy.context.view_layer.update()
    roots = [ob for ob in new if ob.parent is None]
    lo, hi = _object_bounds(new)
    if lo.x != math.inf:
        offset = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
        for ob in roots:
            ob.location -= offset
    log(f"モデルを読み込みました: {os.path.basename(path)}（{len(new)} オブジェクト）")
    return new


def _has_distortion(tc):
    model = getattr(tc, "distortion_model", "POLYNOMIAL")
    keys = {
        "POLYNOMIAL": ("k1", "k2", "k3"),
        "DIVISION": ("division_k1", "division_k2"),
        "NUKE": ("nuke_k1", "nuke_k2", "nuke_p1", "nuke_p2"),
        "BROWN": ("brown_k1", "brown_k2", "brown_k3", "brown_k4", "brown_p1", "brown_p2"),
    }.get(model, ("k1", "k2", "k3"))
    return any(abs(getattr(tc, k, 0.0)) > 1e-7 for k in keys)


def _compositor_tree(scene):
    """バージョン差を吸収してコンポジットのノードツリーを用意する。"""
    if hasattr(scene, "compositor_effects"):                     # Blender 5.3+
        ng = bpy.data.node_groups.get(COMPOSITOR_NAME)
        if ng is None:
            ng = bpy.data.node_groups.new(COMPOSITOR_NAME, "CompositorNodeTree")
        eff = next((e for e in scene.compositor_effects if e.node_group == ng), None)
        if eff is None:
            eff = scene.compositor_effects.new(name=COMPOSITOR_NAME)
            eff.node_group = ng
        for e in scene.compositor_effects:
            e.enable_for_render = (e == eff)
        return ng, True
    if hasattr(scene, "compositing_node_group"):                 # Blender 5.0–5.2
        ng = bpy.data.node_groups.get(COMPOSITOR_NAME)
        if ng is None:
            ng = bpy.data.node_groups.new(COMPOSITOR_NAME, "CompositorNodeTree")
        scene.compositing_node_group = ng
        return ng, True
    scene.use_nodes = True                                        # Blender 4.x
    return scene.node_tree, False


def _input(node, name, index):
    return node.inputs[name] if name in node.inputs else node.inputs[index]


def setup_compositor(scene, clip):
    """実写（Movie Clip）の上に CG（Render Layers）を Alpha Over で重ねる。"""
    tree, is_group = _compositor_tree(scene)
    nodes, links = tree.nodes, tree.links
    nodes.clear()

    plate = nodes.new("CompositorNodeMovieClip")
    plate.clip = clip
    plate.location = (-500, 250)

    rl = nodes.new("CompositorNodeRLayers")
    rl.scene = scene
    rl.location = (-500, -100)
    cg = rl.outputs["Image"]

    if _has_distortion(clip.tracking.camera):
        dist = nodes.new("CompositorNodeMovieDistortion")
        dist.clip = clip
        if "Type" in dist.inputs:
            dist.inputs["Type"].default_value = "Distort"
        else:
            dist.distortion_type = "DISTORT"
        dist.location = (-250, -100)
        links.new(cg, dist.inputs[0])
        cg = dist.outputs[0]

    over = nodes.new("CompositorNodeAlphaOver")
    over.location = (0, 100)
    links.new(plate.outputs["Image"], _input(over, "Background", 1))
    links.new(cg, _input(over, "Foreground", 2))

    if is_group:
        if not any(i.item_type == "SOCKET" and i.in_out == "OUTPUT" for i in tree.interface.items_tree):
            tree.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        out = nodes.new("NodeGroupOutput")
    else:
        out = nodes.new("CompositorNodeComposite")
    out.location = (250, 100)
    links.new(over.outputs[0], out.inputs[0])

    viewer = nodes.new("CompositorNodeViewer")
    viewer.location = (250, -100)
    links.new(over.outputs[0], viewer.inputs[0])
    if hasattr(scene.render, "use_compositing"):
        scene.render.use_compositing = True
    return tree


def setup_render(scene, samples=64):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True       # CG 以外を透明に → 実写と重ねる
    # 実写の色を変えないよう Standard に（AgX/Filmic だと実写がくすむ）
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"


def set_video_output(scene, filepath):
    ims = scene.render.image_settings
    if hasattr(ims, "media_type"):             # Blender 5.0+
        ims.media_type = "VIDEO"
    ims.file_format = "FFMPEG"
    ims.color_mode = "RGB"
    ff = scene.render.ffmpeg
    ff.format = "MPEG4"
    ff.codec = "H264"
    ff.constant_rate_factor = "HIGH"
    ff.ffmpeg_preset = "GOOD"
    scene.render.filepath = filepath


def build_composite_scene(scene, clip, camera_height=1.5, object_path=None,
                          samples=64, output_path=None):
    """ソルブ結果からレンダリングできる合成シーンを組み立てる。"""
    if not _reconstruction(clip).is_valid:
        raise RuntimeError("先にカメラソルブをしてください")
    setup_scene_from_clip(scene, clip)
    align = compute_floor_alignment(clip, camera_height)

    rig = _ensure_collection(scene, RIG_COLLECTION, clear=True)
    create_tracked_camera(scene, clip, rig, align)
    create_shadow_catcher(rig, size=camera_height * 20)
    create_lighting(scene, rig, camera_height)

    cg = _ensure_collection(scene, CG_COLLECTION)
    if object_path:
        import_object(object_path, cg)
    elif len(cg.objects) == 0:
        add_sample_object(cg, camera_height)

    setup_render(scene, samples)
    setup_compositor(scene, clip)
    if output_path:
        set_video_output(scene, output_path)
    log("合成シーンを作成しました")


# ----------------------------------------------------------------------------
# 6. three.js 用のカメラ書き出し
# ----------------------------------------------------------------------------

# Blender（Z が上）→ three.js（Y が上）: (x, y, z) → (x, z, -y)
_TO_Y_UP = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))


def _y_up(v):
    return [round(c, 6) for c in (_TO_Y_UP @ Vector(v))]


def export_threejs_camera(scene, filepath, camera=None):
    """ソルブしたカメラの動きを three.js 用の JSON に書き出す（swarm/ の魚の群れで使う）。

    座標は three.js 流（Y が上, メートル）。床は y=0、CG を置く原点は (0, 0, 0)。
    """
    import json

    cam = camera or scene.camera
    if cam is None:
        raise RuntimeError("カメラがありません。先に「合成シーンを作成」をしてください")
    q_conv = _TO_Y_UP.to_quaternion()
    res_x = scene.render.resolution_x
    res_y = scene.render.resolution_y
    data = cam.data
    fit = data.sensor_fit
    if fit == "AUTO":
        fit = "HORIZONTAL" if res_x >= res_y else "VERTICAL_BY_WIDTH"
    if fit == "VERTICAL":
        vfov = 2 * math.atan(data.sensor_height / (2 * data.lens))
    elif fit == "VERTICAL_BY_WIDTH":      # AUTO の縦長: センサー幅が縦に効く
        vfov = 2 * math.atan(data.sensor_width / (2 * data.lens))
    else:
        hfov = 2 * math.atan(data.sensor_width / (2 * data.lens))
        vfov = 2 * math.atan(math.tan(hfov / 2) * res_y / res_x)

    frames = []
    current = scene.frame_current
    for f in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(f)
        loc, rot, _scale = cam.matrix_world.decompose()
        q = q_conv @ rot
        frames.append({
            "frame": f,
            "position": _y_up(loc),
            "quaternion": [round(q.x, 7), round(q.y, 7), round(q.z, 7), round(q.w, 7)],
            "fov": round(math.degrees(vfov), 5),
        })
    scene.frame_set(current)

    points = []
    clip = scene.active_clip
    solver = next((c for c in cam.constraints if c.type == "CAMERA_SOLVER"), None)
    if clip is not None and solver is not None:
        basis = cam.matrix_basis          # 再構成空間 → ワールド（床合わせの行列）
        for t in _tracks(clip):
            if t.has_bundle:
                points.append(_y_up(basis @ Vector(t.bundle)))

    out = {
        "format": "trackcomp-camera",
        "version": 1,
        "units": "meters",
        "up": "+Y",
        "fps": scene.render.fps / scene.render.fps_base,
        "frame_start": scene.frame_start,
        "frame_end": scene.frame_end,
        "resolution": [res_x, res_y],
        "shift": [round(data.shift_x, 6), round(data.shift_y, 6)],
        "near": max(0.01, data.clip_start),
        "far": data.clip_end,
        "plate": os.path.basename(bpy.path.abspath(clip.filepath)) if clip else None,
        "frames": frames,
        "points": points,
    }
    filepath = os.path.abspath(bpy.path.abspath(filepath))
    with open(filepath, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    log(f"three.js 用カメラを書き出しました: {filepath}（{len(frames)} フレーム, 追跡点 {len(points)} 個）")
    return filepath


def run_all(scene, clip, focal_mm=None, sensor_mm=None, refine_focal=None, tripod=False,
            min_tracks=30, camera_height=1.5, object_path=None, samples=64, output_path=None):
    setup_scene_from_clip(scene, clip)
    set_camera_intrinsics(clip, focal_mm, sensor_mm)
    if refine_focal is None:
        refine_focal = focal_mm is None
    auto_track(clip, scene, min_tracks=min_tracks)
    err = solve_camera(clip, refine_focal=refine_focal, tripod=tripod, scene=scene)
    log(f"ソルブ誤差 {err:.3f}px → {solve_quality_label(err)}")
    build_composite_scene(scene, clip, camera_height, object_path, samples, output_path)
    return err


# ----------------------------------------------------------------------------
# アドオン UI
# ----------------------------------------------------------------------------

class TRACKCOMP_Props(bpy.types.PropertyGroup):
    refine_focal: bpy.props.BoolProperty(
        name="焦点距離を自動推定",
        description="撮影時の焦点距離が分からないときに ON。分かるなら OFF にしてカメラ設定に正しい値を入れる",
        default=True)
    tripod: bpy.props.BoolProperty(
        name="三脚（パンのみ）",
        description="カメラ位置が動かずに首振りだけの素材のとき ON",
        default=False)
    min_tracks: bpy.props.IntProperty(
        name="最低トラック数/フレーム", default=30, min=8, max=300,
        description="どのフレームでもこの本数以上のトラックが残るまで検出を繰り返す")
    camera_height: bpy.props.FloatProperty(
        name="カメラの高さ", default=1.5, min=0.01, unit="LENGTH",
        description="撮影時のカメラの床からの高さ。シーンのスケールがこれで決まる")
    object_path: bpy.props.StringProperty(
        name="CG モデル", subtype="FILE_PATH",
        description="合成するモデル (.glb/.gltf/.fbx/.obj/.blend)。空ならサンプルのスザンヌ")
    samples: bpy.props.IntProperty(name="サンプル数", default=64, min=1, max=4096)


def _active_clip(context):
    sd = context.space_data
    if sd is not None and sd.type == "CLIP_EDITOR" and sd.clip is not None:
        return sd.clip
    return context.scene.active_clip


class _ClipOperator:
    bl_options = {"REGISTER", "UNDO"}

    @classmethod
    def poll(cls, context):
        return _active_clip(context) is not None

    def _progress(self, context):
        wm = context.window_manager
        wm.progress_begin(0, 100)
        return lambda f: wm.progress_update(int(f * 100))

    def execute(self, context):
        clip = _active_clip(context)
        try:
            msg = self.run(context, context.scene, clip, context.scene.track_comp)
        except Exception as e:  # noqa: BLE001 — エラーはユーザーに見せる
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        finally:
            context.window_manager.progress_end()
        if msg:
            self.report({"INFO"}, msg)
        return {"FINISHED"}


class TRACKCOMP_OT_prepare(_ClipOperator, bpy.types.Operator):
    bl_idname = "trackcomp.prepare"
    bl_label = "シーンをフッテージに合わせる"
    bl_description = "フレーム範囲・解像度・フレームレートをフッテージに合わせる"

    def run(self, context, scene, clip, props):
        setup_scene_from_clip(scene, clip)
        return f"{clip.size[0]}x{clip.size[1]} / {scene.frame_end} フレーム"


class TRACKCOMP_OT_auto_track(_ClipOperator, bpy.types.Operator):
    bl_idname = "trackcomp.auto_track"
    bl_label = "自動トラッキング"
    bl_description = "特徴点を自動検出して全フレームをトラッキングする（数分かかることがあります）"

    def run(self, context, scene, clip, props):
        setup_scene_from_clip(scene, clip)
        worst = auto_track(clip, scene, props.min_tracks, progress=self._progress(context))
        return f"トラック {len(_tracks(clip))} 本（最少 {worst} 本/フレーム）"


class TRACKCOMP_OT_solve(_ClipOperator, bpy.types.Operator):
    bl_idname = "trackcomp.solve"
    bl_label = "カメラソルブ（自動クリーンアップ）"
    bl_description = "カメラの動きを解析し、誤差の大きいトラックを削除して再ソルブする"

    def run(self, context, scene, clip, props):
        err = solve_camera(clip, props.refine_focal, props.tripod, scene=scene)
        return f"平均誤差 {err:.3f}px（{solve_quality_label(err)}）"


class TRACKCOMP_OT_build(_ClipOperator, bpy.types.Operator):
    bl_idname = "trackcomp.build"
    bl_label = "合成シーンを作成"
    bl_description = "床の自動検出・カメラ・シャドウキャッチャー・ライト・CG・合成ノード・レンダー設定を作る"

    def run(self, context, scene, clip, props):
        build_composite_scene(scene, clip, props.camera_height, props.object_path or None, props.samples)
        return "合成シーンを作成しました。3D ビューポートでカメラ視点 (テンキー0) を確認してください"


class TRACKCOMP_OT_export_threejs(bpy.types.Operator):
    bl_idname = "trackcomp.export_threejs"
    bl_label = "three.js 用カメラを書き出し"
    bl_description = "ソルブしたカメラの動きを JSON に書き出す（swarm/ の魚の群れ用）"

    filepath: bpy.props.StringProperty(subtype="FILE_PATH", default="camera.json")
    filter_glob: bpy.props.StringProperty(default="*.json", options={"HIDDEN"})

    @classmethod
    def poll(cls, context):
        return context.scene.camera is not None

    def invoke(self, context, event):
        stem = bpy.path.display_name_sans_ext(bpy.data.filepath) if bpy.data.filepath else "camera"
        self.filepath = bpy.path.abspath(f"//{stem}_camera.json") if bpy.data.filepath else "camera.json"
        context.window_manager.fileselect_add(self)
        return {"RUNNING_MODAL"}

    def execute(self, context):
        try:
            path = export_threejs_camera(context.scene, self.filepath)
        except Exception as e:  # noqa: BLE001
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        self.report({"INFO"}, f"書き出しました: {path}")
        return {"FINISHED"}


class TRACKCOMP_OT_run_all(_ClipOperator, bpy.types.Operator):
    bl_idname = "trackcomp.run_all"
    bl_label = "全部まとめて実行"
    bl_description = "自動トラッキング → ソルブ → 合成シーン作成 を一気に行う"

    def run(self, context, scene, clip, props):
        focal = None if props.refine_focal else clip.tracking.camera.focal_length
        err = run_all(scene, clip, focal_mm=focal, refine_focal=props.refine_focal,
                      tripod=props.tripod, min_tracks=props.min_tracks,
                      camera_height=props.camera_height,
                      object_path=props.object_path or None, samples=props.samples)
        return f"完了: ソルブ誤差 {err:.3f}px（{solve_quality_label(err)}）"


class TRACKCOMP_PT_panel(bpy.types.Panel):
    bl_label = "Tracking Composite"
    bl_space_type = "CLIP_EDITOR"
    bl_region_type = "UI"
    bl_category = "Track Comp"

    def draw(self, context):
        layout = self.layout
        clip = _active_clip(context)
        props = context.scene.track_comp
        if clip is None:
            layout.label(text="まずフッテージを開いてください", icon="INFO")
            layout.operator("clip.open", text="フッテージを開く", icon="FILE_MOVIE")
            return

        box = layout.box()
        box.label(text="0. カメラ設定", icon="CAMERA_DATA")
        tc = clip.tracking.camera
        box.prop(tc, "sensor_width", text="センサー幅")
        row = box.row()
        row.enabled = not props.refine_focal
        row.prop(tc, "focal_length", text="焦点距離")
        box.prop(props, "refine_focal")
        box.prop(props, "tripod")
        box.operator(TRACKCOMP_OT_prepare.bl_idname, icon="SCENE_DATA")

        box = layout.box()
        box.label(text="1. トラッキング", icon="TRACKER")
        box.prop(props, "min_tracks")
        box.operator(TRACKCOMP_OT_auto_track.bl_idname, icon="PLAY")
        box.label(text=f"トラック数: {len(_tracks(clip))}")

        box = layout.box()
        box.label(text="2. ソルブ", icon="CON_CAMERASOLVER")
        box.operator(TRACKCOMP_OT_solve.bl_idname, icon="CON_CAMERASOLVER")
        recon = _reconstruction(clip)
        if recon.is_valid:
            err = recon.average_error
            box.label(text=f"平均誤差 {err:.3f}px — {solve_quality_label(err)}",
                      icon="CHECKMARK" if err < 0.5 else "ERROR")

        box = layout.box()
        box.label(text="3. 合成シーン", icon="NODE_COMPOSITING")
        box.prop(props, "camera_height")
        box.prop(props, "object_path")
        box.prop(props, "samples")
        box.operator(TRACKCOMP_OT_build.bl_idname, icon="SCENE")
        box.operator(TRACKCOMP_OT_export_threejs.bl_idname, icon="EXPORT")

        layout.separator()
        layout.operator(TRACKCOMP_OT_run_all.bl_idname, icon="FF")
        layout.label(text="仕上げ: レンダー > アニメーションレンダリング (Ctrl+F12)")


classes = (
    TRACKCOMP_Props,
    TRACKCOMP_OT_prepare,
    TRACKCOMP_OT_auto_track,
    TRACKCOMP_OT_solve,
    TRACKCOMP_OT_build,
    TRACKCOMP_OT_export_threejs,
    TRACKCOMP_OT_run_all,
    TRACKCOMP_PT_panel,
)


def register():
    for c in classes:
        bpy.utils.register_class(c)
    bpy.types.Scene.track_comp = bpy.props.PointerProperty(type=TRACKCOMP_Props)


def unregister():
    del bpy.types.Scene.track_comp
    for c in reversed(classes):
        bpy.utils.unregister_class(c)


# ----------------------------------------------------------------------------
# コマンドライン
# ----------------------------------------------------------------------------

def _parse_cli(argv):
    p = argparse.ArgumentParser(
        prog="blender -b --python tracking_composite.py --",
        description="実写フッテージを自動トラッキングして CG を合成する")
    p.add_argument("footage", help="実写の動画ファイル、または連番画像の 1 枚目")
    p.add_argument("--focal", type=float, help="焦点距離 mm（--sensor と同じ基準）。省略時は自動推定")
    p.add_argument("--sensor", type=float, default=36.0,
                   help="センサー幅 mm（既定 36 = フルサイズ換算。スマホなら換算焦点距離と組み合わせる）")
    p.add_argument("--tripod", action="store_true", help="三脚でパンしただけの素材")
    p.add_argument("--min-tracks", type=int, default=30, help="1 フレームあたりの最低トラック数")
    p.add_argument("--camera-height", type=float, default=1.5, help="撮影時のカメラの高さ (m)")
    p.add_argument("--object", help="合成するモデル (.glb/.gltf/.fbx/.obj/.blend)")
    p.add_argument("--samples", type=int, default=64, help="Cycles のサンプル数")
    p.add_argument("--out", help="書き出す動画 (.mp4)。既定: <footage>_comp.mp4")
    p.add_argument("--blend", help="保存する .blend。既定: <footage>_comp.blend")
    p.add_argument("--camera-json", help="three.js 用カメラの書き出し先。既定: <footage>_camera.json")
    p.add_argument("--no-render", action="store_true", help=".blend を保存するだけでレンダリングしない")
    p.add_argument("--percentage", type=int, default=100, help="レンダー解像度 %%（お試し用に 50 など）")
    p.add_argument("--frame-end", type=int, help="ここまでのフレームだけレンダリング（お試し用）")
    return p.parse_args(argv)


def main_cli(argv):
    args = _parse_cli(argv)
    footage = os.path.abspath(args.footage)
    stem = os.path.splitext(footage)[0]
    out = os.path.abspath(args.out or stem + "_comp.mp4")
    blend = os.path.abspath(args.blend or stem + "_comp.blend")

    scene = bpy.context.scene
    for name in ("Cube", "Light", "Camera"):     # 起動時の既定オブジェクトを削除
        ob = scene.objects.get(name)
        if ob is not None:
            bpy.data.objects.remove(ob, do_unlink=True)

    clip = load_clip(footage)
    err = run_all(scene, clip, focal_mm=args.focal, sensor_mm=args.sensor, tripod=args.tripod,
                  min_tracks=args.min_tracks, camera_height=args.camera_height,
                  object_path=args.object, samples=args.samples, output_path=out)
    scene.render.resolution_percentage = args.percentage
    if args.frame_end:
        scene.frame_end = min(scene.frame_end, args.frame_end)
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    log(f".blend を保存: {blend}")
    export_threejs_camera(scene, args.camera_json or stem + "_camera.json")
    if not args.no_render:
        log(f"レンダリング開始 → {out}")
        bpy.ops.render.render(animation=True)
        log(f"書き出し完了: {out}")
    log(f"ソルブ誤差 {err:.3f}px（{solve_quality_label(err)}）")


if __name__ == "__main__":
    if "--" in sys.argv:
        main_cli(sys.argv[sys.argv.index("--") + 1:])
    else:
        # テキストエディターから実行されたときはアドオンとして登録だけする
        try:
            unregister()
        except Exception:  # noqa: BLE001
            pass
        register()
        log("登録しました: ムービークリップエディターのサイドバー (N) > Track Comp")
