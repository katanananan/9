"""Forma（いまの名前は Sculta）で作った立体を、群れの形「forma」として書き出す。

swarm/forma/*.sculta（Sculta-Pipe のスクリプト）を 1 つずつ Sculta で形にして、
swarm/forms/forma/<名前>.glb と一覧の forma.json を作る。ページと render_headless.cjs は起動時にこれを読む。

    python tools/make_forma.py                       # 全部
    python tools/make_forma.py --names star,comet    # 一部だけ
    python tools/make_forma.py --preview             # swarm/preview_forma.png に一覧（Sculta の簡単な描画）

Sculta は swarm フォルダで `npm install` すると入る（package.json の sculta-3d）。入っていなければ npx で取ってくる。

スクリプトの先頭に `# swarm: {...}` の行を書くと、群れでの扱いを変えられる:
    size     大きさ（1 = 魚と同じくらい。いちばん長い所で測る）
    forward  進む向きに向ける軸（Sculta の座標で "+x" "-x" "+y" "-y" "+z" "-z"）。書かなければ、ゆっくり回る
"""

import argparse
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SWARM = os.path.join(ROOT, "swarm")
VERSION = "0.4.6"
AXES = ("+x", "-x", "+y", "-y", "+z", "-z")


def sculta_cmd():
    local = os.path.join(SWARM, "node_modules", ".bin", "sculta")
    if os.path.exists(local):
        return [local]
    npx = shutil.which("npx")
    if not npx:
        sys.exit("Sculta が見つかりません。Node.js を入れて、swarm フォルダで npm install してください")
    return [npx, "-y", "-p", f"sculta-3d@{VERSION}", "sculta"]


def read_meta(path):
    meta = {"size": 1.0, "forward": None}
    with open(path, encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if s.startswith("# swarm:"):
                meta.update(json.loads(s[len("# swarm:"):]))
    if meta["forward"] is not None and meta["forward"] not in AXES:
        sys.exit(f"{os.path.basename(path)}: forward は {', '.join(AXES)} のどれか")
    return meta


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", default=os.path.join(SWARM, "forma"), help="スクリプトのフォルダ")
    ap.add_argument("--out", default=os.path.join(SWARM, "forms", "forma"), help="書き出すフォルダ")
    ap.add_argument("--names", help="作る物の名前（カンマ区切り）。省略で全部")
    ap.add_argument("--preview", action="store_true", help="swarm/preview_forma.png に一覧を出す（Pillow が要る）")
    args = ap.parse_args()

    scripts = sorted(f[:-7] for f in os.listdir(args.src) if f.endswith(".sculta"))
    if args.names:
        want = [n.strip() for n in args.names.split(",") if n.strip()]
        missing = [n for n in want if n not in scripts]
        if missing:
            sys.exit(f"スクリプトがありません: {', '.join(missing)}")
        build = want
    else:
        build = scripts
    os.makedirs(args.out, exist_ok=True)
    cmd = sculta_cmd()

    index_path = os.path.join(args.out, "forma.json")
    models = {}
    if os.path.exists(index_path):
        with open(index_path, encoding="utf-8") as f:
            models = {m["name"]: m for m in json.load(f).get("models", [])}

    for name in build:
        src = os.path.join(args.src, name + ".sculta")
        meta = read_meta(src)
        glb = os.path.join(args.out, name + ".glb")
        png = os.path.join(args.out, name + ".png")
        run = cmd + ["eval", "--strict", "--scene", "--out", glb, "--render", png, "--view", "iso", "--size", "256", src]
        r = subprocess.run(run, capture_output=True, text=True)
        if r.returncode != 0 or not os.path.exists(glb):
            sys.exit(f"{name}: Sculta がエラーを返しました\n{r.stdout}{r.stderr}")
        models[name] = {"name": name, "file": name + ".glb", "preview": name + ".png",
                        "size": float(meta["size"]), "forward": meta["forward"]}
        print(f"{name}: {os.path.getsize(glb) // 1024} KB")

    # スクリプトが消えた物は一覧から外す
    models = {k: v for k, v in models.items() if k in scripts}
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump({"sculta": VERSION, "models": [models[k] for k in sorted(models)]}, f, ensure_ascii=False, indent=1)
    print(f"一覧: {index_path}（{len(models)} 個）")

    if args.preview:
        from PIL import Image
        names = sorted(models)
        cols = min(len(names), 6)
        rows = (len(names) + cols - 1) // cols
        sheet = Image.new("RGB", (256 * cols, 256 * rows), "white")
        for i, n in enumerate(names):
            p = os.path.join(args.out, models[n]["preview"])
            if os.path.exists(p):
                sheet.paste(Image.open(p).convert("RGB").resize((256, 256)), ((i % cols) * 256, (i // cols) * 256))
        out = os.path.join(SWARM, "preview_forma.png")
        sheet.save(out)
        print(f"一覧の画像: {out}")


if __name__ == "__main__":
    main()
