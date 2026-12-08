"""知識シリーズ「保存版｜眠っているジュエリーの読み方」用のBGM（第1回 28.5秒）→ MIDI 書き出し。

CMのBGM（静かで映画的）とは別に、知識動画向けに「軽く・明るく・邪魔をしない」方向で作曲。
80BPM（1拍0.75秒）、変ホ長調。ナレーションの邪魔をしないよう中低域を薄くし、
項目が切り替わるたびにチェレスタが小さく鳴る（めくる合図）。
  0–3.3s   問いかけ : チェレスタの上行モチーフが属音で止まる（「？」）
  3.3–23.4 本編     : E♭ – Cm7 – A♭maj7 – B♭sus4 をピアノの分散和音とピチカートで
  23.4–    まとめ   : E♭add9 に解決して静止（保存用の画面）
usage: python knowledge_music.py out.mid [items_json]
"""
import json
import sys

import mido

TPB = 480  # 60BPM で書き出し → 1拍=1秒、時間は秒で指定
PIANO, CELESTA, PIZZ, PAD, HARP = 0, 8, 45, 89, 46
CH = {"piano": 0, "celesta": 1, "pizz": 2, "pad": 3, "harp": 4}
PROG = {"piano": PIANO, "celesta": CELESTA, "pizz": PIZZ, "pad": PAD, "harp": HARP}
notes = []
cc = []


def n(t, d, p, v, inst):
    notes.append((t, d, p, v, inst))


def chord(t, d, ps, v, inst):
    for p in ps:
        n(t, d, p, v, inst)


def ramp(inst, t0, t1, v0, v1, ctrl=11, res=0.1):
    steps = max(1, int((t1 - t0) / res))
    for i in range(steps + 1):
        cc.append((t0 + (t1 - t0) * i / steps, inst, ctrl, int(round(v0 + (v1 - v0) * i / steps))))


BEAT = 0.75
E8 = BEAT / 2

# ---- 0–3.3 問いかけ ----
ramp("pad", 0.0, 1.5, 40, 88)
chord(0.0, 1.8, [44, 60, 63, 67], 40, "pad")      # A♭maj7
chord(1.8, 1.6, [46, 63, 65, 70], 40, "pad")      # B♭sus4（解決しない）
for t, p, v in [(0.30, 79, 46), (0.62, 82, 44), (0.94, 84, 46), (1.45, 82, 40), (2.05, 77, 42)]:
    n(t, 1.4, p, v, "celesta")
n(0.30, 2.8, 51, 34, "piano")
n(2.05, 1.2, 70, 30, "piano")

# ---- 3.3–23.4 本編 ----
BARS = [
    (3.3, [51, 58, 63, 67, 70], [39, 51], [51, 55, 58, 63]),   # E♭
    (6.3, [48, 55, 60, 63, 67], [36, 48], [48, 55, 58, 63]),   # Cm7
    (9.3, [44, 51, 60, 63, 67], [32, 44], [44, 60, 63, 67]),   # A♭maj7
    (12.3, [46, 53, 63, 65, 70], [34, 46], [46, 63, 65, 70]),  # B♭sus4
    (15.3, [51, 58, 63, 67, 70], [39, 51], [51, 55, 58, 63]),  # E♭
    (18.3, [48, 55, 60, 63, 67], [36, 48], [48, 55, 58, 63]),  # Cm7
    (21.3, [44, 51, 60, 63, 67], [32, 44], [44, 60, 63, 67]),  # A♭maj7（短く）
]
ramp("pad", 3.3, 4.5, 70, 78)
for i, (t0, arp, bass, padc) in enumerate(BARS):
    length = 3.0 if i < len(BARS) - 1 else 1.3
    chord(t0, length + 0.15, padc, 30, "pad")
    # ピアノの分散和音（8分）：上下に揺れる形
    order = [0, 2, 1, 3, 2, 4, 3, 2]
    k = 0
    t = t0
    while t < t0 + length - 0.01:
        p = arp[order[k % len(order)]]
        v = 40 if k % 2 == 0 else 33
        n(t, E8 * 1.8, p + 12, v, "piano")
        k += 1
        t += E8
    # ピチカートのベース（1拍目と3拍目）
    n(t0, 0.5, bass[0], 52, "pizz")
    if length > 2:
        n(t0 + BEAT * 2, 0.5, bass[1], 44, "pizz")
# 属和音で一瞬ためる
chord(22.6, 0.85, [46, 62, 65, 70], 34, "pad")
n(22.6, 0.5, 34, 48, "pizz")
for j, p in enumerate([70, 74, 77]):
    n(22.6 + j * E8 * 0.66, 0.9, p + 12, 34, "piano")

# 項目が切り替わる合図（チェレスタ2音）
items = [3.3, 7.4, 11.9, 16.6, 20.0]
if len(sys.argv) > 2:
    d = json.load(open(sys.argv[2], encoding="utf-8"))
    items = [it["start"] for it in d["items"]]
for i, t in enumerate(items):
    hi = [87, 89, 91, 87, 94][i % 5]
    n(t + 0.02, 1.0, hi, 40, "celesta")
    n(t + 0.17, 1.0, hi - 5, 32, "celesta")

# ---- 23.4– まとめ ----
ramp("pad", 23.4, 28.4, 92, 40)
chord(23.4, 5.2, [39, 51, 58, 63, 65, 67], 42, "pad")  # E♭add9
n(23.4, 3.0, 27, 50, "pizz")
for j, p in enumerate([63, 67, 70, 75, 77, 79, 82]):
    n(23.45 + j * 0.16, 3.6, p, 38 - j, "harp")
for t, p, v in [(24.6, 87, 34), (25.3, 82, 30), (26.2, 79, 28)]:
    n(t, 1.8, p, v, "celesta")
n(23.4, 4.5, 51, 36, "piano")
n(23.4, 4.5, 58, 32, "piano")
n(23.4, 4.5, 67, 32, "piano")


def main():
    out = sys.argv[1]
    mid = mido.MidiFile(ticks_per_beat=TPB)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("set_tempo", tempo=1_000_000, time=0))
    mid.tracks.append(meta)
    for inst, ch in CH.items():
        tr = mido.MidiTrack()
        tr.append(mido.Message("program_change", program=PROG[inst], channel=ch, time=0))
        tr.append(mido.Message("control_change", control=7, value=100, channel=ch, time=0))
        tr.append(mido.Message("control_change", control=91, value=70, channel=ch, time=0))
        ev = []
        for (t, d, p, v, i) in notes:
            if i != inst:
                continue
            ev.append((int(t * TPB), 1, mido.Message("note_on", note=p, velocity=v, channel=ch)))
            ev.append((int((t + d) * TPB), 0, mido.Message("note_off", note=p, velocity=0, channel=ch)))
        for (t, i, c, val) in cc:
            if i == inst:
                ev.append((int(t * TPB), 2, mido.Message("control_change", control=c, value=val, channel=ch)))
        ev.sort(key=lambda e: (e[0], e[1]))
        last = 0
        for tick, _, msg in ev:
            msg.time = tick - last
            last = tick
            tr.append(msg)
        mid.tracks.append(tr)
    mid.save(out)
    print("wrote", out, "notes:", len(notes))


if __name__ == "__main__":
    main()
