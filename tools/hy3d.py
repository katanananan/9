"""HY3D 3.6（Tencent Hunyuan 3D）で、写真や文から質感付きの立体を作り、群れの形「forma」に足す。

API キーは Tencent Cloud TokenHub の「API Key Management」で作り、環境変数 HY3D_API_KEY に入れる。
作った立体は swarm/forma/<名前>.glb（と設定の <名前>.json・見本画像）に保存して、tools/make_forma.py で群れに入れる。

    # 写真から（いちばん確実。質感は写真に近くなる）
    python tools/hy3d.py --name brass_sun --image sun_photo.jpg
    # 前と横・後ろの写真から（形がより正確）
    python tools/hy3d.py --name idol --image front.jpg --view back=back.jpg --view left=left.jpg
    # 文から（中国語の文が推奨）
    python tools/hy3d.py --name meteor_hy --prompt "布满气孔的玄武岩陨石，粗糙表面，真实质感"
    # 作ったら群れに入れる
    python tools/make_forma.py

群れで使うなら、面数は数万（--faces 40000）、テクスチャは 2k で十分（既定）。画面いっぱいの寄りなら --faces 200000 --tex 4k。
一度に動かせるのは 3 件まで（それ以上は前の件が終わるまで待つ）。料金は Tencent Cloud のアカウントにかかる。
"""

import argparse
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORMA = os.path.join(ROOT, "swarm", "forma")
SITES = {"intl": "https://tokenhub-intl.tencentcloudmaas.com", "cn": "https://tokenhub.tencentmaas.com"}
MODEL = "hy-3d-3.6"
VIEWS = ("back", "left", "right", "top", "bottom", "left_front", "right_front")


def call(base, path, key, body):
    req = urllib.request.Request(base + path, data=json.dumps(body).encode(), method="POST", headers={
        "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        sys.exit(f"HY3D の API がエラーを返しました（{e.code}）: {e.read().decode(errors='replace')[:800]}")


def image_field(path_or_url):
    if path_or_url.startswith(("http://", "https://")):
        return {"image_url": path_or_url}
    with open(path_or_url, "rb") as f:
        data = f.read()
    if len(data) > 6 * 1024 * 1024:
        sys.exit(f"{path_or_url}: 画像は 6 MB まで（縮めてから渡してください）")
    return {"image_base64": base64.b64encode(data).decode()}


def download(url, path):
    with urllib.request.urlopen(url, timeout=600) as r, open(path, "wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", required=True, help="保存する名前（英数字と _）")
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--image", help="元の写真（ファイルか URL）。複数の向きがあるときは前から見た写真")
    src.add_argument("--prompt", help="作りたい物の説明（中国語が推奨、1024 文字まで）")
    ap.add_argument("--view", action="append", default=[], metavar="向き=画像",
                    help=f"ほかの向きの写真（URL）。向き: {', '.join(VIEWS)}。複数指定できる")
    ap.add_argument("--faces", type=int, default=40000, help="面の数の目安（1000〜2000000、既定 40000）")
    ap.add_argument("--tex", default="2k", choices=["2k", "4k", "8k"], help="テクスチャの解像度（既定 2k）")
    ap.add_argument("--no-pbr", action="store_true", help="PBR（金属っぽさ・ツヤ・凹凸の画像）を作らない")
    ap.add_argument("--bake-lighting", action="store_true", help="写真の光と影をテクスチャに残す（既定は残さない = どの照明にも合う）")
    ap.add_argument("--seamless", action="store_true", help="テクスチャの継ぎ目を減らすのを優先（既定は細かさを優先）")
    ap.add_argument("--style", choices=["qinghuaci", "china_style", "sculpture", "cartoon", "cyberpunk"], help="文から作るときの作風")
    ap.add_argument("--size", type=float, default=1.0, help="群れでの大きさ（1 = 魚と同じくらい）")
    ap.add_argument("--forward", choices=["+x", "-x", "+y", "-y", "+z", "-z"],
                    help="進む向きに向ける軸（Z が上の座標。Blender と同じ）。省略でゆっくり回る")
    ap.add_argument("--site", default="intl", choices=sorted(SITES), help="国際サイト（intl、既定）か中国サイト（cn）")
    ap.add_argument("--job", help="前に送った件の id（結果だけ取りに行く）")
    ap.add_argument("--timeout", type=int, default=1800, help="待つ時間の上限（秒）")
    args = ap.parse_args()

    key = os.environ.get("HY3D_API_KEY")
    if not key:
        sys.exit("環境変数 HY3D_API_KEY に TokenHub の API キーを入れてください")
    if not args.name.replace("_", "").isalnum():
        sys.exit("--name は英数字と _ だけ")
    base = SITES[args.site]

    if args.job:
        job = args.job
    else:
        body = {"model": MODEL, "face_count": args.faces}
        if args.prompt:
            body["prompt"] = args.prompt
            if args.style:
                body["style"] = args.style
        else:
            body.update(image_field(args.image))
            if args.view:
                if "image_url" not in body:
                    sys.exit("ほかの向きの写真を使うときは、前の写真も URL で渡してください（API の決まり）")
                views = []
                for v in args.view:
                    kind, _, url = v.partition("=")
                    if kind not in VIEWS or not url:
                        sys.exit(f"--view は 向き=URL（向き: {', '.join(VIEWS)}）")
                    views.append({"view_type": kind, "view_image_url": url})
                body["multi_view_images"] = views
        body.update({"generate_type": "Normal", "enable_pbr": not args.no_pbr, "tex_res": args.tex,
                     "bake_lighting": args.bake_lighting, "seam_less": args.seamless})
        r = call(base, "/v1/api/3d/submit", key, body)
        job = r.get("id")
        if not job:
            sys.exit(f"件の id が返ってきませんでした: {r}")
        print(f"送りました: id {job}（24 時間有効。途中で止めても --job {job} で結果を取りに行ける）")

    t0 = time.time()
    while True:
        r = call(base, "/v1/api/3d/query", key, {"model": MODEL, "id": job})
        st = r.get("status")
        if st == "completed":
            break
        if st == "failed":
            sys.exit(f"作れませんでした: {json.dumps(r, ensure_ascii=False)[:800]}")
        if time.time() - t0 > args.timeout:
            sys.exit(f"時間切れ（状態 {st}）。あとで --job {job} で取りに行けます")
        print(f"  {st}…（{int(time.time() - t0)} 秒）", flush=True)
        time.sleep(10)

    files = {d.get("type"): d for d in r.get("data") or []}
    if "glb" not in files:
        sys.exit(f"結果に glb がありません: {list(files)}")
    os.makedirs(FORMA, exist_ok=True)
    glb = os.path.join(FORMA, args.name + ".glb")
    download(files["glb"]["url"], glb)
    prev = files["glb"].get("preview_image_url")
    if prev:
        download(prev, os.path.join(FORMA, args.name + "_hy3d.png"))
    meta = {"size": args.size, "forward": args.forward, "source": "hy3d", "model": MODEL, "job": job,
            "input": args.prompt if args.prompt else os.path.basename(args.image), "faces": args.faces, "tex": args.tex}
    with open(os.path.join(FORMA, args.name + ".json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print(f"保存しました: {glb}（{os.path.getsize(glb) // 1024} KB）。群れに入れるには  python tools/make_forma.py")


if __name__ == "__main__":
    main()
