"""練習・動作確認用の「疑似実写フッテージ」を Blender で生成するスクリプト。

手持ちカメラで床と箱を撮ったような動画（MP4）と、正解のカメラ軌道（JSON）を書き出す。
自分の素材がまだ無いときの練習用、および tracking_composite.py の動作確認用。

使い方:
    blender -b --python tools/make_test_plate.py -- --out test_plate
    # => test_plate/plate.mp4, test_plate/ground_truth.json

オプション:
    --frames 96        フレーム数
    --fps 24           フレームレート
    --res 960x540      解像度
    --samples 24       Cycles のサンプル数
"""

import argparse
import json
import math
import os
import random
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--out", default="test_plate", help="出力フォルダ")
    p.add_argument("--frames", type=int, default=96)
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--res", default="960x540")
    p.add_argument("--samples", type=int, default=24)
    p.add_argument("--lens", type=float, default=28.0, help="焦点距離 mm（センサー幅 36mm 換算）")
    p.add_argument("--seed", type=int, default=7)
    return p.parse_args(argv)


def make_texture(name, size, rng, base, n_rects):
    """コーナー（特徴点）がたくさんできるように、ランダムな四角形とノイズを重ねたテクスチャ。"""
    img = np.empty((size, size, 3), np.float32)
    img[:] = base
    # 低周波のムラ
    for octave in (4, 16, 64):
        grid = rng.random((octave, octave, 1)).astype(np.float32)
        up = np.kron(grid, np.ones((size // octave, size // octave, 1), np.float32))
        img *= 0.75 + 0.5 * up
    # ランダムな紙片・タイル
    for _ in range(n_rects):
        w, h = rng.integers(size // 80, size // 18, 2)
        x, y = rng.integers(0, size - w), rng.integers(0, size - h)
        col = rng.random(3) * 0.8 + 0.1
        img[y:y + h, x:x + w] = col
    # 細かい粒状ノイズ
    img += (rng.random((size, size, 1)).astype(np.float32) - 0.5) * 0.12
    img = np.clip(img, 0.0, 1.0)

    rgba = np.ones((size, size, 4), np.float32)
    rgba[..., :3] = img
    image = bpy.data.images.new(name, size, size)
    image.pixels.foreach_set(rgba.ravel())
    image.pack()
    return image


def textured_material(name, image, scale=1.0):
    mat = bpy.data.materials.new(name)
    if hasattr(mat, "use_nodes"):
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.8
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Cubic"
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (scale, scale, scale)
    coord = nt.nodes.new("ShaderNodeTexCoord")
    nt.links.new(coord.outputs["UV"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def add_box(name, loc, size, rot_z, mat):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=(0, 0, rot_z))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = size
    bpy.ops.object.transform_apply(scale=True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.cube_project(cube_size=1.0)
    bpy.ops.object.mode_set(mode="OBJECT")
    ob.data.materials.append(mat)
    return ob


def look_at(cam_pos, target, roll=0.0):
    direction = Vector(target) - Vector(cam_pos)
    rot = direction.to_track_quat("-Z", "Y").to_matrix().to_4x4()
    return Matrix.Translation(cam_pos) @ rot @ Matrix.Rotation(roll, 4, "Z")


def set_video_output(scene, filepath, fps):
    ims = scene.render.image_settings
    if hasattr(ims, "media_type"):  # Blender 5.0+
        ims.media_type = "VIDEO"
    ims.file_format = "FFMPEG"
    ff = scene.render.ffmpeg
    ff.format = "MPEG4"
    ff.codec = "H264"
    ff.constant_rate_factor = "HIGH"
    scene.render.fps = fps
    scene.render.filepath = filepath


def main():
    args = parse_args()
    rng = np.random.default_rng(args.seed)
    random.seed(args.seed)
    res_x, res_y = (int(v) for v in args.res.lower().split("x"))
    out_dir = os.path.abspath(args.out)
    os.makedirs(out_dir, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene

    # --- セット（床・奥の壁・箱）--------------------------------------------
    floor_img = make_texture("floor_tex", 2048, rng, (0.55, 0.5, 0.45), 900)
    box_img = make_texture("box_tex", 1024, rng, (0.4, 0.45, 0.55), 250)
    floor_mat = textured_material("Floor", floor_img, scale=1.0)
    box_mat = textured_material("Box", box_img, scale=1.0)

    bpy.ops.mesh.primitive_plane_add(size=16.0, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.name = "GT_Floor"
    floor.data.materials.append(floor_mat)

    bpy.ops.mesh.primitive_plane_add(size=16.0, location=(0, 5.0, 4.0), rotation=(math.radians(90), 0, 0))
    wall = bpy.context.active_object
    wall.name = "GT_Wall"
    wall.data.materials.append(box_mat)

    add_box("Box_A", (-1.6, 1.2, 0.3), (0.6, 0.6, 0.6), 0.3, box_mat)
    add_box("Box_B", (1.8, 1.8, 0.45), (0.9, 0.7, 0.9), -0.4, box_mat)
    add_box("Box_C", (0.9, -0.6, 0.15), (0.5, 0.3, 0.3), 0.9, box_mat)
    add_box("Box_D", (-0.7, 3.0, 0.6), (1.2, 0.5, 1.2), 0.1, box_mat)

    # --- ライト -------------------------------------------------------------
    sun_data = bpy.data.lights.new("Sun", "SUN")
    sun_data.energy = 3.0
    sun_data.angle = math.radians(8)
    sun = bpy.data.objects.new("Sun", sun_data)
    sun.rotation_euler = Euler((math.radians(50), math.radians(10), math.radians(35)))
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new("World")
    scene.world = world
    if hasattr(world, "use_nodes"):
        world.use_nodes = True
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.45, 0.5, 0.6, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.6

    # --- 手持ち風カメラ -----------------------------------------------------
    cam_data = bpy.data.cameras.new("GT_Camera")
    cam_data.lens = args.lens
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = 36.0
    cam = bpy.data.objects.new("GT_Camera", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    n = args.frames
    jitter = rng.normal(0, 1, (n + 8, 6))
    # 揺れを滑らかにする（移動平均）
    kernel = np.ones(5) / 5
    jitter = np.stack([np.convolve(jitter[:, i], kernel, mode="same") for i in range(6)], 1)[4:n + 4]
    gt_frames = []
    for i in range(n):
        t = i / max(n - 1, 1)
        s = 0.5 - 0.5 * math.cos(math.pi * t)  # ease in/out
        pos = Vector((-1.8 + 3.2 * s, -4.6 + 0.5 * s, 1.45 + 0.1 * math.sin(math.pi * t)))
        pos += Vector(jitter[i, :3]) * 0.015
        target = Vector((0.3 * s - 0.1, 0.4, 0.35)) + Vector(jitter[i, 3:6]) * 0.03
        mw = look_at(pos, target, roll=float(jitter[i, 0]) * 0.01)
        frame = i + 1
        cam.matrix_world = mw
        cam.keyframe_insert("location", frame=frame)
        cam.keyframe_insert("rotation_euler", frame=frame)
        gt_frames.append({"frame": frame, "matrix_world": [list(r) for r in mw]})

    # --- レンダー設定 -------------------------------------------------------
    scene.frame_start, scene.frame_end = 1, n
    scene.render.resolution_x, scene.render.resolution_y = res_x, res_y
    scene.render.resolution_percentage = 100
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "Standard"
    plate_path = os.path.join(out_dir, "plate.mp4")
    set_video_output(scene, plate_path, args.fps)

    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out_dir, "test_plate_scene.blend"))
    bpy.ops.render.render(animation=True)

    with open(os.path.join(out_dir, "ground_truth.json"), "w") as f:
        json.dump({
            "plate": plate_path,
            "fps": args.fps,
            "resolution": [res_x, res_y],
            "lens_mm": args.lens,
            "sensor_width_mm": 36.0,
            "floor_z": 0.0,
            "frames": gt_frames,
        }, f, indent=1)
    print(f"[make_test_plate] 書き出し完了: {plate_path}")


if __name__ == "__main__":
    main()
