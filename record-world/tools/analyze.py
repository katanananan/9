"""レコードの録音を解析し、場面ごとの画像プロンプトと動きの設計図 world.json を作る。
使い方: python analyze.py 録音.wav --title "曲名" [--words "思い浮かぶ言葉"] [--out world.json]"""
import argparse, json
import numpy as np, librosa
from scipy.ndimage import maximum_filter1d, uniform_filter1d

NOTES = "C C# D D# E F F# G G# A A# B".split()
MAJ = np.array([6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88])
MIN = np.array([6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17])
SR, HOP = 22050, 512

def key_of(chroma):
    v = chroma.mean(axis=1)
    return max((np.corrcoef(np.roll(p, k), v)[0, 1], NOTES[k], m)
               for k in range(12) for p, m in ((MAJ, "major"), (MIN, "minor")))

def trim_needle(y):
    """針を落とす前と上げた後の、ほぼ無音の部分を外す。開始位置(秒)も返す。"""
    _, (a, b) = librosa.effects.trim(y, top_db=35, frame_length=8192, hop_length=2048)
    return y[a:b], a / SR

def sections(chroma, mfcc, dur):
    k = int(np.clip(round(dur / 30), 2, 8))
    f = np.vstack([librosa.util.normalize(mfcc, axis=1), librosa.util.normalize(chroma, axis=1)])
    step = max(1, int(SR / HOP))                       # 約1秒単位でまとめる
    f = librosa.util.sync(f, np.arange(0, f.shape[1], step))
    k = min(k, f.shape[1])
    t = librosa.segment.agglomerative(f, k) * step * HOP / SR
    t = [0.0] + [float(x) for x in t if 6 < x < dur - 6]
    cuts = [t[0]]
    for x in t[1:]:
        if x - cuts[-1] >= 6: cuts.append(x)
    return list(zip(cuts, cuts[1:] + [dur]))

def word(v, low, mid, high): return low if v < .33 else mid if v < .67 else high

def scene_prompt(s, tempo, mode, words):
    place = word(s["bass"], "a weightless high-altitude cloudscape", "a wide open plain of rolling dunes and water", "a deep canyon of massive monoliths")
    light = word(s["brightness"], "low moonlit darkness with a few warm lights", "long golden low sun", "blazing crystalline white light")
    air = word(s["energy"], "still mist, calm surfaces", "drifting clouds and wind-blown spray", "violent swirling clouds, sparks and debris flying")
    pace = "slow and floating" if tempo < 85 else "swaying and rolling" if tempo < 118 else "rushing and restless"
    mood = "warm, open-hearted color" if mode == "major" else "melancholic, bittersweet color"
    extra = f" Imagery to weave in: {words}." if words else ""
    return f"{place}, {light}, {air}, {pace} mood, {mood}.{extra}"

def analyze(path, title="", words=""):
    y, _ = librosa.load(path, sr=SR, mono=True)
    if len(y) == 0 or np.abs(y).max() < 1e-4: raise SystemExit("音が入っていません")
    y, start = trim_needle(y)
    dur = len(y) / SR
    if dur < 15: raise SystemExit(f"短すぎます({dur:.1f}秒)。15秒以上の録音にしてください")
    S = np.abs(librosa.stft(y, hop_length=HOP))
    fr = librosa.fft_frequencies(sr=SR)
    rms = librosa.feature.rms(S=S)[0]
    low = S[(fr > 30) & (fr < 180)].sum(0) / (S.sum(0) + 1e-9)
    cent = librosa.feature.spectral_centroid(S=S, sr=SR)[0]
    onset = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
    # 静かな部分の拍も拾えるよう、前後4秒の最大値でならす
    local = uniform_filter1d(maximum_filter1d(onset, int(4 * SR / HOP)), int(4 * SR / HOP))
    tempo, beats = librosa.beat.beat_track(onset_envelope=onset / (local + .05 * onset.max()), sr=SR, hop_length=HOP, trim=False)
    tempo = float(np.atleast_1d(tempo)[0])
    chroma = librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=HOP)
    mfcc = librosa.feature.mfcc(y=y, sr=SR, hop_length=HOP, n_mfcc=13)
    conf, tonic, mode = key_of(chroma)

    db = librosa.amplitude_to_db(rms, ref=rms.max())
    energy = np.clip((db + 24) / 22, 0, 1)             # この曲の最大音量を基準にする
    bright = np.clip((np.log2(cent + 1) - 9.6) / 2.6, 0, 1)
    bass = np.clip(low / .35, 0, 1)
    out = []
    for a, b in sections(chroma, mfcc, dur):
        sl = slice(int(a * SR / HOP), max(int(a * SR / HOP) + 1, int(b * SR / HOP)))
        s = dict(start=round(a + start, 2), end=round(b + start, 2), energy=float(energy[sl].mean()),
                 brightness=float(bright[sl].mean()), bass=float(bass[sl].mean()))
        out.append({k: round(v, 3) for k, v in s.items()})
    # 場面の違いがはっきり出るよう、曲の中での相対的な強弱を半分混ぜる
    for k in ("energy", "brightness", "bass"):
        v = np.array([s[k] for s in out]); span = np.ptp(v)
        if span > .04:
            for s, r in zip(out, (v - v.min()) / span): s[k] = round(float(.5 * s[k] + .5 * r), 3)
    for s in out:
        s["prompt"] = scene_prompt(s, tempo, mode, words)
        # 動き: 静かな場面でも止まらないよう下限を高めに取る
        s["motion"] = dict(travel=round(4 + 14 * s["energy"], 1), ground_wave=round(.8 + 3 * s["bass"], 2),
                           flock=int(60 + 240 * s["energy"]), sky_flow=round(.15 + .6 * s["energy"], 2))
    n = max(1, int(SR / HOP / 10))                     # 1秒に約10点の動きカーブ
    curve = lambda v: [round(float(x), 3) for x in uniform_filter1d(v, n)[::n]]
    return dict(title=title, words=words, needle_down=round(start, 2), duration=round(dur, 2), tempo=round(tempo, 1),
                key=f"{tonic} {mode}", key_confidence=round(float(conf), 2),
                beats=[round(float(t) + start, 3) for t in librosa.frames_to_time(beats, sr=SR, hop_length=HOP)],
                curve_step=round(n * HOP / SR, 4), curves=dict(energy=curve(energy), brightness=curve(bright), bass=curve(bass)),
                sections=out)

if __name__ == "__main__":
    p = argparse.ArgumentParser(); p.add_argument("audio"); p.add_argument("--title", default=""); p.add_argument("--words", default="")
    p.add_argument("--out", default="world.json"); a = p.parse_args()
    w = analyze(a.audio, a.title, a.words)
    json.dump(w, open(a.out, "w"), ensure_ascii=False, indent=1)
    print(f'{w["duration"]}秒  {w["tempo"]} BPM  {w["key"]}({w["key_confidence"]})  拍 {len(w["beats"])}')
    for s in w["sections"]: print(f'{s["start"]:6.1f}-{s["end"]:6.1f}  E{s["energy"]:.2f} 明{s["brightness"]:.2f} 低{s["bass"]:.2f}  {s["prompt"]}')
