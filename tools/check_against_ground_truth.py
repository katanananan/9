"""make_test_plate.py で作った正解データと、tracking_composite.py の結果を比べる検証スクリプト。

使い方:
    blender -b --python tools/check_against_ground_truth.py -- test_plate/plate_comp.blend test_plate/ground_truth.json

考え方:
  推定シーンの床の上に置いた点（＝CG を置く場所）を、推定カメラで各フレームに投影すると
  画面上の軌跡ができる。本当に「床に貼り付いて」見えるなら、その軌跡は実際の（正解）シーンの
  ある 1 点を正解カメラで見た軌跡と一致するはず。そこで、
    1. その軌跡を正解カメラで三角測量して、実シーン上の 3D 点を求める
    2. その 3D 点を正解カメラで投影し直したときのズレ = CG の「滑り」（px）
    3. その 3D 点の高さ = 床から浮いて／沈んで見える量（m）
  を測る。
"""

import json
import math
import sys

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector


def gt_projection(mats, lens, sensor, res_x, res_y):
    """正解カメラ（Blender の規約: -Z が前, +Y が上）の投影関数と、三角測量用の行列を返す。"""
    fpx = lens / sensor * res_x
    cx, cy = res_x / 2.0, res_y / 2.0
    ext = []
    for m in mats:
        r = np.array(m.to_3x3().normalized())
        c = np.array(m.to_translation())
        a = r.T
        b = -a @ c
        ext.append((a, b))

    def project(x):
        out = []
        for a, b in ext:
            xc = a @ x + b
            out.append((cx + fpx * xc[0] / -xc[2], cy + fpx * xc[1] / -xc[2]))
        return np.array(out)

    def triangulate(uv):
        rows, rhs = [], []
        for (a, b), (u, v) in zip(ext, uv):
            for k, (p, cc) in enumerate(((u, cx), (v, cy))):
                rows.append(-(p - cc) * a[2] - fpx * a[k])
                rhs.append((p - cc) * b[2] + fpx * b[k])
        x, *_ = np.linalg.lstsq(np.array(rows), np.array(rhs), rcond=None)
        return x

    return project, triangulate


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    blend_path, gt_path = argv[0], argv[1]
    with open(gt_path) as f:
        gt = json.load(f)
    res_x, res_y = gt["resolution"]

    bpy.ops.wm.open_mainfile(filepath=blend_path)
    scene = bpy.context.scene
    cam = scene.camera
    frames = [fr["frame"] for fr in gt["frames"]]
    gt_mats = [Matrix(fr["matrix_world"]) for fr in gt["frames"]]
    project, triangulate = gt_projection(gt_mats, gt["lens_mm"], gt["sensor_width_mm"], res_x, res_y)

    # 推定シーンの床の上の点（原点まわり 1m 四方）と、床から 0.3m 上の点
    floor_probes = [Vector((x, y, 0.0)) for x in (-0.5, 0.0, 0.5) for y in (-0.5, 0.0, 0.5)]
    probes = floor_probes + [Vector((0.0, 0.0, 0.3))]

    tracks = {i: [] for i in range(len(probes))}
    for f in frames:
        scene.frame_set(f)
        for i, p in enumerate(probes):
            q = world_to_camera_view(scene, cam, p)
            tracks[i].append((q.x * res_x, q.y * res_y))

    slips, heights, gt_pts = [], [], []
    for i in range(len(probes)):
        uv = np.array(tracks[i])
        x = triangulate(uv)
        gt_pts.append(x)
        slips.append(np.linalg.norm(project(x) - uv, axis=1))
        if i < len(floor_probes):
            heights.append(x[2])
    slips = np.concatenate(slips)
    heights = np.array(heights)

    # スケール: 推定シーンの 1m が実シーンで何 m か
    d_est = (probes[2] - probes[6]).length
    d_gt = np.linalg.norm(gt_pts[2] - gt_pts[6])
    h_est = (probes[-1] - probes[4]).length
    h_gt = np.linalg.norm(gt_pts[-1] - gt_pts[4])
    cam_h = float(np.mean([m.to_translation().z for m in gt_mats]))

    print("=" * 64)
    print(f"焦点距離       : 推定 {cam.data.lens:.2f}mm / 正解 {gt['lens_mm']:.2f}mm")
    print(f"CG の滑り      : 平均 {slips.mean():.2f}px / 最大 {slips.max():.2f}px（{res_x}x{res_y}）")
    print(f"床の浮き・沈み : 最大 {np.abs(heights).max() * 100:.1f}cm（カメラ高さ {cam_h:.2f}m）")
    print(f"スケール       : 水平 1m → 実際 {d_gt / d_est:.3f}m, 垂直 1m → 実際 {h_gt / h_est:.3f}m")
    print("=" * 64)
    ok = (slips.max() < 1.5 and np.abs(heights).max() < 0.02 * cam_h
          and abs(d_gt / d_est - 1) < 0.1)
    print("判定:", "OK" if ok else "NG")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
