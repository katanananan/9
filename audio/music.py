"""オリジナルBGM（30秒）の作曲 → MIDI 書き出し。

映像の章立てに和声・音色の展開を合わせている（60BPM = 1拍1秒）。
  A  0–4s   眠る指輪      : 変ロ短調add9のパッド＋オルゴールのような単音
  B  4–10s  思い出        : ピアノのアルペジオ（G♭maj7 → D♭/F → E♭m7 → A♭sus4）
  C  10–20s 新しいかたちへ : ハープの上行アルペジオと弦のクレッシェンド、チェレスタの光
  D  20–26s 実際の工房     : D♭メジャーで解決、ピアノの旋律（記憶のモチーフ回帰）
  E  26–30s ロゴ          : D♭add9 に着地、鐘のような余韻
usage: python music.py out.mid
"""
import sys
import mido

TPB = 480  # ticks per beat, 60BPM → 1 beat = 1 sec

# GM program numbers (0-indexed)
PIANO, STRINGS, PAD, CELESTA, CELLO, HARP = 0, 49, 89, 8, 42, 46
CH = {"piano": 0, "strings": 1, "pad": 2, "celesta": 3, "cello": 4, "harp": 5}
PROG = {"piano": PIANO, "strings": STRINGS, "pad": PAD, "celesta": CELESTA, "cello": CELLO, "harp": HARP}

notes = []  # (start, dur, pitch, vel, inst)
cc = []     # (time, inst, controller, value)


def n(t, d, p, v, inst):
    notes.append((t, d, p, v, inst))


def chord(t, d, pitches, v, inst):
    for p in pitches:
        n(t, d, p, v, inst)


def arp(t, step, pitches, v, inst, hold=1.6, vel_slope=0):
    for i, p in enumerate(pitches):
        n(t + i * step, hold, p, int(v + vel_slope * i), inst)


def ramp(inst, t0, t1, v0, v1, ctrl=11, res=0.1):
    steps = max(1, int((t1 - t0) / res))
    for i in range(steps + 1):
        cc.append((t0 + (t1 - t0) * i / steps, inst, ctrl, int(round(v0 + (v1 - v0) * i / steps))))


# ---------------- A: 0–4s 眠る指輪 ----------------
ramp("pad", 0.0, 2.5, 30, 92)
chord(0.05, 4.4, [46, 53, 61, 72], 52, "pad")            # B♭m(add9)
n(0.75, 1.6, 77, 34, "piano")                            # F5
n(1.55, 1.5, 73, 30, "piano")                            # D♭5
n(2.35, 1.7, 72, 30, "piano")                            # C5
n(3.25, 1.4, 68, 27, "piano")                            # A♭4

# ---------------- B: 4–10s 思い出 ----------------
ramp("pad", 4.0, 9.8, 85, 70)
chord(4.0, 2.2, [42, 54, 61, 65], 40, "pad")             # G♭maj7
chord(6.0, 2.2, [41, 56, 61, 65], 40, "pad")             # D♭/F
chord(8.0, 1.2, [39, 54, 58, 61], 40, "pad")             # E♭m7
chord(9.0, 1.2, [44, 56, 61, 63], 40, "pad")             # A♭sus4
n(4.0, 2.0, 42, 44, "piano")                             # G♭2
arp(4.0, 0.5, [54, 61, 65, 70], 36, "piano", hold=1.4)
n(6.0, 2.0, 41, 42, "piano")                             # F2
arp(6.0, 0.5, [56, 61, 65, 68], 35, "piano", hold=1.4)
n(8.0, 1.0, 39, 40, "piano")                             # E♭2
arp(8.0, 0.25, [54, 58, 61, 66], 33, "piano", hold=1.0)
n(9.0, 1.0, 44, 40, "piano")                             # A♭2
arp(9.0, 0.25, [56, 61, 63, 68], 34, "piano", hold=1.0)
# 記憶のモチーフ（高音）
n(4.5, 1.4, 80, 30, "piano")                             # A♭5
n(6.5, 1.2, 77, 28, "piano")                             # F5
n(7.5, 1.0, 75, 27, "piano")                             # E♭5

# ---------------- C: 10–20s 新しいかたちへ ----------------
ramp("strings", 10.0, 19.8, 30, 110)
ramp("cello", 10.0, 19.8, 55, 100)
ramp("pad", 10.0, 12.0, 70, 55)
# 和声: B♭m7 | G♭maj9 | E♭m9 | Fm7 | A♭sus4 | A♭
chord(10.0, 2.6, [58, 65, 68, 73], 50, "strings")
chord(12.5, 2.6, [58, 65, 68, 73], 52, "strings")
chord(15.0, 2.1, [58, 63, 66, 73], 54, "strings")
chord(17.0, 1.1, [60, 63, 68, 72], 56, "strings")
chord(18.0, 1.1, [61, 63, 68, 75], 58, "strings")
chord(19.0, 1.2, [60, 63, 68, 72], 62, "strings")
n(10.0, 2.6, 46, 52, "cello"); n(12.5, 2.6, 42, 52, "cello"); n(15.0, 2.1, 39, 54, "cello")
n(17.0, 1.1, 41, 56, "cello"); n(18.0, 2.1, 44, 60, "cello")
chord(10.0, 2.6, [34, 46], 44, "piano")
chord(12.5, 2.6, [30, 42], 44, "piano")
chord(15.0, 2.1, [27, 39], 46, "piano")
chord(17.0, 1.0, [29, 41], 46, "piano")
chord(18.0, 2.0, [32, 44], 50, "piano")
# ハープ: 線がかたちになっていく上行
arp(10.30, 0.25, [58, 61, 65, 68, 70, 73, 77, 80], 40, "harp", hold=2.0, vel_slope=1.2)
arp(12.55, 0.25, [54, 58, 61, 65, 68, 70, 73, 77], 42, "harp", hold=2.0, vel_slope=1.2)
arp(15.00, 0.22, [51, 54, 58, 61, 65, 66, 70, 73], 44, "harp", hold=1.8, vel_slope=1.3)
arp(17.00, 0.22, [53, 56, 60, 63], 48, "harp", hold=1.4, vel_slope=1.5)
arp(18.00, 0.20, [56, 61, 63, 68, 73], 50, "harp", hold=1.4, vel_slope=1.5)
arp(19.00, 0.16, [56, 60, 63, 68, 72, 75], 52, "harp", hold=1.2, vel_slope=2.0)
# チェレスタ: スケッチの線・宝石のきらめきに合わせる
for t, p, v in [(10.9, 85, 34), (13.4, 89, 34), (15.2, 92, 36), (16.6, 89, 34), (18.05, 97, 42), (18.35, 92, 34)]:
    n(t, 1.6, p, v, "celesta")

# ---------------- D: 20–26s 実際の工房・商品 ----------------
ramp("strings", 20.0, 25.8, 112, 92)
ramp("cello", 20.0, 25.8, 100, 80)
ramp("pad", 20.0, 21.0, 55, 75)
chord(20.0, 2.1, [37, 49], 60, "piano")                  # D♭
arp(20.0, 0.5, [56, 61, 63, 65], 40, "piano", hold=1.6)
chord(22.0, 1.05, [36, 48], 56, "piano")                 # A♭/C
arp(22.0, 0.25, [56, 60, 63, 68], 38, "piano", hold=1.0)
chord(23.0, 1.05, [34, 46], 54, "piano")                 # B♭m7
arp(23.0, 0.25, [56, 58, 61, 65], 36, "piano", hold=1.0)
chord(24.0, 2.0, [30, 42], 52, "piano")                  # G♭maj7
arp(24.0, 0.5, [54, 58, 61, 65], 35, "piano", hold=1.4)
# 旋律（記憶のモチーフの回帰）
for t, d, p, v in [(20.0, 1.0, 77, 48), (21.0, 0.5, 75, 42), (21.5, 0.5, 73, 42), (22.0, 1.0, 75, 44),
                   (23.0, 1.0, 73, 42), (24.0, 0.5, 70, 38), (24.5, 0.5, 72, 38), (25.0, 1.1, 73, 40)]:
    n(t, d + 0.2, p, v, "piano")
chord(20.0, 2.1, [61, 65, 68, 73], 64, "strings")
chord(22.0, 1.1, [60, 63, 68, 72], 60, "strings")
chord(23.0, 1.1, [58, 61, 65, 70], 58, "strings")
chord(24.0, 2.2, [58, 61, 65, 70], 56, "strings")
n(20.0, 2.1, 37, 60, "cello"); n(22.0, 1.1, 36, 56, "cello"); n(23.0, 1.1, 34, 56, "cello"); n(24.0, 2.2, 30, 54, "cello")
chord(20.0, 6.0, [49, 56, 61, 65], 34, "pad")

# ---------------- E: 26–30s ロゴ ----------------
ramp("strings", 26.0, 29.9, 88, 0)
ramp("cello", 26.0, 29.9, 78, 0)
ramp("pad", 26.0, 29.9, 75, 0)
chord(26.0, 0.8, [44, 56, 61, 63], 44, "pad")             # A♭sus4
chord(26.0, 0.8, [61, 63, 68], 40, "strings")
chord(26.8, 3.2, [37, 44], 52, "piano")                  # D♭(add9)
chord(26.8, 3.2, [63, 65, 68, 73], 40, "piano")
chord(26.8, 3.2, [61, 65, 68, 75], 50, "strings")
n(26.8, 3.2, 37, 52, "cello")
chord(26.8, 3.2, [49, 56, 63, 65], 40, "pad")
n(26.85, 2.6, 85, 46, "celesta")                          # D♭6
n(27.15, 2.4, 92, 40, "celesta")                          # A♭6
n(27.45, 2.2, 89, 34, "celesta")                          # F6


def build(path):
    mid = mido.MidiFile(ticks_per_beat=TPB)
    for inst, ch in CH.items():
        tr = mido.MidiTrack()
        mid.tracks.append(tr)
        ev = []
        ev.append((0, mido.MetaMessage("set_tempo", tempo=1_000_000)))
        ev.append((0, mido.Message("program_change", program=PROG[inst], channel=ch)))
        ev.append((0, mido.Message("control_change", control=7, value=100, channel=ch)))
        ev.append((0, mido.Message("control_change", control=91, value=70, channel=ch)))  # reverb send
        ev.append((0, mido.Message("control_change", control=93, value=10, channel=ch)))  # chorus send
        ev.append((0, mido.Message("control_change", control=11, value=100, channel=ch)))
        if inst == "harp":
            ev.append((0, mido.Message("control_change", control=10, value=40, channel=ch)))  # pan L
        if inst == "celesta":
            ev.append((0, mido.Message("control_change", control=10, value=88, channel=ch)))  # pan R
        for (t, d, p, v, i) in notes:
            if i != inst:
                continue
            ev.append((int(t * TPB), mido.Message("note_on", note=p, velocity=max(1, min(127, v)), channel=ch)))
            ev.append((int((t + d) * TPB), mido.Message("note_off", note=p, velocity=0, channel=ch)))
        for (t, i, c, v) in cc:
            if i != inst:
                continue
            ev.append((int(t * TPB), mido.Message("control_change", control=c, value=max(0, min(127, v)), channel=ch)))
        # note_off before note_on at the same tick
        ev.sort(key=lambda e: (e[0], 0 if (e[1].type == "note_off") else 1))
        last = 0
        for tick, msg in ev:
            msg.time = tick - last
            last = tick
            tr.append(msg)
    mid.save(path)


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "music.mid")
    print("notes:", len(notes))
