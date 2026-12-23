"""OpenAI の画像生成で、世界の素材(空・地面・生き物)を作る。
OPENAI_API_KEY が無ければ、認証はネットワーク側で付く前提でそのまま送る。
使い方: python make_images.py world.json [名前 ...] [--dry]
省略時は未生成のものすべて。--dry は送信せずプロンプトだけ表示する。"""
import base64, io, json, os, sys, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "img"
MODEL = os.environ.get("IMAGE_MODEL", "gpt-image-2.6-sunburst")
SKY = ("Seamless 360 degree equirectangular panorama, 2:1, horizon exactly at mid height, left and right edges match. "
       "Photorealistic cinematic matte painting, rich natural detail, no text, no people, no frame. ")
GROUND = ("Seamless tileable photorealistic ground texture, seen straight from above, flat even lighting, no shadows from outside, "
          "no objects, no text, fills the whole frame. ")
LIFE = ("Sprite sheet, exactly four separate creatures in a 2 by 2 grid, each centered in its own quadrant with wide empty margins, "
        "nothing crossing the quadrant borders, full body side view facing right, photorealistic with fine material detail, "
        "on a perfectly flat pure black #000000 background, no shadows, no ground, no text, no grid lines. ")

def jobs(world):
    """解析結果の場面ごとに、空・地面・生き物の3枚を割り当てる。"""
    out = {}
    for i, s in enumerate(world["sections"]):
        p = s["prompt"]
        out[f"sky{i}"] = ("2048x1024", SKY + "Scene: " + p)
        out[f"ground{i}"] = ("1024x1024", GROUND + "The ground material found in this scene: " + p)
        out[f"life{i}"] = ("1024x1024", LIFE + "Four different flying or leaping creatures that would live in this scene: " + p)
    return out

def make(name):
    size, prompt = JOBS[name]
    body = {"model": MODEL, "prompt": prompt, "size": size, "quality": "medium", "n": 1}
    req = urllib.request.Request("https://api.openai.com/v1/images/generations", json.dumps(body).encode(),
        {"Content-Type": "application/json", "Authorization": "Bearer " + os.environ.get("OPENAI_API_KEY", "proxy-injected")})
    try:
        r = json.load(urllib.request.urlopen(req, timeout=300))
    except urllib.error.HTTPError as e:
        return f"{name}: HTTP {e.code} {e.read().decode()[:400]}"
    im = Image.open(io.BytesIO(base64.b64decode(r["data"][0]["b64_json"]))).convert("RGB")
    im.save(OUT / f"{name}.jpg", quality=88)
    return f"{name}: {im.size} {r.get('usage', {}).get('total_tokens')} tokens"

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--dry"]
    JOBS = jobs(json.load(open(args[0])))
    names = args[1:] or [n for n in JOBS if not (OUT / f"{n}.jpg").exists()]
    if "--dry" in sys.argv:
        for n in names: print(n, *JOBS[n], sep=" | ")
        sys.exit()
    OUT.mkdir(exist_ok=True)
    with ThreadPoolExecutor(3) as ex:
        for line in ex.map(make, names): print(line, flush=True)
