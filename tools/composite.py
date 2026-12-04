"""実写・人のマット・魚の PNG 連番（・海の背景）を重ねて、確認用の動画を作る。

仕上げは DaVinci Resolve / After Effects などで行うのがおすすめ。これは「ちゃんと重なるか」を
すぐ見るためのもの。必要なのは numpy, Pillow, ffmpeg だけ。

    # 魚だけ（人の後ろを回る魚は、人の形で隠す）
    python tools/composite.py footage.mp4 --layers fish_png --matte matte --out check.mp4

    # 背景を海の中に差し替えたもの（bg_####.png があれば自動で差し替え）
    python tools/composite.py footage.mp4 --layers fish_png --matte matte --out check.mp4 --water "#5daebe"

    # トランジションで次のカットへ（飛んでくる物が通ったところから次のカットに変わる）
    python tools/composite.py shotA.mp4 --matte matteA --layers fish_png --out check.mp4 \
        --next shotB.mp4 --next-matte matteB --wipe-out wipe

    # 演奏シーンの背景に混ぜる（群れを全部、人・楽器の後ろへ。色・黒・柔らかさ・粒を実写に寄せる）
    python tools/composite.py perf.mp4 --layers fish_png --matte matte --behind \
        --match 0.8 --soften 1.2 --grain 0.02 --out check.mp4
    # 背景が真っ暗なら、マットの代わりに（または足して）明るい所を手前とみなす
    python tools/composite.py perf.mp4 --layers fish_png --luma-key 0.10,0.28 --behind --match 0.8 --out check.mp4

重ねる順番（下から）:
    背景を差し替えないとき:  実写 → fish_back（人の形で隠す） → fish_front
    背景を差し替えるとき:    bg → fish_back → 人（実写を切り抜き、水中の色に寄せ、light を「スクリーン」） → fish_front

トランジション（--next）: 魚の書き出しに wave_####.png（飛んでくる物だけ）があると、それが画面の --wipe-at
（既定 3 割）を覆った瞬間から、物が「通ったところ」だけ次のカットに変わり、すき間は毎フレーム少しずつ広がって
埋まる。切り替わりがいつも物の陰で起きるので、カットの変わり目が見えない。--wipe-out で、そのワイプのマット
（白 = 次のカット）を PNG 連番で書き出せるので、Premiere / Resolve でトラックマットとして使える。
次のカットの動画は、前のカットと同じフレーム番号（--start）から並べたもの。短ければ最後のフレームで止める。
"""

import argparse
import json
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageFilter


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


def dilate(a, r):
    """白いところを r ピクセル広げる"""
    if r < 1:
        return a
    out = a.copy()
    for k in range(1, r + 1):
        out[:, k:] = np.maximum(out[:, k:], a[:, :-k])
        out[:, :-k] = np.maximum(out[:, :-k], a[:, k:])
    a = out.copy()
    for k in range(1, r + 1):
        out[k:] = np.maximum(out[k:], a[:-k])
        out[:-k] = np.maximum(out[:-k], a[k:])
    return out


def soften(a, radius):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    return np.asarray(im.filter(ImageFilter.GaussianBlur(radius)), np.float32) / 255


class Wipe:
    """飛んでくる物（wave_####.png）が通ったところから次のカットに変わるマット"""

    def __init__(self, size, at=0.3, grow=0.005, soft=0.006, limit=36):
        self.w, self.h = size
        self.at, self.limit = at, limit
        self.grow = max(1, round(grow * self.w))
        self.soft = soft * self.w
        self.acc = None          # 次のカットにしたところ（0..1）
        self.frames = 0          # 切り替え始めてからのフレーム数
        self.done = False

    def step(self, wave_alpha):
        if self.done:
            return np.ones((self.h, self.w, 1), np.float32)
        cov = None if wave_alpha is None else np.clip((wave_alpha - 0.25) / 0.5, 0, 1)
        if self.acc is None:
            if cov is None or cov.mean() < self.at:
                return np.zeros((self.h, self.w, 1), np.float32)
            self.acc = cov
        else:
            self.acc = dilate(self.acc, self.grow)
            if cov is not None:
                self.acc = np.maximum(self.acc, cov)
        self.frames += 1
        if self.acc.min() > 0.995 or self.frames >= self.limit:
            self.done = True
            return np.ones((self.h, self.w, 1), np.float32)
        return soften(self.acc, self.soft)[..., None]


def luma(rgb):
    return rgb[..., 0:1] * 0.2126 + rgb[..., 1:2] * 0.7152 + rgb[..., 2:3] * 0.0722


class Match:
    """群れ（CG）を実写になじませる: 色かぶり・黒の浮き・柔らかさ・粒"""

    def __init__(self, strength, soften_px, grain, seed=7):
        self.k, self.px, self.grain = strength, soften_px, grain
        self.rng = np.random.default_rng(seed)
        self.tint = np.ones(3, np.float32)
        self.black = np.zeros(3, np.float32)

    def measure(self, plate):
        if self.k <= 0:
            return
        small = plate[::8, ::8].reshape(-1, 3)
        mean = small.mean(0)
        t = mean / max(float(mean @ np.array([0.2126, 0.7152, 0.0722], np.float32)), 1e-3)   # 明るさ 1 の色かぶり
        t = np.clip(t, 0.25, 2.5)
        self.tint = 1 + (t - 1) * self.k
        self.black = np.percentile(small, 0.5, axis=0).astype(np.float32) * self.k     # 実写のいちばん暗い所

    def layer(self, rgba):
        if self.px > 0:
            pm = rgba[..., :3] * rgba[..., 3:4]                                     # ぼかしは乗算済みで
            pm = np.stack([soften(pm[..., c], self.px) for c in range(3)], -1)
            a = soften(rgba[..., 3], self.px)[..., None]
            rgba = np.concatenate([pm / np.maximum(a, 1e-4), a], -1)
        if self.k > 0:
            rgb = np.clip(rgba[..., :3] * self.tint, 0, 1)
            rgb = self.black + rgb * (1 - self.black)
            rgba = np.concatenate([rgb, rgba[..., 3:]], -1)
        return rgba

    def finish(self, img, cover):
        if self.grain <= 0 or cover is None:
            return img
        n = self.rng.normal(0, self.grain, img.shape[:2] + (1,)).astype(np.float32)
        n = n + self.rng.normal(0, self.grain * 0.35, img.shape).astype(np.float32)
        return img + n * cover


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
    ap.add_argument("--next", help="トランジションの後の、次のカットの実写（wave_####.png が必要）")
    ap.add_argument("--next-matte", help="次のカットの人のマットのフォルダ")
    ap.add_argument("--wipe-at", type=float, default=0.3, help="飛んでくる物が画面のこの割合を覆ったら切り替え始める")
    ap.add_argument("--wipe-grow", type=float, default=0.005, help="すき間を埋める速さ（1 フレームに画面の幅のこの割合）")
    ap.add_argument("--wipe-out", help="ワイプのマット（白 = 次のカット）を書き出すフォルダ")
    ap.add_argument("--behind", action="store_true", help="群れを全部、人（マット）の後ろに回す（背景に混ぜるとき）")
    ap.add_argument("--luma-key", help="実写の明るい所を手前とみなす（例 0.10,0.28）。暗い背景の演奏シーンで、人・楽器・マイクの後ろに回す")
    ap.add_argument("--match", type=float, default=0.0, help="群れの色と黒を実写に寄せる強さ（0〜1）")
    ap.add_argument("--soften", type=float, default=0.0, help="群れを実写の柔らかさに合わせてぼかす（ピクセル）")
    ap.add_argument("--grain", type=float, default=0.0, help="群れに実写と同じような粒を足す（0.01〜0.03 くらい）")
    args = ap.parse_args()

    w, h, rate = probe(args.plate)
    size = (w, h)
    src = subprocess.Popen(["ffmpeg", "-v", "error", "-i", args.plate, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                           stdout=subprocess.PIPE)
    dst = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
                            "-r", rate, "-i", "-", "-i", args.plate, "-map", "0:v", "-map", "1:a?", "-shortest",
                            "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "aac", args.out],
                           stdin=subprocess.PIPE)
    nxt, wipe, nxt_frame = None, None, None
    if args.next:
        nw, nh, _ = probe(args.next)
        nxt = subprocess.Popen(["ffmpeg", "-v", "error", "-i", args.next, "-vf", f"scale={w}:{h}", "-f", "rawvideo",
                                "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
        wipe = Wipe(size, args.wipe_at, args.wipe_grow)
        if args.wipe_out:
            os.makedirs(args.wipe_out, exist_ok=True)
    match = Match(args.match, args.soften, args.grain)
    key = [float(v) for v in args.luma_key.split(",")] if args.luma_key else None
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

        if nxt is not None:
            nbuf = nxt.stdout.read(frame_bytes)
            if len(nbuf) == frame_bytes:
                nxt_frame = np.frombuffer(nbuf, np.uint8).reshape(h, w, 3).astype(np.float32) / 255
            wave = load_rgba(f(f"wave_{tag}.png"), size)[..., 3] if os.path.exists(f(f"wave_{tag}.png")) else None
            mix = wipe.step(wave)
            if args.wipe_out:
                Image.fromarray((mix[..., 0] * 255 + 0.5).astype(np.uint8)).save(
                    os.path.join(args.wipe_out, f"wipe_{tag}.png"))
            if mix.max() > 0 and nxt_frame is not None:
                plate = plate * (1 - mix) + nxt_frame * mix
                nm = None
                if args.next_matte and os.path.exists(os.path.join(args.next_matte, f"matte_{tag}.png")):
                    nm = load_rgba(os.path.join(args.next_matte, f"matte_{tag}.png"), size)[..., :1]
                if matte is not None or nm is not None:
                    zero = np.zeros((h, w, 1), np.float32)
                    matte = (zero if matte is None else matte) * (1 - mix) + (zero if nm is None else nm) * mix

        if key is not None:
            # 明るい所（照明の当たった人・楽器・マイク）は手前。暗い背景にだけ群れが見える
            fg = np.clip((luma(plate) - key[0]) / max(key[1] - key[0], 1e-3), 0, 1)
            fg = fg * fg * (3 - 2 * fg)
            fg = soften(dilate(fg[..., 0], 2), 1.5)[..., None]
            matte = fg if matte is None else np.maximum(matte, fg)
        match.measure(plate)
        cover = None

        def put(img, name, hide=None):
            nonlocal cover
            if not os.path.exists(f(name)):
                return img
            lay = match.layer(load_rgba(f(name), size))
            a = lay[..., 3:4] if hide is None else lay[..., 3:4] * (1 - hide)
            cover = a if cover is None else np.maximum(cover, a)
            return img * (1 - a) + lay[..., :3] * a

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
            img = put(plate, f"fish_back_{tag}.png", hide=matte)
        for name in (f"fish_front_{tag}.png", f"fish_{tag}.png"):
            img = put(img, name, hide=matte if args.behind else None)
        img = match.finish(img, cover)
        dst.stdin.write((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes())
        print(f"\r{n - args.start + 1} フレーム", end="", flush=True)
    dst.stdin.close()
    dst.wait()
    src.wait()
    if nxt is not None:
        nxt.stdout.close()
        nxt.wait()
    print(f"\n完了: {args.out}")


if __name__ == "__main__":
    main()
