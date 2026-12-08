"""SE合成 + ナレーション配置 + BGMダッキング + ラウドネス正規化 → mix.wav

usage: python mix.py <timeline.json> <music_raw.wav> <narration_dir> <out_dir> [variant]
尺は timeline.json の "duration"（無ければ30秒）。
variant: 冒頭フックの版（A=依頼文のコピー / B=投稿戦略のフック案1）。B のときは mix_B.wav を書き出す
出力:
  <out_dir>/mix.wav              … 完成ミックス（48kHz/16bit/stereo, -14 LUFS, TP≒-1.5dBFS）
  <out_dir>/stem_music.wav       … BGMのみ（ダッキング前）
  <out_dir>/stem_narration.wav   … ナレーションのみ
  <out_dir>/stem_sfx.wav         … SEのみ
  <out_dir>/narration-timing.json… 字幕同期用（start/end秒）
"""
import json
import sys

import numpy as np
import pyloudnorm as pyln
import soundfile as sf
from scipy import signal

SR = 48000
DUR = 30.0
N = int(SR * DUR)
rng = np.random.default_rng(7)


def t_axis(sec):
    return np.arange(int(sec * SR)) / SR


def bandpass(x, lo, hi, order=4):
    sos = signal.butter(order, [lo, hi], btype="band", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def highpass(x, f, order=4):
    sos = signal.butter(order, f, btype="high", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def lowpass(x, f, order=4):
    sos = signal.butter(order, f, btype="low", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def place(buf, x, t, gain=1.0):
    i = int(t * SR)
    if x.ndim == 1:
        x = np.stack([x, x], axis=1)
    j = min(N, i + len(x))
    if j > i:
        buf[i:j] += x[: j - i] * gain


def db(v):
    return 10 ** (v / 20)


def make_ir(sec=1.6, decay=3.2, predelay=0.012):
    """簡易ルームIR（ステレオ相関を崩したノイズの指数減衰）"""
    t = t_axis(sec)
    env = np.exp(-decay * t)
    l = rng.standard_normal(len(t)) * env
    r = rng.standard_normal(len(t)) * env
    l = lowpass(l, 7000, 2)
    r = lowpass(r, 7000, 2)
    pad = np.zeros(int(predelay * SR))
    ir = np.stack([np.concatenate([pad, l]), np.concatenate([pad, r])], axis=1)
    return ir / np.sqrt(np.sum(ir ** 2))


def reverb(x, ir, wet):
    if x.ndim == 1:
        x = np.stack([x, x], axis=1)
    out = np.zeros((len(x) + len(ir) - 1, 2))
    for c in range(2):
        out[:, c] = signal.fftconvolve(x[:, c], ir[:, c])
    out = out[: len(x)]
    return x * (1 - wet) + out * wet * 2.2


# ---------------- SE ----------------
def sfx_drawer():
    """木の引き出しを静かに引く音（摩擦ノイズ＋最後の小さな当たり）"""
    L = 1.15
    t = t_axis(L)
    w = rng.standard_normal(len(t))
    brown = np.cumsum(w)
    brown = highpass(brown, 120, 2)
    fr = bandpass(brown, 220, 2600)
    grain = lowpass(rng.standard_normal(len(t)), 45, 2)
    grain = 1 + 2.2 * grain / (np.max(np.abs(grain)) + 1e-9)
    env = np.clip(t / 0.12, 0, 1) * np.clip((0.95 - t) / 0.35, 0, 1) ** 0.8
    x = fr * grain * env
    x /= np.max(np.abs(x)) + 1e-9
    # 当たり
    tk = t_axis(0.25)
    f = 95 * np.exp(-tk * 2.0)
    thunk = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tk * 22)
    click = lowpass(rng.standard_normal(len(tk)), 1800, 2) * np.exp(-tk * 90) * 0.5
    i = int(0.93 * SR)
    x[i:i + len(tk)] += (thunk * 0.9 + click)[: len(x) - i]
    x = x / (np.max(np.abs(x)) + 1e-9)
    pan = np.stack([x * 0.9, x * 1.0], axis=1)
    return pan * db(-21)


def sfx_glint(gain=1.0):
    """宝石のきらめき：非整数倍音の高域ベル"""
    L = 1.8
    t = t_axis(L)
    out = np.zeros((len(t), 2))
    partials = [(3729, 0.55, 1.0), (4978, 0.42, 0.8), (6272, 0.35, 0.6), (7459, 0.3, 0.45), (9956, 0.22, 0.3)]
    for k, (f, tau, a) in enumerate(partials):
        off = int(rng.uniform(0, 0.07) * SR)
        tt = t[: len(t) - off]
        trem = 1 + 0.25 * np.sin(2 * np.pi * rng.uniform(5, 9) * tt)
        s = a * np.sin(2 * np.pi * f * tt + rng.uniform(0, 6.28)) * np.exp(-tt / tau) * trem
        s *= np.clip(tt / 0.004, 0, 1)
        p = 0.5 + 0.35 * (-1) ** k
        out[off:, 0] += s * (1 - p) * 2
        out[off:, 1] += s * p * 2
    out /= np.max(np.abs(out)) + 1e-9
    return out * db(-27) * gain


def sfx_whoosh(L=1.15):
    """指輪の輪をくぐる：上昇する帯域ノイズ"""
    t = t_axis(L)
    w = rng.standard_normal((len(t), 2))
    nb = 10
    out = np.zeros_like(w)
    centers = np.geomspace(250, 6000, nb)
    for i, c in enumerate(centers):
        band = np.stack([bandpass(w[:, 0], c / 1.35, c * 1.35, 2), bandpass(w[:, 1], c / 1.35, c * 1.35, 2)], axis=1)
        pos = i / (nb - 1)
        g = np.exp(-((t / L - pos) ** 2) / (2 * 0.12 ** 2))
        out += band * g[:, None]
    env = (t / L) ** 2.2 * np.clip((L - t) / 0.06, 0, 1)
    out *= env[:, None]
    out /= np.max(np.abs(out)) + 1e-9
    return out * db(-22)


def sfx_bloom():
    """光が満ちる：高域の空気感ノイズ＋柔らかい減衰"""
    L = 2.2
    t = t_axis(L)
    w = rng.standard_normal((len(t), 2))
    x = highpass(w, 3500, 2)
    x = lowpass(x, 12000, 2)
    env = np.clip(t / 0.03, 0, 1) * np.exp(-t / 0.55)
    x *= env[:, None]
    x /= np.max(np.abs(x)) + 1e-9
    return x * db(-30)


def sfx_tick():
    """知識動画の項目切り替え：紙をめくるような短いクリック＋ごく小さな高音"""
    L = 0.35
    t = t_axis(L)
    click = bandpass(rng.standard_normal(len(t)), 1800, 7000, 2) * np.exp(-t * 140)
    tone = np.sin(2 * np.pi * 2637 * t) * np.exp(-t * 26) * 0.25
    x = click + tone
    x /= np.max(np.abs(x)) + 1e-9
    return np.stack([x * 0.95, x], axis=1) * db(-30)


def sfx_swell():
    """実写パートへの到達：ごく低いサブのふくらみ"""
    L = 1.6
    t = t_axis(L)
    f = 46
    x = np.sin(2 * np.pi * f * t) * np.sin(np.pi * np.clip(t / L, 0, 1)) ** 2
    return np.stack([x, x], axis=1) * db(-24)


def main():
    tl_path, music_path, nar_dir, out_dir = sys.argv[1:5]
    variant = sys.argv[5] if len(sys.argv) > 5 else "A"
    suffix = "" if variant == "A" else f"_{variant}"
    tl = json.load(open(tl_path, encoding="utf-8"))
    global DUR, N
    DUR = float(tl.get("duration", 30.0))
    N = int(SR * DUR)

    # ---- BGM ----
    music, sr = sf.read(music_path, always_2d=True)
    assert sr == SR, sr
    music = music[:N]
    if len(music) < N:
        music = np.pad(music, ((0, N - len(music)), (0, 0)))
    music = highpass(music, 38, 2)
    t = np.arange(N) / SR
    fade = np.clip((DUR - t) / 1.4, 0, 1) ** 1.5
    music *= fade[:, None]

    # ---- ナレーション ----
    nar = np.zeros((N, 2))
    vo_env = np.zeros(N)
    timing = []
    vo_ir = make_ir(0.7, 7.0, 0.008)
    for line in tl["narration"]:
        x, vsr = sf.read(f"{nar_dir}/{line['id']}.wav")
        if x.ndim > 1:
            x = x.mean(axis=1)
        x = signal.resample_poly(x, SR, vsr)
        x = highpass(x, 85, 2)
        # 発話ごとのRMSを揃える
        rms = np.sqrt(np.mean(x[np.abs(x) > 0.01 * np.max(np.abs(x))] ** 2))
        x = x / (rms + 1e-9) * db(-20)
        # 簡易コンプレッサ（ピークを抑える）
        env = np.abs(signal.hilbert(x))
        env = lowpass(env, 20, 1)
        gr = np.minimum(1.0, (db(-12) / (env + 1e-9)) ** 0.5)
        x = x * gr
        dur = len(x) / SR
        timing.append({"id": line["id"], "text": line["text"], "start": round(line["start"], 3), "end": round(line["start"] + dur, 3)})
        if line.get("variant", variant) != variant:
            continue  # 他の版の冒頭ナレーションは字幕タイミングだけ記録して音は入れない
        xs = reverb(x, vo_ir, 0.10)
        place(nar, xs, line["start"])
        i0, i1 = int(line["start"] * SR), min(N, int((line["start"] + dur) * SR))
        vo_env[i0:i1] = 1.0
        if line["start"] + dur > DUR - 0.25:
            print("WARNING: narration overruns", line["id"], line["start"] + dur)

    # ダッキング用エンベロープ（アタック150ms / リリース450ms 相当）
    k = int(0.25 * SR)
    win = np.hanning(2 * k)
    win /= win.sum()
    vo_s = np.convolve(vo_env, win, mode="same")
    vo_s = np.clip(vo_s * 1.6, 0, 1)
    duck = 1 - (1 - db(-7.0)) * vo_s

    # ---- SE ----
    sfx = np.zeros((N, 2))
    sfx_ir = make_ir(2.4, 2.2, 0.02)
    for cue in tl["sfx"]:
        ty = cue["type"]
        if ty == "drawer":
            x = sfx_drawer(); x = reverb(x, sfx_ir, 0.12)
        elif ty == "glint":
            x = sfx_glint(cue.get("gain", 1.0)); x = reverb(x, sfx_ir, 0.35)
        elif ty == "whoosh":
            x = sfx_whoosh(cue.get("len", 1.15)); x = reverb(x, sfx_ir, 0.25)
        elif ty == "bloom":
            x = sfx_bloom(); x = reverb(x, sfx_ir, 0.4)
        elif ty == "swell":
            x = sfx_swell()
        elif ty == "tick":
            x = sfx_tick(); x = reverb(x, sfx_ir, 0.2)
        else:
            continue
        place(sfx, x, cue["t"])

    # ---- ミックス ----
    music_bus = music * db(float(tl.get("music_gain_db", 8.5)))
    mix = music_bus * duck[:, None] + nar * db(1.5) + sfx

    meter = pyln.Meter(SR)
    lufs = meter.integrated_loudness(mix)
    target = -14.0
    mix *= db(target - lufs)

    # ルックアヘッド・リミッタ（-1.5 dBFS、4倍オーバーサンプリングでTP近似）
    ceiling = db(-1.5)
    os4 = signal.resample_poly(mix, 4, 1, axis=0)
    peak = np.max(np.abs(os4), axis=1)
    peak = signal.resample_poly(peak, 1, 4)[: len(mix)]
    need = np.minimum(1.0, ceiling / (np.abs(peak) + 1e-9))
    la = int(0.005 * SR)
    g = np.array([np.min(need[max(0, i - la):i + la + 1]) for i in range(0, len(need), 64)])
    g = np.repeat(g, 64)[: len(mix)]
    g = signal.filtfilt(*signal.butter(1, 30, fs=SR), g)
    g = np.minimum(g, 1.0)
    mix *= g[:, None]
    mix = np.clip(mix, -0.999, 0.999)
    print("integrated LUFS before:", round(lufs, 2), "after:", round(meter.integrated_loudness(mix), 2))
    print("peak dBFS:", round(20 * np.log10(np.max(np.abs(mix))), 2))

    sf.write(f"{out_dir}/mix{suffix}.wav", mix.astype(np.float32), SR, subtype="PCM_16")
    if suffix:
        json.dump(timing, open(f"{out_dir}/narration-timing.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
        return
    sf.write(f"{out_dir}/stem_music.wav", (music_bus * db(target - lufs)).astype(np.float32), SR, subtype="PCM_16")
    sf.write(f"{out_dir}/stem_narration.wav", np.clip(nar * db(1.5) * db(target - lufs), -1, 1).astype(np.float32), SR, subtype="PCM_16")
    sf.write(f"{out_dir}/stem_sfx.wav", np.clip(sfx * db(target - lufs), -1, 1).astype(np.float32), SR, subtype="PCM_16")
    json.dump(timing, open(f"{out_dir}/narration-timing.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    for tm in timing:
        print(tm["id"], tm["start"], "→", tm["end"])


if __name__ == "__main__":
    main()
