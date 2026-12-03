"""実写・人のマット・魚の PNG 連番（・海の背景）を重ねて、確認用の動画を作る。

仕上げは DaVinci Resolve / After Effects などで行うのがおすすめ。これは「ちゃんと重なるか」を
すぐ見るためのもの。必要なのは numpy, Pillow, ffmpeg だけ。

    # 魚だけ（人の後ろを回る魚は、人の形で隠す）
    python tools/composite.py footage.mp4 --layers fish_png --matte matte --out check.mp4

    # 背景を海の中に差し替えたもの（bg_####.png があれば自動で差し替え）
    python tools/composite.py footage.mp4 --layers fish_png --matte matte --out check.mp4 --water "#5daebe"

重ねる順番（下から）:
    背景を差し替えないとき:  実写 → fish_back（人の形で隠す） → fish_front
    背景を差し替えるとき:    bg → fish_back → 人（実写を切り抜き、水中の色に寄せ、light を「スクリーン」） → fish_front
"""

import argparse
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                          "stream=width,height,r_frame_rate", "-of", "json", path],
                         capture_output=True, text=True, check=True)
    s = json.loads(out.stdout)["streams"][0]
    num, _, den = s["r_frame_rate"].partition("/")
    return s["width"], s["height"], num + "/" + (den or "1")


def load_rgba(path, size):
    im = Image.open(path).convert("RGBA")
    if im.size != size:
        im = im.resize(size, Image.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255


def over(dst, src, hide=None):
    a = src[..., 3:4] if hide is None else src[..., 3:4] * (1 - hide)
    return dst * (1 - a) + src[..., :3] * a


def hex_rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255


def main():
    ap = argparse.ArgumentParser(description="実写・マット・魚（・背景）を重ねた確認用の動画を作る")
    ap.add_argument("plate", help="実写の動画")
    ap.add_argument("--layers", required=True, help="魚の PNG 連番のフォルダ（fish_front_ / fish_back_ / fish_ / bg_ / light_）")
    ap.add_argument("--matte", help="人のマットのフォルダ（tools/person_matte.py で作ったもの）")
    ap.add_argument("--out", default="composite_check.mp4")
    ap.add_argument("--start", type=int, default=1, help="実写の 1 フレーム目の番号（既定 1）")
    ap.add_argument("--water", default="#5daebe", help="背景を差し替えるとき、人を寄せる水の色")
    ap.add_argument("--light", type=float, default=0.35, help="人に重ねるゆらめく光の強さ（light_####.png）")
    ap.add_argument("--exposure", type=float, default=1.0, help="背景を差し替えるとき、人の明るさ（深い海なら 0.7 くらい）")
    args = ap.parse_args()

    w, h, rate = probe(args.plate)
    size = (w, h)
    src = subprocess.Popen(["ffmpeg", "-v", "error", "-i", args.plate, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                           stdout=subprocess.PIPE)
    dst = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
                            "-r", rate, "-i", "-", "-i", args.plate, "-map", "0:v", "-map", "1:a?", "-shortest",
                            "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", args.out],
                           stdin=subprocess.PIPE)
    water = hex_rgb(args.water)
    tint = (0.75 + 0.25 * water / max(water.max(), 1e-3)) * args.exposure     # 人を水の色に寄せる
    n = args.start - 1
    frame_bytes = w * h * 3
    while True:
        buf = src.stdout.read(frame_bytes)
        if len(buf) < frame_bytes:
            break
        n += 1
        tag = f"{n:04d}"
        plate = np.frombuffer(buf, np.uint8).reshape(h, w, 3).astype(np.float32) / 255
        f = lambda name: os.path.join(args.layers, name)
        matte = None
        if args.matte and os.path.exists(os.path.join(args.matte, f"matte_{tag}.png")):
            matte = load_rgba(os.path.join(args.matte, f"matte_{tag}.png"), size)[..., :1]

        if os.path.exists(f(f"bg_{tag}.png")):
            if matte is None:
                sys.exit("背景を差し替えるには、人のマット（--matte）が必要です")
            img = load_rgba(f(f"bg_{tag}.png"), size)[..., :3]
            if os.path.exists(f(f"fish_back_{tag}.png")):
                img = over(img, load_rgba(f(f"fish_back_{tag}.png"), size))
            # 人: 水の色に寄せ、縁に残った元の背景の色（芝の緑など）を抑え、ゆらめく光を足す
            person = plate * tint
            edge = (matte > 0.02) & (matte < 0.98)
            g = person[..., 1:2]
            person[..., 1:2] = np.where(edge, np.minimum(g, (person[..., :1] + person[..., 2:3]) * 0.55 + 0.02), g)
            person = person * 0.9 + water * 0.1
            if os.path.exists(f(f"light_{tag}.png")):
                light = load_rgba(f(f"light_{tag}.png"), size)[..., :1] * args.light
                person = 1 - (1 - person) * (1 - light)
            img = img * (1 - matte) + person * matte
        else:
            img = plate
            if os.path.exists(f(f"fish_back_{tag}.png")):
                img = over(img, load_rgba(f(f"fish_back_{tag}.png"), size), hide=matte)
        for name in (f"fish_front_{tag}.png", f"fish_{tag}.png"):
            if os.path.exists(f(name)):
                img = over(img, load_rgba(f(name), size))
        dst.stdin.write((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes())
        print(f"\r{n - args.start + 1} フレーム", end="", flush=True)
    dst.stdin.close()
    dst.wait()
    src.wait()
    print(f"\n完了: {args.out}")


if __name__ == "__main__":
    main()
