"""swarm/ で使うファイルをダウンロードする。

  - three.js r187（npm の公式パッケージから。Fish Kit が対応している版）
  - Fish Kit（CC0, https://cda-social.github.io/aquarium/）の fish-kit.js と魚のモデル

使い方（swarm フォルダの外からでも OK）:
    python swarm/setup.py              # おすすめの 43 種類（three.js 込みで約 50MB）
    python swarm/setup.py --all        # 全種類（約 150MB）
    python swarm/setup.py aji madai kakurekumanomi   # ID を指定して追加
    python swarm/setup.py --list       # 魚の ID 一覧を表示

ダウンロードしたものは swarm/vendor/ と swarm/kit/ に入る（git には入れない）。
"""

import argparse
import io
import json
import os
import sys
import tarfile
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
KIT_BASE = "https://cda-social.github.io/aquarium/"
THREE_VERSION = "0.187.0"
THREE_TGZ = f"https://registry.npmjs.org/three/-/three-{THREE_VERSION}.tgz"

# いろんな魚の大群向けのおすすめ（海の群れ魚・大物・熱帯魚・錦鯉や金魚・アマゾン系）
DEFAULT_FISH = [
    # 群れで泳ぐ海の魚
    "maiwashi", "katakuchi", "aji", "saba", "sanma", "kibinago", "nishin", "konoshiro",
    # 大きい・映える海の魚
    "kuromaguro", "katsuo", "buri", "shiira", "madai", "kinmedai", "ishidai", "torafugu", "napoleon",
    # サンゴ礁の熱帯魚
    "kakurekumanomi", "nanyouhagi", "kiirohagi", "tatejima", "somewake", "fueyakko", "hatatate",
    "rurisuzume", "minokasago", "harisenbon", "tsubameuo", "mandarin", "mongara", "togecho",
    # 錦鯉・金魚
    "koi_kohaku", "koi_showa", "koi_ogon", "ryukin", "shubunkin",
    # 熱帯魚（淡水）
    "neontetra", "cardinal", "discus_blue", "discus_red", "angelfish", "guppy", "asianarowana",
]


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "fish-swarm-setup"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)


def setup_three(force=False):
    dest = os.path.join(HERE, "vendor", "three")
    marker = os.path.join(dest, ".version")
    if not force and os.path.exists(marker) and open(marker).read().strip() == THREE_VERSION:
        print(f"three.js {THREE_VERSION}: ダウンロード済み")
        return
    print(f"three.js {THREE_VERSION} をダウンロード中…")
    data = fetch(THREE_TGZ)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        for m in tar.getmembers():
            name = m.name.removeprefix("package/")
            if not m.isfile() or ".." in name.split("/"):
                continue
            if name.startswith("build/three.") and name.endswith(".js") or name.startswith("examples/jsm/") \
                    or name == "LICENSE":
                save(os.path.join(dest, name), tar.extractfile(m).read())
    save(marker, THREE_VERSION.encode())
    print("  → swarm/vendor/three/")


def load_manifest():
    return json.loads(fetch(KIT_BASE + "kit/manifest.json"))


def setup_kit(manifest, ids, force=False):
    kit = os.path.join(HERE, "kit")
    for name in ("fish-kit.js", "README.md", "LICENSE.txt"):
        path = os.path.join(kit, name)
        if force or not os.path.exists(path):
            save(path, fetch(f"{KIT_BASE}kit/fish/{name}"))
    print("Fish Kit: fish-kit.js（CC0）")

    items = manifest["items"]
    unknown = [i for i in ids if i not in items or items[i]["kit"] != "fish"]
    if unknown:
        print("知らない魚の ID（--list で一覧）:", " ".join(unknown))
    ids = [i for i in ids if i not in unknown]

    for n, fid in enumerate(ids, 1):
        files = items[fid]["files"]
        need = [f for f in files if force or not os.path.exists(os.path.join(kit, f["path"]))
                or os.path.getsize(os.path.join(kit, f["path"])) != f["size"]]
        label = f"[{n}/{len(ids)}] {items[fid]['name']['ja']} ({fid})"
        if not need:
            print(label, "ダウンロード済み")
            continue
        for f in need:
            url = KIT_BASE + (f.get("url") or f"kit/fish/{f['path']}")
            save(os.path.join(kit, f["path"]), fetch(url))
        print(label, f"{sum(f['size'] for f in need) / 1e6:.1f}MB")

    # ダウンロード済みの全部を available.json に書く（index.html が読む）
    have = []
    for fid, it in items.items():
        if it["kit"] != "fish":
            continue
        if all(os.path.exists(os.path.join(kit, f["path"])) for f in it["files"]):
            have.append({"id": fid, "ja": it["name"]["ja"], "en": it["name"]["en"]})
    with open(os.path.join(kit, "available.json"), "w", encoding="utf-8") as f:
        json.dump(have, f, ensure_ascii=False, indent=1)
    print(f"使える魚: {len(have)} 種類 → swarm/kit/available.json")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("ids", nargs="*", help="追加する魚の ID")
    p.add_argument("--all", action="store_true", help="全種類をダウンロード")
    p.add_argument("--list", action="store_true", help="魚の ID 一覧を表示して終わる")
    p.add_argument("--force", action="store_true", help="ダウンロード済みでも取り直す")
    args = p.parse_args()

    manifest = load_manifest()
    fish = {k: v for k, v in manifest["items"].items() if v["kit"] == "fish"}
    if args.list:
        for k, v in fish.items():
            print(f"{k:18s} {v['name']['ja']}  /  {v['name']['en']}")
        return
    ids = list(fish) if args.all else (args.ids or DEFAULT_FISH)
    setup_three(args.force)
    setup_kit(manifest, ids, args.force)
    print("\n準備完了。次は swarm フォルダで  python -m http.server 8000  を実行し、"
          "Chrome で http://localhost:8000/ を開いてください")


if __name__ == "__main__":
    sys.exit(main())
