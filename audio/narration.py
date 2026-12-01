"""ナレーション生成（Kokoro-82M / Apache-2.0, オフライン）

レビュー用の仮ナレーション。本番はプロのナレーター収録 or 商用ライセンスTTSに差し替え推奨。
usage: python narration.py <timeline.json> <model.onnx> <voices.bin> <out_dir> [voice] [speed]
読み上げ文は timeline.json の narration[].read（無ければ text）。
"""
import sys, json
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro
from misaki import ja

def main():
    tl_path, model, voices, out_dir = sys.argv[1:5]
    voice = sys.argv[5] if len(sys.argv) > 5 else "jf_alpha"
    speed = float(sys.argv[6]) if len(sys.argv) > 6 else 0.92
    tl = json.load(open(tl_path, encoding="utf-8"))
    LINES = [(n["id"], n.get("read", n["text"]), n.get("speed", speed)) for n in tl["narration"]]
    kokoro = Kokoro(model, voices)
    g2p = ja.JAG2P()
    meta = {}
    for key, text, sp in LINES:
        ph = g2p(text)
        if isinstance(ph, tuple):
            ph = ph[0]
        audio, sr = kokoro.create(ph, voice=voice, speed=sp, lang="ja", is_phonemes=True)
        audio = np.asarray(audio, dtype=np.float32)
        # 先頭・末尾の無音をトリム（-50dB）
        thr = 10 ** (-50 / 20) * np.max(np.abs(audio))
        idx = np.where(np.abs(audio) > thr)[0]
        audio = audio[max(idx[0] - int(0.02 * sr), 0): idx[-1] + int(0.08 * sr)]
        sf.write(f"{out_dir}/{key}.wav", audio, sr)
        meta[key] = {"text": text, "phonemes": ph, "duration": round(len(audio) / sr, 3), "sr": sr}
        print(key, round(len(audio) / sr, 2), "s", ph)
    with open(f"{out_dir}/narration.json", "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)

if __name__ == "__main__":
    main()
