#!/usr/bin/env python3
"""
SAY 撮影素材スキャナ（読み取り専用）
====================================
外付けSSDや過去の静止画フォルダを走査し、
  1. 素材の一覧（解像度・fps・長さ・カメラTC）
  2. 指輪が鮮明なカット候補（シャープネス上位フレーム、ファイル名＋タイムコード付き）
  3. 過去に公開済みの動画／他の動画で使用済みのカットとの照合（同一カット・背景違いの同一カットも検出）
  4. 候補のサムネイルと一覧HTML（目視選定用）
を --out に書き出します。元データには一切書き込みません（出力先が素材フォルダ内なら停止）。

必要なもの: Python 3.9+, ffmpeg/ffprobe, numpy, Pillow  （任意: opencv-python … 背景違い同一カットの検出精度が上がる）
    pip install numpy pillow opencv-python

使い方（Mac のターミナル）:
  python3 tools/material_scan.py scan \
      --src "/Volumes/Extreme SSD/say-sns" \
      --src "~/Documents/Codex/2026-10-02/task-3/say-sns-stills-20261002" \
      --src "~/Documents/Codex/2026-10-02/task-3/say-sns-work-closeups-20261002/deliverables" \
      --used "~/Documents/Codex/2026-05-16/output/say-video-sync" \
      --ledger materials/usage-ledger.csv \
      --out ~/say-material-scan

  # 台帳の重複チェック（同じ元カットを複数の動画に割り当てていないか）
  python3 tools/material_scan.py check-ledger --ledger materials/usage-ledger.csv

  # 選んだカットを高解像度で書き出し（元ファイルは読むだけ。PNG を --out に保存）
  python3 tools/material_scan.py extract --file "/Volumes/Extreme SSD/say-sns/A001.mov" --tc 00:00:12.480 --out ~/say-material-scan/picked
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

try:
    import numpy as np
    from PIL import Image
except ImportError:  # pragma: no cover
    sys.exit("numpy と Pillow が必要です: pip install numpy pillow")

try:
    import cv2  # type: ignore
except Exception:  # pragma: no cover
    cv2 = None

VIDEO_EXT = {".mov", ".mp4", ".m4v", ".mxf", ".avi", ".mts", ".m2ts", ".mkv", ".webm"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".heic", ".heif", ".webp", ".bmp"}
RAW_EXT = {".dng", ".cr2", ".cr3", ".arw", ".nef", ".raf", ".orf", ".rw2", ".braw", ".r3d"}

ANALYSIS_W = 480  # 解析用の縮小幅


# ---------------------------------------------------------------- utils
def run(cmd: list[str], binary=False):
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode(errors="ignore")[-800:])
    return r.stdout if binary else r.stdout.decode(errors="ignore")


def ffprobe(path: Path) -> dict:
    out = run(["ffprobe", "-v", "error", "-print_format", "json", "-show_streams", "-show_format", str(path)])
    return json.loads(out)


def parse_rate(r: str | None) -> float:
    if not r or r in ("0/0",):
        return 0.0
    if "/" in r:
        a, b = r.split("/")
        return float(a) / float(b) if float(b) else 0.0
    return float(r)


def tc_to_frames(tc: str, fps: float) -> int:
    hh, mm, ss, ff = [int(x) for x in tc.replace(";", ":").split(":")]
    return int(round(((hh * 60 + mm) * 60 + ss) * fps)) + ff


def frames_to_tc(n: int, fps: float) -> str:
    f = max(1, int(round(fps)))
    ff = n % f
    s = n // f
    return f"{s // 3600:02d}:{(s // 60) % 60:02d}:{s % 60:02d}:{ff:02d}"


def sec_to_clock(t: float) -> str:
    return f"{int(t // 3600):02d}:{int(t // 60) % 60:02d}:{t % 60:06.3f}"


def is_inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


# ---------------------------------------------------------------- metrics
def sharpness(gray: np.ndarray) -> float:
    """ラプラシアン分散（中央60%領域を重視）"""
    g = gray.astype(np.float32)
    lap = -4 * g[1:-1, 1:-1] + g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:]
    h, w = lap.shape
    c = lap[int(h * 0.2): int(h * 0.8), int(w * 0.2): int(w * 0.8)]
    return float(0.35 * lap.var() + 0.65 * c.var())


def dhash(gray: np.ndarray, size=8) -> int:
    im = Image.fromarray(gray).resize((size + 1, size), Image.BILINEAR)
    a = np.asarray(im, dtype=np.int16)
    bits = (a[:, 1:] > a[:, :-1]).flatten()
    return int("".join("1" if b else "0" for b in bits), 2)


def center_crop(gray: np.ndarray, k=0.5) -> np.ndarray:
    h, w = gray.shape
    return gray[int(h * (1 - k) / 2): int(h * (1 + k) / 2), int(w * (1 - k) / 2): int(w * (1 + k) / 2)]


def hamming(a: int, b: int) -> int:
    return bin(a ^ b).count("1")


def orb_desc(gray: np.ndarray):
    if cv2 is None:
        return None
    orb = cv2.ORB_create(nfeatures=600)
    _, d = orb.detectAndCompute(center_crop(gray, 0.7), None)
    return d


def orb_match(d1, d2) -> int:
    """良好な特徴点対応数（背景を変えた同一カットでも指輪の特徴点は一致しやすい）"""
    if cv2 is None or d1 is None or d2 is None or len(d1) < 8 or len(d2) < 8:
        return 0
    bf = cv2.BFMatcher(cv2.NORM_HAMMING)
    good = 0
    for m in bf.knnMatch(d1, d2, k=2):
        if len(m) == 2 and m[0].distance < 0.72 * m[1].distance:
            good += 1
    return good


# ---------------------------------------------------------------- sampling
@dataclass
class Frame:
    src: Path
    kind: str  # video / image
    t: float  # 秒（画像は0）
    tc: str  # ソースTC（カメラTCがあればそれを基準）
    gray: np.ndarray
    sharp: float = 0.0
    bright: float = 0.0
    dh: int = 0
    dh_c: int = 0
    orb: object = None
    meta: dict = field(default_factory=dict)


def video_info(path: Path) -> dict:
    info = ffprobe(path)
    v = next((s for s in info.get("streams", []) if s.get("codec_type") == "video"), None)
    if not v:
        return {}
    fps = parse_rate(v.get("avg_frame_rate")) or parse_rate(v.get("r_frame_rate"))
    tags = {**info.get("format", {}).get("tags", {}), **v.get("tags", {})}
    tc = tags.get("timecode")
    for s in info.get("streams", []):
        tc = tc or s.get("tags", {}).get("timecode")
    rot = int(v.get("tags", {}).get("rotate", 0) or 0)
    for sd in v.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(sd["rotation"])
    return {
        "width": v.get("width"),
        "height": v.get("height"),
        "fps": round(fps, 3),
        "duration": float(info.get("format", {}).get("duration", 0) or 0),
        "codec": v.get("codec_name"),
        "pix_fmt": v.get("pix_fmt"),
        "color_transfer": v.get("color_transfer"),
        "start_tc": tc,
        "rotation": rot,
    }


def sample_video(path: Path, step: float) -> list[Frame]:
    meta = video_info(path)
    if not meta or not meta.get("width"):
        return []
    w, h = meta["width"], meta["height"]
    if abs(meta.get("rotation", 0)) in (90, 270):
        w, h = h, w
    aw = ANALYSIS_W if w >= h else int(ANALYSIS_W * w / h) // 2 * 2
    ah = int(round(aw * h / w / 2)) * 2
    raw = run(
        ["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"fps=1/{step},scale={aw}:{ah},format=gray", "-f", "rawvideo", "-"],
        binary=True,
    )
    n = len(raw) // (aw * ah)
    fps = meta["fps"] or 30
    base = tc_to_frames(meta["start_tc"], fps) if meta.get("start_tc") else 0
    frames = []
    for i in range(n):
        g = np.frombuffer(raw, dtype=np.uint8, count=aw * ah, offset=i * aw * ah).reshape(ah, aw)
        t = i * step
        frames.append(Frame(path, "video", t, frames_to_tc(base + int(round(t * fps)), fps), g.copy(), meta=meta))
    return frames


def sample_image(path: Path) -> list[Frame]:
    try:
        im = Image.open(path)
        w, h = im.size
        g = np.asarray(im.convert("L").resize((ANALYSIS_W, max(2, int(ANALYSIS_W * h / w)))), dtype=np.uint8)
    except Exception:
        # HEIC など Pillow 非対応は ffmpeg 経由
        try:
            raw = run(["ffmpeg", "-v", "error", "-i", str(path), "-vf", f"scale={ANALYSIS_W}:-2,format=gray", "-f", "image2pipe", "-vcodec", "png", "-"], binary=True)
            from io import BytesIO

            im = Image.open(BytesIO(raw))
            g = np.asarray(im.convert("L"), dtype=np.uint8)
            w, h = video_info(path).get("width", im.size[0]), video_info(path).get("height", im.size[1])
        except Exception as e:
            print("  skip (読めない画像):", path, e)
            return []
    return [Frame(path, "image", 0.0, "", g, meta={"width": w, "height": h})]


def analyse(fr: Frame, with_orb: bool):
    fr.sharp = sharpness(fr.gray)
    fr.bright = float(fr.gray.mean())
    fr.dh = dhash(fr.gray)
    fr.dh_c = dhash(center_crop(fr.gray))
    if with_orb:
        fr.orb = orb_desc(fr.gray)


def walk(roots: list[Path]):
    for root in roots:
        if root.is_file():
            yield root
            continue
        for dp, dns, fns in os.walk(root):
            dns[:] = [d for d in dns if not d.startswith(".")]
            for fn in sorted(fns):
                if fn.startswith("._") or fn.startswith("."):
                    continue
                yield Path(dp) / fn


# ---------------------------------------------------------------- commands
def load_ledger(path: Path | None) -> list[dict]:
    if not path or not path.exists():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return [r for r in csv.DictReader(f)]


def cmd_scan(a):
    srcs = [Path(s).expanduser() for s in a.src]
    used = [Path(s).expanduser() for s in (a.used or [])]
    out = Path(a.out).expanduser()
    for s in srcs + used:
        if is_inside(out, s):
            sys.exit(f"出力先 {out} が素材フォルダ {s} の中にあります。元データ保護のため別の場所を指定してください。")
        if not s.exists():
            print(f"[警告] 見つかりません（未接続？）: {s}")
    (out / "thumbs").mkdir(parents=True, exist_ok=True)
    with_orb = cv2 is not None and not a.no_orb
    if not with_orb:
        print("[情報] opencv が無いため、背景違いの同一カット検出は簡易判定（dHash）のみ")

    # --- 使用済み（公開済み動画など）の指紋
    used_fp: list[tuple[str, str, int, int, object]] = []
    for p in walk(used):
        ext = p.suffix.lower()
        try:
            frs = sample_video(p, a.used_step) if ext in VIDEO_EXT else sample_image(p) if ext in IMAGE_EXT else []
        except Exception as e:
            print("  skip:", p, e)
            continue
        every = max(1, int(round(a.orb_every / a.used_step))) if frs and frs[0].kind == "video" else 1
        for i, fr in enumerate(frs):
            analyse(fr, with_orb and i % every == 0)
            used_fp.append((str(p), sec_to_clock(fr.t), fr.dh, fr.dh_c, fr.orb))
        if frs:
            print(f"[使用済み指紋] {p.name}: {len(frs)} frames")
    ledger = load_ledger(Path(a.ledger)) if a.ledger else []

    # --- 素材一覧と候補
    inventory, cands, raw_files = [], [], []
    for p in walk(srcs):
        ext = p.suffix.lower()
        if ext in RAW_EXT:
            raw_files.append(str(p))
            continue
        if ext not in VIDEO_EXT | IMAGE_EXT:
            continue
        try:
            frs = sample_video(p, a.step) if ext in VIDEO_EXT else sample_image(p)
        except Exception as e:
            print("  skip:", p, e)
            continue
        if not frs:
            continue
        meta = frs[0].meta
        inventory.append({"file": str(p), "kind": frs[0].kind, **{k: meta.get(k) for k in ("width", "height", "fps", "duration", "codec", "start_tc", "color_transfer")}})
        for fr in frs:
            analyse(fr, False)
        # 動画は区間ごとにシャープネス極大のみ残す（似たフレームの重複を避ける）
        keep: list[Frame] = []
        if frs[0].kind == "video":
            win = max(1, int(round(a.window / a.step)))
            for i in range(0, len(frs), win):
                seg = frs[i: i + win]
                best = max(seg, key=lambda f: f.sharp)
                if best.bright > 12 and best.bright < 245:
                    keep.append(best)
        else:
            keep = frs
        for fr in keep:
            if with_orb:
                fr.orb = orb_desc(fr.gray)
            # 使用済み照合
            best_d, best_ref, best_orb, best_ref_orb = 99, "", 0, ""
            for (up, utc, udh, udhc, uorb) in used_fp:
                d = min(hamming(fr.dh, udh), hamming(fr.dh_c, udhc))
                if d < best_d:
                    best_d, best_ref = d, f"{Path(up).name}@{utc}"
                if with_orb and uorb is not None:
                    # 背景を差し替えた同一カットは画面全体のハッシュでは一致しないため、特徴点で照合
                    m = orb_match(fr.orb, uorb)
                    if m > best_orb:
                        best_orb, best_ref_orb = m, f"{Path(up).name}@{utc}"
            used_by = ""
            if best_d <= a.hash_thresh:
                used_by = f"公開済みと一致: {best_ref} (dHash距離 {best_d})"
            elif with_orb and best_orb >= a.orb_thresh:
                used_by = f"背景違いの同一カットの可能性: {best_ref_orb} (特徴点一致 {best_orb})"
            # 台帳照合
            for row in ledger:
                if row.get("source_file") and Path(row["source_file"]).name == fr.src.name and row.get("status") in ("使用", "公開済み", "予定"):
                    used_by = (used_by + " / " if used_by else "") + f"台帳: {row.get('video_id')} {row.get('slot')} ({row.get('status')})"
            cid = hashlib.md5(f"{fr.src}|{fr.t:.3f}".encode()).hexdigest()[:10]
            thumb = out / "thumbs" / f"{cid}.jpg"
            Image.fromarray(fr.gray).convert("RGB").save(thumb, quality=82)
            cands.append({
                "id": cid,
                "file": str(fr.src),
                "kind": fr.kind,
                "time": sec_to_clock(fr.t),
                "source_tc": fr.tc,
                "width": fr.meta.get("width"),
                "height": fr.meta.get("height"),
                "fps": fr.meta.get("fps", ""),
                "sharpness": round(fr.sharp, 1),
                "brightness": round(fr.bright, 1),
                "used_by": used_by,
                "status": "除外(使用済み)" if used_by else "候補",
                "thumb": f"thumbs/{cid}.jpg",
            })
        print(f"[素材] {p.name}: 候補 {len(keep)}")

    cands.sort(key=lambda c: (c["status"] != "候補", -(c["width"] or 0) * (c["height"] or 0), -c["sharpness"]))
    with open(out / "inventory.csv", "w", newline="", encoding="utf-8-sig") as f:
        if inventory:
            w = csv.DictWriter(f, fieldnames=list(inventory[0].keys()))
            w.writeheader()
            w.writerows(inventory)
    with open(out / "candidates.csv", "w", newline="", encoding="utf-8-sig") as f:
        if cands:
            w = csv.DictWriter(f, fieldnames=list(cands[0].keys()))
            w.writeheader()
            w.writerows(cands)
    if raw_files:
        (out / "raw_files.txt").write_text("\n".join(raw_files), encoding="utf-8")
    write_html(out, cands, inventory, raw_files)
    n_ok = sum(1 for c in cands if c["status"] == "候補")
    print(f"\n素材 {len(inventory)} 件 / 候補 {n_ok} 件 / 使用済み除外 {len(cands) - n_ok} 件 / RAW {len(raw_files)} 件")
    print(f"一覧: {out / 'index.html'}")


def write_html(out: Path, cands: list[dict], inv: list[dict], raws: list[str]):
    rows = []
    for c in cands[:1500]:
        cls = "used" if c["status"] != "候補" else ""
        rows.append(
            f'<figure class="{cls}"><img src="{html.escape(c["thumb"])}" loading="lazy">'
            f'<figcaption><b>{html.escape(Path(c["file"]).name)}</b><br>{c["time"]} / TC {html.escape(c["source_tc"] or "-")}<br>'
            f'{c["width"]}×{c["height"]} sharp {c["sharpness"]}<br><span>{html.escape(c["used_by"])}</span></figcaption></figure>'
        )
    doc = f"""<!doctype html><meta charset="utf-8"><title>SAY 素材候補</title>
<style>body{{font-family:-apple-system,sans-serif;background:#16130f;color:#f3efe8;margin:24px}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}}
figure{{margin:0;background:#221d18;padding:8px;border-radius:6px}}figure img{{width:100%;border-radius:4px}}
figcaption{{font-size:12px;line-height:1.5;margin-top:6px;word-break:break-all}}figure.used{{opacity:.35}}figure span{{color:#e0b4a0}}</style>
<h1>SAY 撮影素材 候補一覧</h1><p>素材 {len(inv)} 件 / 候補 {sum(1 for c in cands if c['status']=='候補')} 件（使用済みは半透明表示）。RAW {len(raws)} 件は現像後に再スキャンしてください。</p>
<div class="grid">{''.join(rows)}</div>"""
    (out / "index.html").write_text(doc, encoding="utf-8")


def cmd_check(a):
    rows = load_ledger(Path(a.ledger))
    probs = []
    by_src: dict[str, list[dict]] = {}
    for r in rows:
        if not r.get("source_file") or r.get("status") in ("未割当", ""):
            continue
        by_src.setdefault(Path(r["source_file"]).name, []).append(r)
    for src, rs in by_src.items():
        vids = {r["video_id"] for r in rs}
        if len(vids) > 1:
            probs.append(f"同一素材ファイルが複数の動画に割当: {src} → {sorted(vids)}（TCが重ならないか確認）")
        for i, r1 in enumerate(rs):
            for r2 in rs[i + 1:]:
                if r1["video_id"] != r2["video_id"] and overlap(r1, r2):
                    probs.append(f"TC重複: {src} {r1['source_tc_in']}-{r1['source_tc_out']} ({r1['video_id']}) と {r2['source_tc_in']}-{r2['source_tc_out']} ({r2['video_id']})")
    print("\n".join(probs) if probs else "問題なし：同一カットの複数動画への割当はありません")
    return 1 if any(p.startswith("TC重複") for p in probs) else 0


def overlap(r1, r2) -> bool:
    try:
        f = 30.0
        a0, a1 = tc_to_frames(r1["source_tc_in"], f), tc_to_frames(r1["source_tc_out"], f)
        b0, b1 = tc_to_frames(r2["source_tc_in"], f), tc_to_frames(r2["source_tc_out"], f)
        return max(a0, b0) <= min(a1, b1)
    except Exception:
        return True  # TC不明は重複扱いで要確認


def cmd_extract(a):
    src = Path(a.file).expanduser()
    out = Path(a.out).expanduser()
    if is_inside(out, src.parent):
        sys.exit("出力先が素材フォルダ内です。別の場所を指定してください（元データ保護）。")
    out.mkdir(parents=True, exist_ok=True)
    stem = f"{src.stem}_{a.tc.replace(':', '-').replace('.', '_')}"
    dst = out / f"{stem}.png"
    if dst.exists():
        sys.exit(f"既に存在します（上書きしません）: {dst}")
    if src.suffix.lower() in IMAGE_EXT:
        shutil.copy2(src, out / src.name)  # 静止画はコピーのみ（元ファイルは変更しない）
        print("copied:", out / src.name)
        return
    # 16bit PNG で高画質に1フレーム書き出し（色空間はソースのまま）
    run(["ffmpeg", "-v", "error", "-ss", a.tc, "-i", str(src), "-frames:v", "1", "-pix_fmt", "rgb48be", "-n", str(dst)])
    print("extracted:", dst)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("scan")
    s.add_argument("--src", action="append", required=True, help="素材フォルダ（複数可）")
    s.add_argument("--used", action="append", help="公開済み・他動画の書き出しフォルダ（複数可）")
    s.add_argument("--ledger", help="使用台帳CSV")
    s.add_argument("--out", required=True)
    s.add_argument("--step", type=float, default=0.25, help="動画の解析間隔（秒）")
    s.add_argument("--window", type=float, default=1.5, help="候補を1つ残す区間長（秒）")
    s.add_argument("--used-step", type=float, default=0.2)
    s.add_argument("--hash-thresh", type=int, default=10)
    s.add_argument("--orb-thresh", type=int, default=45, help="特徴点一致数がこれ以上なら同一カットの疑い")
    s.add_argument("--orb-every", type=float, default=1.0, help="使用済み動画の特徴点抽出間隔（秒）")
    s.add_argument("--no-orb", action="store_true")
    s.set_defaults(fn=cmd_scan)
    c = sub.add_parser("check-ledger")
    c.add_argument("--ledger", required=True)
    c.set_defaults(fn=cmd_check)
    e = sub.add_parser("extract")
    e.add_argument("--file", required=True)
    e.add_argument("--tc", required=True, help="位置（例 00:00:12.480）")
    e.add_argument("--out", required=True)
    e.set_defaults(fn=cmd_extract)
    a = ap.parse_args()
    sys.exit(a.fn(a) or 0)


if __name__ == "__main__":
    main()
