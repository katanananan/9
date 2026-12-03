"""実写の動画から、人だけを切り抜くマット（白 = 人, 黒 = それ以外）を PNG 連番で作る。

魚を人の後ろに回したり（fish_back を人の形で隠す）、背景を海の中に差し替えたりするときに使う。
Google の MediaPipe（Apache 2.0）のモデルで、

  1. 画面を重なりのある正方形に区切って、それぞれで人の形を推定する（Selfie Multiclass）
  2. 小さく映っている人は、人を見つけてから（EfficientDet-Lite2 / COCO の person）その周りを拡大して推定する
  3. 縁を画像に沿わせて整え、前後のフレームでちらつきを抑える

準備（初回だけ）:
    pip install mediapipe opencv-python-headless numpy

使い方:
    python tools/person_matte.py footage.mp4 --out matte
      → matte/matte_0001.png, matte_0002.png, …（番号は魚の PNG と同じ）

    python tools/person_matte.py footage.mp4 --out matte --preview matte_check.mp4
      → 確認用に、人以外を暗くした動画も作る

モデル（合わせて約 40MB）は初回に ~/.cache/fish-swarm/models/ へダウンロードされる。
髪の毛や指先などの細かいところは苦手なので、アップのカットや大事なカットは
DaVinci Resolve のマジックマスクや After Effects のロトブラシで仕上げるのがおすすめ。
"""

import argparse
import os
import subprocess
import sys
import urllib.request

import numpy as np

try:
    import cv2
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision
except ImportError:
    sys.exit("mediapipe と opencv がありません:  pip install mediapipe opencv-python-headless numpy")

MODELS = {
    "detector": "https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite2/float32/latest/efficientdet_lite2.tflite",
    "segmenter": "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
}


def model_path(name, cache):
    os.makedirs(cache, exist_ok=True)
    path = os.path.join(cache, os.path.basename(MODELS[name]))
    if not os.path.exists(path):
        print(f"モデルをダウンロード中: {os.path.basename(path)}")
        tmp = path + ".part"
        urllib.request.urlretrieve(MODELS[name], tmp)
        os.replace(tmp, path)
    return path


def guided_filter(guide, src, r, eps):
    def mean(x):
        return cv2.boxFilter(x, -1, (2 * r + 1, 2 * r + 1))
    m_i, m_p = mean(guide), mean(src)
    a = (mean(guide * src) - m_i * m_p) / (mean(guide * guide) - m_i * m_i + eps)
    b = m_p - a * m_i
    return mean(a) * guide + mean(b)


class Matter:
    def __init__(self, cache, min_score=0.3, expand=1.35, tiles=1):
        self.detector = vision.ObjectDetector.create_from_options(vision.ObjectDetectorOptions(
            base_options=BaseOptions(model_asset_path=model_path("detector", cache)),
            category_allowlist=["person"], score_threshold=min_score, max_results=20))
        self.segmenter = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
            base_options=BaseOptions(model_asset_path=model_path("segmenter", cache)),
            output_confidence_masks=True))
        self.expand = expand
        self.tiles = tiles
        self.prev_boxes = []

    def close(self):
        self.detector.close()
        self.segmenter.close()

    def segment(self, rgb, prob, x0, y0, x1, y1):
        crop = np.ascontiguousarray(rgb[y0:y1, x0:x1])
        res = self.segmenter.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=crop))
        person = 1.0 - res.confidence_masks[0].numpy_view()              # 0 = 背景
        person = cv2.resize(person, (x1 - x0, y1 - y0), interpolation=cv2.INTER_LINEAR)
        prob[y0:y1, x0:x1] = np.maximum(prob[y0:y1, x0:x1], person)

    def person_boxes(self, rgb):
        h, w = rgb.shape[:2]
        res = self.detector.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb)))
        boxes = [(d.bounding_box.origin_x, d.bounding_box.origin_y, d.bounding_box.width, d.bounding_box.height)
                 for d in res.detections]
        # 前のフレームで見つかった人も使う（一瞬見失ってもマットが消えないように）
        out = boxes + [b for b in self.prev_boxes if not any(_iou(b, c) > 0.3 for c in boxes)]
        self.prev_boxes = boxes
        return [b for b in out if b[2] > 4 and b[3] > 4 and b[0] < w and b[1] < h]

    def raw(self, rgb):
        """人らしさ 0..1 の画像"""
        h, w = rgb.shape[:2]
        prob = np.zeros((h, w), np.float32)
        # 重なりのある正方形のタイル（1 段目は画面の短い辺いっぱい、2 段目以降はその半分、…）
        for level in range(self.tiles):
            side = int(min(h, w) / (2 ** level))
            step = max(side // 2, 1)
            ys = list(range(0, max(h - side, 0) + 1, step)) or [0]
            xs = list(range(0, max(w - side, 0) + 1, step)) or [0]
            if ys[-1] != max(h - side, 0):
                ys.append(max(h - side, 0))
            if xs[-1] != max(w - side, 0):
                xs.append(max(w - side, 0))
            for y0 in ys:
                for x0 in xs:
                    self.segment(rgb, prob, x0, y0, min(x0 + side, w), min(y0 + side, h))
        # 見つけた人のまわりを拡大して推定（小さく映っている人用）
        for x, y, bw, bh in self.person_boxes(rgb):
            side = int(max(bw, bh) * self.expand)
            cx, cy = x + bw / 2, y + bh / 2
            x0, y0 = int(max(cx - side / 2, 0)), int(max(cy - side / 2, 0))
            x1, y1 = int(min(cx + side / 2, w)), int(min(cy + side / 2, h))
            if x1 - x0 < 8 or y1 - y0 < 8:
                continue
            self.segment(rgb, prob, x0, y0, x1, y1)
        return prob

    def refine(self, rgb, prob, low=0.22, high=0.6):
        a = np.clip((prob - low) / (high - low), 0, 1)
        gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255
        r = max(2, round(min(rgb.shape[:2]) / 360))
        a = np.clip(guided_filter(gray, a, r, 2e-3), 0, 1)
        a = cv2.erode(a, np.ones((2, 2), np.uint8))
        return cv2.GaussianBlur(a, (0, 0), 0.7)


def _iou(a, b):
    ax1, ay1, bx1, by1 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    iw = max(0, min(ax1, bx1) - max(a[0], b[0]))
    ih = max(0, min(ay1, by1) - max(a[1], b[1]))
    inter = iw * ih
    return inter / max(a[2] * a[3] + b[2] * b[3] - inter, 1)


def main():
    ap = argparse.ArgumentParser(description="実写の動画から人を切り抜くマットを作る")
    ap.add_argument("video", help="実写の動画（mp4 / mov など）")
    ap.add_argument("--out", default="matte", help="書き出すフォルダ（matte_0001.png …）")
    ap.add_argument("--start", type=int, default=1, help="最初のフレームの番号（魚の PNG と合わせる。既定 1）")
    ap.add_argument("--frames", help="作る範囲（例 1-48）。省略で全部")
    ap.add_argument("--smooth", type=float, default=0.3, help="ちらつき止め（0 = なし。大きいほど前のフレームに寄せる）")
    ap.add_argument("--min-score", type=float, default=0.3, help="人として見つける確かさの下限（小さいほど遠くの人も拾う）")
    ap.add_argument("--tiles", type=int, default=1, help="画面を区切る段数。人が小さく映っているなら 2〜3（遅くなる）")
    ap.add_argument("--preview", help="確認用の動画（人以外を暗くしたもの）")
    ap.add_argument("--cache", default=os.path.join(os.path.expanduser("~"), ".cache", "fish-swarm", "models"))
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        sys.exit(f"動画を開けませんでした: {args.video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 24
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    first, last = args.start, args.start + total - 1
    if args.frames:
        a, _, b = args.frames.partition("-")
        first, last = int(a), int(b or a)
    os.makedirs(args.out, exist_ok=True)
    matter = Matter(args.cache, args.min_score, tiles=args.tiles)

    preview = None
    prev = None
    frame_no = args.start - 1
    done = 0
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        frame_no += 1
        if frame_no < first:
            continue
        if frame_no > last:
            break
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        prob = matter.raw(rgb)
        if prev is not None and args.smooth > 0:
            prob = prob * (1 - args.smooth) + prev * args.smooth
        prev = prob
        alpha = matter.refine(rgb, prob)
        cv2.imwrite(os.path.join(args.out, f"matte_{frame_no:04d}.png"), (alpha * 255 + 0.5).astype(np.uint8))
        if args.preview:
            if preview is None:
                h, w = bgr.shape[:2]
                preview = subprocess.Popen(
                    ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}",
                     "-r", str(fps), "-i", "-", "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p", args.preview],
                    stdin=subprocess.PIPE)
            shade = (bgr.astype(np.float32) * (0.25 + 0.75 * alpha[..., None])).astype(np.uint8)
            preview.stdin.write(shade.tobytes())
        done += 1
        print(f"\r{done} フレーム（{frame_no}）", end="", flush=True)
    matter.close()
    print(f"\n完了: {args.out}/matte_{first:04d}.png 〜")
    if preview:
        preview.stdin.close()
        preview.wait()


if __name__ == "__main__":
    main()
