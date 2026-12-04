"""変身の形（惑星・仮面）の、実写寄りのテクスチャと形のデータを作る（swarm/forms/ に書き出す）。

すべてプログラムで作る（写真や他の素材は使わない）。必要なのは numpy と Pillow だけ。
作ったものは git に入っているので、ふだんは実行しなくてよい。模様や色を変えたいときに:

    python tools/make_forms.py                 # 全部（数分かかる）
    python tools/make_forms.py --only planets  # 惑星だけ
    python tools/make_forms.py --only masks --preview   # 仮面だけ。確認用の一覧画像も作る

惑星（正距円筒図法, 横:縦 = 2:1）:
    planet_<名前>.jpg      色
    planet_<名前>_n.jpg    凹凸（法線マップ。クレーター・山など）
    planet_<名前>_r.jpg    つや（白 = ざらざら。海だけつるつる）
    planet_<名前>_e.jpg    光る部分（溶岩・恒星）
    clouds_<名前>.jpg      雲（白 = 雲。透明度として使う）
    ring_<名前>.png        輪（横 = 内側 → 外側。透明度つき）
仮面（縦長, 1:1.5）:
    mask_<名前>.jpg        色（木目・顔料・はげ・汚れ）
    mask_<名前>_n.jpg      細かい凹凸（彫り跡・刻み）
    mask_<名前>_orm.jpg    R = くぼみの暗さ, G = ざらつき, B = 金属
    mask_<名前>_geo.png    形（R,G = 高さ 16bit, B = 縁までの距離）。ブラウザで立体にする
forms.json                 一覧（ブラウザ・Blender が読む）
"""

import argparse
import json
import math
import os
import time

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "swarm", "forms")
F32 = np.float32


# ============================================================================================== 基本
class Perlin:
    """3D のパーリンノイズ（-1〜1 くらい）"""

    G = np.array([[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
                  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]], F32)

    def __init__(self, seed):
        p = np.random.default_rng(seed).permutation(256)
        self.p = np.concatenate([p, p]).astype(np.int32)
        self.off = np.random.default_rng(seed + 1).uniform(0, 256, 3).astype(F32)

    def __call__(self, x, y, z):
        x = x + self.off[0]
        y = y + self.off[1]
        z = z + self.off[2]
        xi, yi, zi = np.floor(x), np.floor(y), np.floor(z)
        xf, yf, zf = (x - xi).astype(F32), (y - yi).astype(F32), (z - zi).astype(F32)
        xi = xi.astype(np.int32) & 255
        yi = yi.astype(np.int32) & 255
        zi = zi.astype(np.int32) & 255
        fade = lambda t: t * t * t * (t * (t * 6 - 15) + 10)
        u, v, w = fade(xf), fade(yf), fade(zf)
        p, G = self.p, self.G

        def g(ix, iy, iz, dx, dy, dz):
            h = p[p[p[ix] + iy] + iz] % 12
            gr = G[h]
            return gr[..., 0] * dx + gr[..., 1] * dy + gr[..., 2] * dz

        x1, y1, z1 = (xi + 1) & 255, (yi + 1) & 255, (zi + 1) & 255
        lerp = lambda a, b, t: a + (b - a) * t
        n000 = g(xi, yi, zi, xf, yf, zf)
        n100 = g(x1, yi, zi, xf - 1, yf, zf)
        n010 = g(xi, y1, zi, xf, yf - 1, zf)
        n110 = g(x1, y1, zi, xf - 1, yf - 1, zf)
        n001 = g(xi, yi, z1, xf, yf, zf - 1)
        n101 = g(x1, yi, z1, xf - 1, yf, zf - 1)
        n011 = g(xi, y1, z1, xf, yf - 1, zf - 1)
        n111 = g(x1, y1, z1, xf - 1, yf - 1, zf - 1)
        return lerp(lerp(lerp(n000, n100, u), lerp(n010, n110, u), v),
                    lerp(lerp(n001, n101, u), lerp(n011, n111, u), v), w)


def fbm(noise, P, freq, octaves, gain=0.5, lac=2.03, ridged=False):
    x, y, z = P
    total = np.zeros_like(x)
    amp, norm = 1.0, 0.0
    f = freq
    for i in range(octaves):
        n = noise(x * f + i * 17.1, y * f - i * 9.3, z * f + i * 5.7)
        if ridged:
            n = 1 - np.abs(n * 1.4)
            n = n * n
        total += amp * n
        norm += amp
        amp *= gain
        f *= lac
    return total / norm


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    t = np.asarray(t, F32)
    if t.ndim and np.ndim(a) > t.ndim:
        t = t[..., None]
    if t.ndim and np.ndim(b) > t.ndim:
        t = t[..., None]
    return a + (np.asarray(b, F32) - a) * t


def col(hexs):
    h = hexs.lstrip("#")
    return np.array([int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)], F32) ** 2.2      # sRGB → linear


def ramp(t, stops):
    """t (0..1) を色の段階で塗る。stops = [(位置, '#rrggbb'), …]（色は linear で混ぜる）"""
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,), F32)
    pos = [s[0] for s in stops]
    cols = [col(s[1]) for s in stops]
    out[:] = cols[0]
    for i in range(len(stops) - 1):
        a, b = pos[i], pos[i + 1]
        k = np.clip((t - a) / max(b - a, 1e-6), 0, 1)[..., None]
        m = (t >= a)[..., None]
        out = np.where(m, cols[i] + (cols[i + 1] - cols[i]) * k, out)
    return out


def box_blur(a, r, axis_wrap=(False, False)):
    """箱ぼかし（r ピクセル）。2 回かけるとほぼガウス"""
    if r < 1:
        return a
    out = a.astype(F32)
    for axis, wrap in ((0, axis_wrap[0]), (1, axis_wrap[1])):
        n = out.shape[axis]
        pad = [(0, 0)] * out.ndim
        pad[axis] = (r + 1, r)
        p = np.pad(out, pad, mode="wrap" if wrap else "edge")
        c = np.cumsum(p, axis=axis, dtype=np.float64)
        hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
        lo = np.take(c, np.arange(0, n), axis=axis)
        out = ((hi - lo) / (2 * r + 1)).astype(F32)
    return out


def blur(a, r, wrap=(False, False)):
    r = int(round(r))
    return box_blur(box_blur(box_blur(a, max(1, r // 2), wrap), max(1, r // 2), wrap), max(1, r // 3), wrap) if r > 0 else a


def to_srgb8(lin):
    return (np.clip(lin, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)


def to8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def save_jpg(arr, path, q=88):
    Image.fromarray(arr).save(path, quality=q, optimize=True, subsampling=0 if arr.ndim == 3 else None) if arr.ndim == 3 \
        else Image.fromarray(arr).save(path, quality=q, optimize=True)


def normal_map(h, strength, wrap=(False, False), lat_scale=None):
    """高さ h（ピクセル単位の高さ）→ 接空間の法線マップ（OpenGL 流, 上 = 画像の上）"""
    pad_mode_x = "wrap" if wrap[1] else "edge"
    hx = np.pad(h, ((0, 0), (1, 1)), mode=pad_mode_x)
    hy = np.pad(h, ((1, 1), (0, 0)), mode="edge")
    dx = (hx[:, 2:] - hx[:, :-2]) * 0.5
    dy = (hy[2:, :] - hy[:-2, :]) * 0.5            # 行が増える = 画像の下
    if lat_scale is not None:
        dx = dx / np.maximum(lat_scale[:, None], 0.08)
    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(h)
    inv = 1 / np.sqrt(nx * nx + ny * ny + nz * nz)
    return to8(np.stack([nx * inv, ny * inv, nz * inv], -1) * 0.5 + 0.5)


# ============================================================================================== 惑星
class Sphere:
    def __init__(self, w):
        self.w, self.h = w, w // 2
        u = (np.arange(self.w, dtype=F32) + 0.5) / self.w
        v = (np.arange(self.h, dtype=F32) + 0.5) / self.h
        lon = u * 2 * np.pi
        lat = (0.5 - v) * np.pi
        LON, LAT = np.meshgrid(lon, lat)
        self.lat = LAT
        self.lon = LON
        self.coslat = np.cos(lat)
        cl = np.cos(LAT)
        self.P = (-np.cos(LON) * cl, np.sin(LAT), np.sin(LON) * cl)      # three.js の球と同じ向き

    def warp(self, noise, P, freq, amount, octaves=4):
        x, y, z = P
        a = fbm(noise, (x, y, z), freq, octaves)
        b = fbm(noise, (x + 5.2, y + 1.3, z - 2.8), freq, octaves)
        c = fbm(noise, (x - 3.1, y + 7.7, z + 4.4), freq, octaves)
        return (x + amount * a, y + amount * b, z + amount * c)


def craters(S, rng, count, rmin, rmax, depth=1.0, fresh=0.3, power=2.4):
    """クレーター: 高さとお椀の明るさ（新しいものは明るい噴出物）を足していく"""
    h = np.zeros((S.h, S.w), F32)
    bright = np.zeros((S.h, S.w), F32)
    W, H = S.w, S.h
    for _ in range(count):
        r = rmin + (rmax - rmin) * rng.random() ** power          # 小さいものほど多い（角度, ラジアン）
        zc = rng.uniform(-1, 1)
        latc = math.asin(zc)
        lonc = rng.uniform(0, 2 * math.pi)
        c = np.array([-math.cos(lonc) * math.cos(latc), math.sin(latc), math.sin(lonc) * math.cos(latc)], F32)
        reach = r * (2.6 if rng.random() < fresh else 1.6)
        v0 = int(max(0, (0.5 - (latc + reach) / math.pi) * H) - 1)
        v1 = int(min(H, (0.5 - (latc - reach) / math.pi) * H) + 2)
        cl = max(math.cos(latc) - reach, 0.05) if abs(latc) + reach < math.pi / 2 else 0
        if cl <= 0.06:
            cols = np.arange(W)
        else:
            du = reach / cl / (2 * math.pi) * W + 2
            uc = lonc / (2 * math.pi) * W
            cols = np.arange(int(uc - du), int(uc + du) + 1) % W
        sub = (slice(v0, v1), cols)
        px, py, pz = (S.P[0][v0:v1][:, cols], S.P[1][v0:v1][:, cols], S.P[2][v0:v1][:, cols])
        d = np.arccos(np.clip(px * c[0] + py * c[1] + pz * c[2], -1, 1)) / r      # 中心からの距離（半径 = 1）
        bowl = np.where(d < 1, (d * d - 1) * 0.9, 0)                             # くぼみ
        rim = np.exp(-((d - 1.0) / 0.22) ** 2) * 0.35                             # ふち
        eject = np.where(d > 1, np.exp(-(d - 1) * 2.2) * 0.12, 0)
        peak = np.where(r > rmax * 0.45, np.exp(-(d / 0.18) ** 2) * 0.35, 0)      # 大きいものは中央丘
        prof = (bowl + rim + eject + peak) * r * depth * (0.01 / (r + 0.01)) ** 0.6   # 大きいものほど浅い
        h[v0:v1][:, cols] += prof
        if rng.random() < fresh:
            ray = np.where(d > 0.9, np.exp(-(d - 0.9) * 1.3), 1.0) * (d < 2.6)
            bright[v0:v1][:, cols] = np.maximum(bright[v0:v1][:, cols], ray * (0.5 + 0.5 * rng.random()))
    return h, bright


def shade_relief(h, S, strength):
    return normal_map(h * S.w / (2 * np.pi), strength, wrap=(False, True), lat_scale=S.coslat)


def planet_terra(S, seed):
    n = Perlin(seed)
    P = S.warp(n, S.P, 0.9, 0.45)
    e = fbm(n, P, 1.3, 8) + 0.25 * fbm(n, P, 3.0, 6, ridged=True)
    sea = float(np.quantile(e, 0.66))                        # 海が 2/3
    land = e > sea
    lat = np.abs(S.lat) / (np.pi / 2)
    inland = blur(land.astype(F32), S.w // 60, wrap=(False, True))
    moist = fbm(n, (S.P[0] + 3, S.P[1], S.P[2] - 2), 2.2, 6)
    belt = np.exp(-((lat - 0.27) / 0.12) ** 2)               # 亜熱帯の砂漠帯
    desert = smoothstep(0.6, 0.95, belt * inland + moist * 0.4)
    elev = np.clip((e - sea) / (e.max() - sea), 0, 1)
    veg = ramp(elev * 1.6 + moist * 0.2, [(0, "#1f3315"), (0.3, "#2c4219"), (0.55, "#4a5230"), (0.8, "#5e5444"), (1, "#7a7066")])
    sand = ramp(elev * 1.5 + moist * 0.1, [(0, "#c2a274"), (0.5, "#a9845a"), (1, "#7d6a58")])
    landc = mix(veg, sand, desert)
    landc = mix(landc, col("#5e5a4c")[None, None], smoothstep(0.6, 0.78, lat) * 0.8)
    depth = np.clip((sea - e) / (sea - e.min()), 0, 1)
    ocean = ramp(depth, [(0, "#2b7a8c"), (0.04, "#1a5a80"), (0.2, "#0f3a68"), (1, "#071c40")])
    c = np.where(land[..., None], landc, ocean)
    ice = smoothstep(0.86, 0.93, lat + 0.06 * fbm(n, S.P, 5, 4)) + (land & (elev > 0.7) & (lat > 0.25)) * 0.7
    ice = np.clip(ice, 0, 1)
    c = mix(c, col("#eef3f6")[None, None], ice)
    rough = np.where(land, 0.92, 0.32).astype(F32)
    rough = np.maximum(rough, ice * 0.75)
    hgt = np.where(land, elev * 0.004, 0).astype(F32) + fbm(n, P, 12, 4) * 0.0008 * land
    # 雲: 東西に流れる帯と渦
    q = Perlin(seed + 7)
    Pc = S.warp(q, (S.P[0], S.P[1] * 2.2, S.P[2]), 1.6, 0.7, 5)
    cl = fbm(Perlin(seed + 8), Pc, 2.6, 8) + 0.12 * np.cos(S.lat * 7) - 0.06
    clouds = smoothstep(0.0, 0.32, cl) * (0.8 + 0.2 * fbm(n, S.P, 24, 3))
    return dict(albedo=c, rough=rough, normal=shade_relief(hgt, S, 1.5), clouds=clouds, atmo="#6fa8ff")


def planet_luna(S, seed, mercury=False):
    n = Perlin(seed)
    rng = np.random.default_rng(seed)
    base = fbm(n, S.P, 2.0, 7)
    # 海（暗い平原）: 大きなものが少し。片側に寄る
    mq = Perlin(seed + 5)
    mfield = fbm(mq, S.warp(mq, S.P, 0.7, 0.35, 3), 0.55, 4) + 0.22 * S.P[2] + 0.06 * fbm(mq, S.P, 6.0, 3)
    maria = smoothstep(0.16, 0.24, mfield) * (0 if mercury else 1)
    h, bright = craters(S, rng, 1800 if not mercury else 2600, 0.004, 0.16, depth=0.5, fresh=0.10 if not mercury else 0.18)
    h2, b2 = craters(S, rng, 9000, 0.0015, 0.012, depth=0.5, fresh=0.05)
    h = h * (1 - 0.7 * maria) 
    h += h2 + fbm(n, S.P, 30, 4) * 0.003
    bright = np.maximum(bright, b2)
    if mercury:
        tone = ramp(0.5 + base * 0.6, [(0, "#4f463d"), (0.5, "#7d7166"), (1, "#a1958a")])
    else:
        tone = ramp(0.5 + base * 0.6, [(0, "#6b6a66"), (0.5, "#8f8d88"), (1, "#b2afa8")])
        tone = mix(tone, ramp(0.5 + base, [(0, "#3a3a3c"), (1, "#57575a")]), maria * 0.85)
    tone = tone * (1 + bright[..., None] * 0.45)
    tone = tone * (1 - np.clip(-h * 16, 0, 0.12)[..., None]) * (1 + np.clip(h * 40, 0, 0.08)[..., None])
    return dict(albedo=tone, rough=np.full_like(base, 0.97), normal=shade_relief(h, S, 0.7))


def planet_mars(S, seed):
    n = Perlin(seed)
    rng = np.random.default_rng(seed)
    P = S.warp(n, S.P, 1.0, 0.3)
    dark = smoothstep(0.08, 0.32, fbm(n, P, 1.1, 7)) * 0.85
    h, bright = craters(S, rng, 500, 0.004, 0.08, depth=0.35, fresh=0.04)
    h = blur(h, max(1, S.w // 1024), wrap=(False, True))            # 風で丸くなったクレーター
    # 大峡谷: 赤道ぞいの長い割れ目
    q = Perlin(seed + 9)
    along = np.exp(-((S.lat - 0.12 - 0.05 * fbm(q, S.P, 2.0, 3)) / 0.025) ** 2)
    span = smoothstep(0.0, 0.25, np.cos(S.lon - 1.2) - 0.55)
    canyon = along * span * (0.6 + 0.4 * fbm(q, S.P, 9.0, 3))
    h += fbm(n, P, 6, 6) * 0.003 - canyon * 0.004
    base = ramp(0.5 + fbm(n, S.P, 4, 6) * 0.8, [(0, "#8a4a2a"), (0.5, "#b0643a"), (1, "#c98a5c")])
    c = mix(base, ramp(0.5 + fbm(n, S.P, 8, 4), [(0, "#3d2a20"), (1, "#5e3a28")]), dark)
    cap = smoothstep(0.9, 0.95, np.abs(S.lat) / (np.pi / 2) + 0.03 * fbm(n, S.P, 8, 4))
    c = mix(c, col("#f0ece6")[None, None], cap)
    c = mix(c, col("#5a3020")[None, None], np.clip(canyon, 0, 1) * 0.6)
    c = c * (1 + bright[..., None] * 0.15)
    return dict(albedo=c, rough=np.full_like(dark, 0.95), normal=shade_relief(h, S, 0.8), atmo="#e8a878")


def gas_bands(S, n, seed, stops, nb=18, turb=0.06, storms=3, storm_col=None):
    rng = np.random.default_rng(seed)
    lat = S.lat / (np.pi / 2)
    # 帯の位置を渦で乱す（東西方向に流れる）
    Pw = (S.P[0] * 1.0, S.P[1] * 3.0, S.P[2] * 1.0)
    swirl = fbm(n, Pw, 2.0, 7)
    swirl2 = fbm(n, S.warp(n, Pw, 3.0, 0.3), 6.0, 6)
    lat2 = lat + turb * swirl + turb * 0.6 * swirl2 + turb * 0.25 * fbm(n, (S.P[0] * 2, S.P[1] * 9, S.P[2] * 2), 3.0, 5)
    freqs = rng.uniform(0.6, 1.4, 4)
    band = 0.5 + 0.25 * np.sin(lat2 * nb * freqs[0]) + 0.15 * np.sin(lat2 * nb * 2.3 * freqs[1] + 1.3) \
        + 0.08 * np.sin(lat2 * nb * 5.1 * freqs[2] + 0.3)
    c = ramp(band, stops)
    # 嵐（楕円の渦）
    for k in range(storms):
        la = rng.uniform(-0.45, 0.45)
        lo = rng.uniform(0, 2 * np.pi)
        a = rng.uniform(0.08, 0.2) * (1.0 if k == 0 else 0.5)
        b = a * 0.55
        dl = np.angle(np.exp(1j * (S.lon - lo))) * np.cos(la)
        dd = np.sqrt((dl / a) ** 2 + ((S.lat - la) / b) ** 2)
        m = smoothstep(1.1, 0.6, dd + 0.15 * swirl2)
        ring = np.exp(-((dd - 0.9) / 0.15) ** 2)
        sc = col(storm_col)[None, None] if storm_col and k == 0 else col("#f2ead8")[None, None]
        c = mix(c, sc, m * (0.8 if k == 0 else 0.6))
        c = c * (1 - ring[..., None] * 0.15)
    return c


def planet_jove(S, seed):
    n = Perlin(seed)
    c = gas_bands(S, n, seed, [(0, "#8c5a3a"), (0.3, "#c49a72"), (0.5, "#e6d2b4"), (0.7, "#d1b08a"), (1, "#f4ead8")],
                  nb=20, turb=0.05, storms=4, storm_col="#b8573a")
    return dict(albedo=c, rough=np.full(c.shape[:2], 0.9, F32), atmo="#f2d8b0")


def planet_saturn(S, seed):
    n = Perlin(seed)
    c = gas_bands(S, n, seed, [(0, "#a8895e"), (0.4, "#d6bf92"), (0.7, "#e7d7b2"), (1, "#f0e4c6")],
                  nb=14, turb=0.02, storms=1)
    return dict(albedo=c, rough=np.full(c.shape[:2], 0.9, F32), atmo="#f0dcb0",
                ring=dict(inner=1.24, outer=2.3, stops=[(0, "#6e6250"), (0.5, "#cbb894"), (1, "#a8977a")], gaps=[0.56, 0.82]))


def planet_neptune(S, seed, uranus=False):
    n = Perlin(seed)
    if uranus:
        c = gas_bands(S, n, seed, [(0, "#8fc7cf"), (0.5, "#a8d8dc"), (1, "#c2e6e6")], nb=8, turb=0.01, storms=0)
        return dict(albedo=c, rough=np.full(c.shape[:2], 0.9, F32), atmo="#bff0f0",
                    ring=dict(inner=1.6, outer=2.0, stops=[(0, "#3a3a3a"), (1, "#5a5a5a")], gaps=[], thin=True))
    c = gas_bands(S, n, seed, [(0, "#1d3a8a"), (0.5, "#2f5cc0"), (1, "#4a7ad8")], nb=10, turb=0.03, storms=2,
                  storm_col="#142a62")
    streak = smoothstep(0.35, 0.7, fbm(n, (S.P[0] * 1.2, S.P[1] * 8, S.P[2] * 1.2), 2.0, 6)) * 0.8
    c = mix(c, col("#e8f0ff")[None, None], streak)
    return dict(albedo=c, rough=np.full(c.shape[:2], 0.9, F32), atmo="#7aa6ff")


def planet_venus(S, seed):
    n = Perlin(seed)
    P = S.warp(n, (S.P[0], S.P[1] * 1.6, S.P[2]), 1.4, 0.6, 5)
    v = fbm(n, P, 2.4, 8)
    c = ramp(0.5 + v * 0.9 + 0.1 * np.sin(S.lat * 5), [(0, "#a8834a"), (0.5, "#d8bc82"), (1, "#f2e2b8")])
    return dict(albedo=c, rough=np.full(v.shape, 0.95, F32), atmo="#ffe2a8")


def planet_europa(S, seed):
    n = Perlin(seed)
    rng = np.random.default_rng(seed)
    base = ramp(0.5 + fbm(n, S.P, 2.5, 6) * 0.7, [(0, "#b8a890"), (0.5, "#d9cfc0"), (1, "#efe9e0")])
    lines = np.zeros(S.lat.shape, F32)
    for k in range(5):
        q = Perlin(seed + 30 + k)
        r = fbm(q, S.warp(q, S.P, 1.2, 0.2, 3), 2.5 + k * 1.3, 3)
        lines = np.maximum(lines, np.exp(-(r / (0.010 + 0.004 * k)) ** 2) * (0.9 - 0.12 * k))
    chaos = smoothstep(0.25, 0.4, fbm(n, S.P, 3.0, 5))
    c = mix(base, col("#8a5a3a")[None, None], lines * 0.75)
    c = mix(c, ramp(0.5 + fbm(n, S.P, 12, 4), [(0, "#9a7a5a"), (1, "#c4a88a")]), chaos * 0.6)
    h, _ = craters(S, rng, 120, 0.004, 0.03, depth=0.4, fresh=0.0)
    h += lines * 0.0015 + fbm(n, S.P, 20, 4) * 0.001
    return dict(albedo=c, rough=np.full(base.shape[:2], 0.8, F32), normal=shade_relief(h, S, 1.0))


def planet_io(S, seed):
    n = Perlin(seed)
    rng = np.random.default_rng(seed)
    c = ramp(0.5 + fbm(n, S.warp(n, S.P, 1.5, 0.3), 2.0, 7) * 0.9,
             [(0, "#b88a2a"), (0.35, "#d9b84a"), (0.6, "#e8d98a"), (0.8, "#f2ecc8"), (1, "#c86a2a")])
    wob = fbm(Perlin(seed + 4), S.P, 18.0, 4)                  # 形を不規則にするゆらぎ
    wob2 = fbm(Perlin(seed + 5), S.P, 5.0, 4)
    for k in range(34):
        la = math.asin(rng.uniform(-0.9, 0.9))
        lo = rng.uniform(0, 2 * np.pi)
        r = rng.uniform(0.008, 0.035)
        cc = np.array([-math.cos(lo) * math.cos(la), math.sin(la), math.sin(lo) * math.cos(la)], F32)
        d = np.arccos(np.clip(S.P[0] * cc[0] + S.P[1] * cc[1] + S.P[2] * cc[2], -1, 1)) / r
        dd = d * (1 + 0.9 * wob + 0.5 * wob2)
        if rng.random() < 0.6:                                    # 噴出物が積もった跡（赤・白・灰）
            dep = rng.choice(["#b0482a", "#c9603a", "#e8e4d0", "#8a7a5a"])
            c = mix(c, col(dep)[None, None], smoothstep(3.2, 0.8, dd) * rng.uniform(0.25, 0.55))
        c = mix(c, col("#2a1c12")[None, None], smoothstep(0.75, 0.35, dd) * 0.85)   # 火口（黒い溶岩）
        if rng.random() < 0.35:                                   # 流れ出た溶岩
            ang = rng.uniform(0, 6.28)
            t = np.cos(ang) * (S.P[0] - cc[0]) + np.sin(ang) * (S.P[2] - cc[2])
            flow = smoothstep(2.4, 0.6, dd * 0.7) * smoothstep(0.0, r * 2, t) * smoothstep(0.55, 0.2, np.abs(wob2) * 2)
            c = mix(c, col("#3a2414")[None, None], flow * 0.7)
    return dict(albedo=c, rough=np.full(c.shape[:2], 0.85, F32))


def planet_lava(S, seed):
    n = Perlin(seed)
    P = S.warp(n, S.P, 1.5, 0.3)
    cell = fbm(n, P, 3.0, 4)
    crack = np.exp(-(fbm(Perlin(seed + 3), P, 4.0, 4) / 0.035) ** 2) + np.exp(-(fbm(Perlin(seed + 4), P, 9.0, 3) / 0.02) ** 2) * 0.6
    crack = np.clip(crack, 0, 1)
    glow = crack * (0.6 + 0.4 * smoothstep(-0.2, 0.3, fbm(n, S.P, 1.2, 3)))
    c = ramp(0.5 + cell * 0.8, [(0, "#100c0a"), (0.5, "#2a201b"), (1, "#3d2f28")])
    c = mix(c, col("#5a2a12")[None, None], glow * 0.8)
    e = ramp(glow, [(0, "#000000"), (0.3, "#8a1a00"), (0.7, "#ff6a10"), (1, "#ffd27a")])
    h = -crack * 0.004 + cell * 0.004
    return dict(albedo=c, rough=np.full(cell.shape, 0.9, F32), normal=shade_relief(h, S, 2.0), emissive=e)


def planet_sun(S, seed):
    n = Perlin(seed)
    gran = fbm(n, S.P, 70.0, 2)
    gran = 1 - np.abs(gran) * 2.2                               # 細かい粒（対流の泡）
    big = fbm(n, S.warp(n, S.P, 2.0, 0.3), 3.0, 5)
    sp = fbm(Perlin(seed + 2), S.P, 5.0, 3)
    belt = (np.abs(S.lat) < 0.6).astype(F32)
    umbra = smoothstep(0.47, 0.51, sp) * belt                    # 黒点の中心
    pen = smoothstep(0.41, 0.46, sp + 0.025 * fbm(Perlin(seed + 6), S.P, 90.0, 2)) * belt   # まわりの半暗部
    t = 0.62 + 0.18 * gran + 0.2 * big
    e = ramp(t, [(0, "#b8460a"), (0.4, "#ff8a1c"), (0.7, "#ffc050"), (1, "#fff4c8")])
    e = e * (1 - pen * 0.45)[..., None] * (1 - umbra * 0.82)[..., None]
    return dict(albedo=e * 0.5, rough=np.full(t.shape, 1.0, F32), emissive=e, unlit=True)


def ring_strip(spec, seed, w=2048):
    rng = np.random.default_rng(seed)
    t = (np.arange(w, dtype=F32) + 0.5) / w
    dens = np.zeros(w, F32)
    for f in (40, 90, 210, 480):
        ph = rng.uniform(0, 6.28, 3)
        dens += np.sin(t * f + ph[0]) * 0.5 / (f / 40) ** 0.6
    dens += rng.normal(0, 1, w).astype(F32) * 0.15
    dens = np.convolve(dens, np.ones(5) / 5, mode="same")
    a = np.clip(0.55 + dens * 0.5, 0, 1) * smoothstep(0, 0.04, t) * smoothstep(1, 0.9, t)
    for g in spec.get("gaps", []):
        a *= 1 - 0.92 * np.exp(-((t - g) / 0.012) ** 2)
    if spec.get("thin"):
        a = np.zeros(w, F32)
        for p in (0.15, 0.4, 0.62, 0.9):
            a += np.exp(-((t - p) / 0.006) ** 2) * 0.8
    c = ramp(np.clip(t + dens * 0.1, 0, 1), spec["stops"])
    rgba = np.concatenate([to_srgb8(c), to8(a)[:, None]], -1)
    return np.repeat(rgba[None], 8, axis=0)


PLANETS = [
    ("terra", planet_terra, 11), ("luna", planet_luna, 12), ("mars", planet_mars, 13), ("jove", planet_jove, 14),
    ("saturn", planet_saturn, 15), ("neptune", planet_neptune, 16), ("venus", planet_venus, 17),
    ("europa", planet_europa, 18), ("io", planet_io, 19), ("lava", planet_lava, 20), ("sun", planet_sun, 21),
    ("mercury", lambda S, s: planet_luna(S, s, mercury=True), 22), ("uranus", lambda S, s: planet_neptune(S, s, uranus=True), 23),
]


def make_planets(out, width, only=None):
    S = Sphere(width)
    Sn = Sphere(width // 2)
    meta = []
    for name, fn, seed in PLANETS:
        if only and name not in only:
            continue
        t0 = time.time()
        d = fn(S, seed)
        entry = {"name": name}
        save_jpg(to_srgb8(d["albedo"]), os.path.join(out, f"planet_{name}.jpg"), 86)
        entry["map"] = f"planet_{name}.jpg"
        if "normal" in d:
            nm = Image.fromarray(d["normal"]).resize((Sn.w, Sn.h), Image.LANCZOS)
            nm.save(os.path.join(out, f"planet_{name}_n.jpg"), quality=90)
            entry["normal"] = f"planet_{name}_n.jpg"
        if "rough" in d and float(d["rough"].max() - d["rough"].min()) > 0.05:
            Image.fromarray(to8(d["rough"])).resize((Sn.w, Sn.h), Image.LANCZOS).save(
                os.path.join(out, f"planet_{name}_r.jpg"), quality=88)
            entry["roughnessMap"] = f"planet_{name}_r.jpg"
        entry["roughness"] = round(float(np.median(d["rough"])), 2) if "rough" in d else 0.9
        if "emissive" in d:
            save_jpg(to_srgb8(d["emissive"]), os.path.join(out, f"planet_{name}_e.jpg"), 86)
            entry["emissive"] = f"planet_{name}_e.jpg"
        if "clouds" in d:
            Image.fromarray(to8(d["clouds"])).save(os.path.join(out, f"clouds_{name}.jpg"), quality=86)
            entry["clouds"] = f"clouds_{name}.jpg"
        if "ring" in d:
            Image.fromarray(ring_strip(d["ring"], seed)).save(os.path.join(out, f"ring_{name}.png"), optimize=True)
            entry["ring"] = {"map": f"ring_{name}.png", "inner": d["ring"]["inner"], "outer": d["ring"]["outer"]}
        if d.get("atmo"):
            entry["atmosphere"] = d["atmo"]
        if d.get("unlit"):
            entry["unlit"] = True
        meta.append(entry)
        print(f"惑星 {name}: {time.time() - t0:.1f} 秒", flush=True)
    return meta


def preview_planets(out, meta, path, size=256):
    """確認用: 斜めから光を当てた球の一覧"""
    yy, xx = np.mgrid[0:size, 0:size].astype(F32)
    x = (xx + 0.5) / size * 2 - 1
    y = 1 - (yy + 0.5) / size * 2
    r2 = x * x + y * y
    inside = r2 < 1
    z = np.sqrt(np.clip(1 - r2, 0, 1))
    # 視線は +Z から。球の点 (x, y, z) → 経度・緯度（three.js の球と同じ）
    lat = np.arcsin(np.clip(y, -1, 1))
    lon = np.arctan2(z, -x) % (2 * np.pi)
    L = np.array([-0.55, 0.45, 0.7], F32)
    L /= np.linalg.norm(L)
    cols = 5
    rows = (len(meta) + cols - 1) // cols
    sheet = np.zeros((rows * size, cols * size, 3), np.uint8)
    for i, e in enumerate(meta):
        alb = np.asarray(Image.open(os.path.join(out, e["map"])).convert("RGB"), F32) / 255
        H, W = alb.shape[:2]
        u = (lon / (2 * np.pi) * W).astype(int) % W
        v = np.clip(((0.5 - lat / np.pi) * H).astype(int), 0, H - 1)
        c = alb[v, u] ** 2.2
        ndl = np.clip(x * L[0] + y * L[1] + z * L[2], 0, 1)[..., None]
        light = ndl * 1.1 + 0.02
        if e.get("clouds"):
            cl = np.asarray(Image.open(os.path.join(out, e["clouds"])).convert("L"), F32) / 255
            ch, cw = cl.shape
            a = cl[np.clip(((0.5 - lat / np.pi) * ch).astype(int), 0, ch - 1), (lon / (2 * np.pi) * cw).astype(int) % cw][..., None]
            c = c * (1 - a) + a * 0.95
        img = c * light
        if e.get("emissive"):
            em = np.asarray(Image.open(os.path.join(out, e["emissive"])).convert("RGB"), F32) / 255
            img = img + em[v, u] ** 2.2 * (1.0 if e.get("unlit") else 0.8)
        if e.get("atmosphere"):
            rim = (1 - z) ** 3 * np.clip(ndl[..., 0] + 0.25, 0, 1)
            img = img + col(e["atmosphere"]) * rim[..., None] * 0.6
        img = np.where(inside[..., None], img, 0)
        sheet[(i // cols) * size:(i // cols + 1) * size, (i % cols) * size:(i % cols + 1) * size] = to_srgb8(img)
    Image.fromarray(sheet).save(path)


# ============================================================================================== 仮面
# 座標: x = -1/3〜1/3（左右）, y = -0.5〜0.5（上が +）。単位は仮面の高さ = 1。
# 形はすべてオリジナル（いろいろな木彫りの仮面に共通する作り — 白土を塗った顔、筒状の目、角、
# 板状の飾り、くちばし、ひげ — を組み合わせたもの。実在の特定の仮面を写したものではない）。

MW, MH = 1024, 1536


class Grid:
    def __init__(self, w=MW, h=MH):
        self.w, self.h = w, h
        xs = (np.arange(w, dtype=F32) + 0.5) / w * (2 / 3) - 1 / 3
        ys = 0.5 - (np.arange(h, dtype=F32) + 0.5) / h
        self.X, self.Y = np.meshgrid(xs, ys)
        self.px = 1 / h                        # 1 ピクセルの大きさ


def sd_ellipse(X, Y, cx, cy, rx, ry):
    return (np.sqrt(((X - cx) / rx) ** 2 + ((Y - cy) / ry) ** 2) - 1) * min(rx, ry)


def sd_box(X, Y, cx, cy, hx, hy, r=0.0):
    qx = np.abs(X - cx) - hx + r
    qy = np.abs(Y - cy) - hy + r
    return np.sqrt(np.maximum(qx, 0) ** 2 + np.maximum(qy, 0) ** 2) + np.minimum(np.maximum(qx, qy), 0) - r


def sd_path(X, Y, pts, r0, r1=None):
    """折れ線に沿った太さの変わる棒。戻り値 (距離, 線上の位置 0..1)"""
    r1 = r0 if r1 is None else r1
    pts = np.asarray(pts, F32)
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)]) / max(seg.sum(), 1e-6)
    best = np.full(X.shape, 1e9, F32)
    tpar = np.zeros(X.shape, F32)
    for i in range(len(pts) - 1):
        ax, ay = pts[i]
        bx, by = pts[i + 1]
        dx, dy = bx - ax, by - ay
        L2 = dx * dx + dy * dy + 1e-12
        t = np.clip(((X - ax) * dx + (Y - ay) * dy) / L2, 0, 1)
        d = np.hypot(X - ax - t * dx, Y - ay - t * dy)
        tt = cum[i] + (cum[i + 1] - cum[i]) * t
        r = r0 + (r1 - r0) * tt
        dd = d - r
        m = dd < best
        best = np.where(m, dd, best)
        tpar = np.where(m, tt, tpar)
    return best, tpar


def bezier(p0, p1, p2, n=24):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2 = (np.asarray(p, F32) for p in (p0, p1, p2))
    return (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def dome(sd, height, width):
    """内側へ width で height まで丸く盛り上がる"""
    t = np.clip(-sd / width, 0, 1)
    return height * np.sqrt(1 - (1 - t) ** 2)


def tube(sd, r):
    """丸い棒の断面（角・つの）: sd = 中心線からの距離 - 半径 r"""
    dc = sd + r
    return np.sqrt(np.clip(r * r - dc * dc, 0, None))


def groove(sd, depth, width):
    """線（sd = 0）に沿った V 字の溝"""
    return -depth * np.clip(1 - (sd / width) ** 2, 0, 1)


def inside(sd, soft=0.002):
    return smoothstep(soft, -soft, sd)


def voronoi(X, Y, cell, seed):
    """F1（いちばん近い点までの距離）とセルの乱数"""
    gx, gy = X / cell, Y / cell
    ix, iy = np.floor(gx).astype(np.int64), np.floor(gy).astype(np.int64)
    best = np.full(X.shape, 9.0, F32)
    rid = np.zeros(X.shape, F32)
    for ox in (-1, 0, 1):
        for oy in (-1, 0, 1):
            cx, cy = ix + ox, iy + oy
            hsh = (cx * 73856093) ^ (cy * 19349663) ^ (seed * 83492791)
            hsh = (hsh * 2654435761) & 0xFFFFFFFF
            jx = (hsh & 0xFFFF) / 65535.0
            jy = ((hsh >> 16) & 0xFFFF) / 65535.0
            d = np.hypot(gx - (cx + jx), gy - (cy + jy))
            m = d < best
            best = np.where(m, d, best)
            rid = np.where(m, jx * 0.7 + jy * 0.3, rid)
    return best, rid


def noise2(n, X, Y, fx, fy, octaves=4, z=0.0):
    return fbm(n, (X * fx, Y * fy, np.full_like(X, z)), 1.0, octaves)


# ---------------------------------------------------------------------------------------------- 図案
def mask_kaolin(G, n):
    X, Y = G.X, G.Y
    Xs = X * (1 + 0.45 * np.clip(-(Y + 0.05) / 0.42, 0, 1))          # あごへ細く
    out = sd_ellipse(Xs, Y, 0, -0.03, 0.2, 0.455)
    h = dome(out, 0.035, 0.12)
    dish = smin(smin(sd_ellipse(X, Y, -0.068, 0.1, 0.085, 0.07), sd_ellipse(X, Y, 0.068, 0.1, 0.085, 0.07), 0.04),
                sd_ellipse(Xs, Y, 0, -0.06, 0.13, 0.24), 0.05)
    h -= dome(dish, 0.028, 0.05)
    h += 0.016 * np.exp(-(dish / 0.009) ** 2) * smoothstep(-0.02, 0.06, Y)          # 眉の稜線
    # おでこの縦の刻み（玉が連なる）
    beads = min(sd_ellipse(X, Y, 0, 0.21 + k * 0.034, 0.011, 0.014).min(initial=1) for k in range(1)) if False else None
    bead_sd = np.min(np.stack([sd_ellipse(X, Y, 0, 0.2 + k * 0.033, 0.012, 0.015) for k in range(7)]), 0)
    h += dome(bead_sd, 0.008, 0.008)
    # 鼻
    w = 0.01 + 0.03 * np.clip((0.13 - Y) / 0.24, 0, 1)
    nose = np.clip(1 - np.abs(X) / w, 0, 1) ** 0.8 * smoothstep(0.15, 0.1, Y) * smoothstep(-0.13, -0.095, Y)
    h += nose * (0.02 + 0.03 * np.clip((0.13 - Y) / 0.24, 0, 1))
    for sx in (-1, 1):
        h += dome(sd_ellipse(X, Y, sx * 0.026, -0.112, 0.016, 0.012), 0.012, 0.01)
    # 目: コーヒー豆の形のまぶた + 細い穴
    holes = np.full(X.shape, 1.0, F32)
    for sx in (-1, 1):
        lid = sd_ellipse(X, Y, sx * 0.068, 0.035, 0.05, 0.02)
        h += dome(lid, 0.016, 0.014)
        h += groove(sd_ellipse(X, Y, sx * 0.068, 0.035, 0.044, 0.0035), 0.01, 0.006)
        holes = np.minimum(holes, sd_ellipse(X, Y, sx * 0.068, 0.035, 0.036, 0.0045))
    # 口: 前へ突き出た唇
    mouth = sd_box(X, Y, 0, -0.245, 0.046, 0.028, 0.022)
    h += dome(mouth, 0.04, 0.02)
    h += groove(np.abs(Y + 0.245) - 0.0, 0.012, 0.004) * inside(mouth + 0.01)
    # ほおの刻み（3 本ずつ）
    for sx in (-1, 1):
        for k in range(3):
            sd, _ = sd_path(X, Y, [(sx * 0.085, -0.05 - k * 0.03), (sx * 0.135, -0.035 - k * 0.03)], 0.0)
            h += groove(sd, 0.006, 0.004)
    paint = [(inside(dish + 0.004) * (1 - inside(sd_ellipse(X, Y, 0, -0.245, 0.06, 0.04))), "#e9e2d2"),
             (inside(np.abs(dish) - 0.006) * smoothstep(0.0, 0.05, Y), "#16120f"),
             (inside(mouth + 0.004), "#8a2a18")]
    return dict(out=out, holes=holes, h=h, paint=paint, wood=("#24160e", "#3d281a", "#5c3e28"))


def mask_horns(G, n):
    X, Y = G.X, G.Y
    face = sd_ellipse(X, Y, 0, -0.14, 0.215, 0.235)
    horn_sd = np.full(X.shape, 1.0, F32)
    horn_t = np.zeros(X.shape, F32)
    for sx in (-1, 1):
        pts = bezier((sx * 0.09, 0.0), (sx * 0.16, 0.25), (sx * 0.28, 0.47))
        d, t = sd_path(X, Y, pts, 0.055, 0.008)
        m = d < horn_sd
        horn_sd = np.where(m, d, horn_sd)
        horn_t = np.where(m, t, horn_t)
    out = smin(face, horn_sd, 0.035)
    h = dome(face, 0.045, 0.12)
    h = np.maximum(h, tube(horn_sd, 0.055 + (0.008 - 0.055) * horn_t) * 0.9)
    rings = np.cos(horn_t * 2 * np.pi * 9) * 0.5 + 0.5
    h -= 0.006 * rings ** 6 * inside(horn_sd) * (horn_t > 0.12)
    holes = np.full(X.shape, 1.0, F32)
    for sx in (-1, 1):
        e = sd_ellipse(X, Y, sx * 0.088, -0.07, 0.046, 0.046)
        h += np.where(e < 0, 0.065 * smoothstep(0, 0.008, -e) - 0.0, 0) * 1.0       # 筒状に飛び出た目
        h += groove(sd_ellipse(X, Y, sx * 0.088, -0.07, 0.03, 0.03), 0.01, 0.004) * inside(e)
        holes = np.minimum(holes, sd_ellipse(X, Y, sx * 0.088, -0.07, 0.015, 0.015))
    nose = sd_path(X, Y, [(0, -0.07), (0, -0.17)], 0.012, 0.034)[0]
    h += dome(nose, 0.04, 0.03)
    mouth = sd_box(X, Y, 0, -0.27, 0.075, 0.03, 0.01)
    teeth = np.full(X.shape, 1.0, F32)
    for k in range(-3, 4):
        up = k % 2 == 0
        teeth = np.minimum(teeth, sd_box(X, Y, k * 0.02, -0.27 + (0.012 if up else -0.012), 0.006, 0.016, 0.002))
    holes = np.minimum(holes, np.maximum(mouth, -teeth))
    h += dome(sd_box(X, Y, 0, -0.27, 0.095, 0.047, 0.02), 0.02, 0.015)
    dots = np.min(np.stack([sd_ellipse(X, Y, 0.17 * math.cos(a), -0.14 + 0.2 * math.sin(a), 0.008, 0.008)
                            for a in np.linspace(math.pi * 1.15, math.pi * 1.85, 9)]), 0)
    paint = [(inside(face) * (1 - inside(horn_sd - 0.005)), "#8e3b22"),
             (inside(np.minimum(sd_ellipse(X, Y, 0.088, -0.07, 0.046, 0.046), sd_ellipse(X, Y, -0.088, -0.07, 0.046, 0.046))), "#141110"),
             (inside(np.minimum(np.abs(sd_ellipse(X, Y, 0.088, -0.07, 0.03, 0.03)), np.abs(sd_ellipse(X, Y, -0.088, -0.07, 0.03, 0.03))) - 0.004), "#ece4d2"),
             (inside(teeth), "#ece4d2"), (inside(dots), "#ece4d2"), (inside(horn_sd), "#1b1410")]
    return dict(out=out, holes=holes, h=h, paint=paint, wood=("#2a1a10", "#4a2e1c", "#6a462c"))


def mask_plank(G, n):
    X, Y = G.X, G.Y
    face = sd_ellipse(X, Y, 0, -0.29, 0.155, 0.2)
    plank = sd_box(X, Y, 0, 0.17, 0.125, 0.3, 0.025)
    out = smin(face, plank, 0.04)
    h = np.maximum(dome(face, 0.05, 0.1), dome(plank, 0.016, 0.02))
    holes = np.full(X.shape, 1.0, F32)
    for row in range(4):
        cy = 0.39 - row * 0.1
        for sx in (-1, 1):
            tri = np.maximum(np.maximum(-(Y - (cy - 0.03)), (Y - (cy + 0.03)) + (np.abs(X - sx * 0.06) * 1.3)), -1)
            holes = np.minimum(holes, tri)
    for sx in (-1, 1):
        holes = np.minimum(holes, sd_ellipse(X, Y, sx * 0.055, -0.25, 0.034, 0.011))
        h += groove(sd_ellipse(X, Y, sx * 0.055, -0.25, 0.046, 0.02), 0.008, 0.005)
    nose = sd_path(X, Y, [(0, -0.22), (0, -0.34)], 0.008, 0.024)[0]
    h += dome(nose, 0.035, 0.02)
    h += dome(sd_ellipse(X, Y, 0, -0.41, 0.03, 0.018), 0.025, 0.012)
    # 板の模様: 刻んだ格子に塗った三角
    cell = ((np.floor((X + 1) / 0.0625) + np.floor((Y + 1) / 0.05)) % 3).astype(F32)
    onplank = inside(plank) * (1 - inside(face + 0.02))
    h += groove(np.abs(((Y + 1) % 0.05) - 0.025) - 0.025, 0.004, 0.002) * onplank
    paint = [(onplank * (cell == 0), "#efe7d6"), (onplank * (cell == 1), "#121010"), (onplank * (cell == 2), "#9a3a1e"),
             (inside(face) * (1 - onplank), "#ebe3d0")]
    return dict(out=out, holes=holes, h=h, paint=paint, wood=("#2e1d12", "#4f3420", "#73512f"))


def mask_antelope(G, n):
    X, Y = G.X, G.Y
    Xs = X * (1 + 0.6 * np.clip(-(Y + 0.1) / 0.35, 0, 1))
    face = sd_ellipse(Xs, Y, 0, -0.14, 0.125, 0.33)
    horns = np.full(X.shape, 1.0, F32)
    ht = np.zeros(X.shape, F32)
    for sx in (-1, 1):
        d, t = sd_path(X, Y, [(sx * 0.045, 0.1), (sx * 0.085, 0.3), (sx * 0.1, 0.49)], 0.03, 0.006)
        m = d < horns
        horns, ht = np.where(m, d, horns), np.where(m, t, ht)
    ears = np.minimum(sd_ellipse(X, Y, -0.17, 0.04, 0.075, 0.026), sd_ellipse(X, Y, 0.17, 0.04, 0.075, 0.026))
    out = smin(smin(face, horns, 0.02), ears, 0.02)
    h = dome(face, 0.05, 0.1)
    h = np.maximum(h, tube(horns, 0.03 + (0.006 - 0.03) * ht) * 0.9)
    h = np.maximum(h, dome(ears, 0.02, 0.02) - 0.008 * inside(ears + 0.01))
    h -= 0.005 * (np.cos(ht * 2 * np.pi * 12) * 0.5 + 0.5) ** 8 * inside(horns) * (ht > 0.05)
    holes = np.full(X.shape, 1.0, F32)
    for sx in (-1, 1):
        h += dome(sd_ellipse(X, Y, sx * 0.06, 0.0, 0.035, 0.03), 0.02, 0.01)
        holes = np.minimum(holes, sd_ellipse(X, Y, sx * 0.06, 0.0, 0.016, 0.016))
        h += groove(sd_ellipse(X, Y, sx * 0.028, -0.4, 0.012, 0.008), 0.01, 0.005)
    h += dome(sd_path(X, Y, [(0, -0.04), (0, -0.38)], 0.02, 0.045)[0], 0.03, 0.04)
    paint = [(inside(np.minimum(sd_ellipse(X, Y, 0.0, 0.08 - k * 0.0, 0.008, 0.008), 1) + 0) * 0, "#ffffff") for k in range(1)]
    dots = np.min(np.stack([sd_ellipse(X, Y, 0, 0.06 - k * 0.03, 0.006, 0.006) for k in range(5)]), 0)
    paint = [(inside(dots), "#e6ddcb"), (inside(ears + 0.012) * inside(ears), "#7a2a18")]
    return dict(out=out, holes=holes, h=h, paint=paint, wood=("#1a100a", "#2e1c12", "#4a2e1c"), polish=0.3)


def mask_bronze(G, n):
    X, Y = G.X, G.Y
    face = sd_ellipse(X, Y, 0, -0.1, 0.185, 0.29)
    band = sd_box(X, Y, 0, 0.21, 0.215, 0.085, 0.03)
    ears = np.minimum(sd_ellipse(X, Y, -0.19, -0.06, 0.03, 0.06), sd_ellipse(X, Y, 0.19, -0.06, 0.03, 0.06))
    out = smin(smin(face, band, 0.03), ears, 0.015)
    h = dome(face, 0.06, 0.12)
    h = np.maximum(h, dome(band, 0.045, 0.03))
    h = np.maximum(h, dome(ears, 0.025, 0.02))
    beads = np.min(np.stack([sd_ellipse(X, Y, -0.18 + k * 0.03, 0.27, 0.013, 0.013) for k in range(13)] +
                            [sd_ellipse(X, Y, -0.18 + k * 0.03, 0.16, 0.011, 0.011) for k in range(13)]), 0)
    h += dome(beads, 0.012, 0.01)
    h += groove(np.abs(Y - 0.215) - 0.0, 0.006, 0.004) * inside(band)
    for sx in (-1, 1):
        lid = sd_ellipse(X, Y, sx * 0.07, -0.02, 0.052, 0.024)
        h += dome(lid, 0.022, 0.02)
        h += groove(sd_path(X, Y, [(sx * 0.03, -0.024), (sx * 0.07, -0.032), (sx * 0.11, -0.024)], 0.0)[0], 0.008, 0.003)
    h += dome(sd_path(X, Y, [(0, 0.0), (0, -0.13)], 0.012, 0.03)[0], 0.035, 0.03)
    lips = np.minimum(sd_ellipse(X, Y, 0, -0.205, 0.05, 0.018), sd_ellipse(X, Y, 0, -0.238, 0.045, 0.02))
    h += dome(lips, 0.02, 0.012)
    h += groove(np.abs(Y + 0.22), 0.006, 0.003) * inside(lips + 0.01)
    stri = np.abs(((X + 1) % 0.014) - 0.007)
    keep = inside(face + 0.01) * (1 - inside(lips - 0.01)) * (1 - inside(np.minimum(
        sd_ellipse(X, Y, 0.07, -0.02, 0.06, 0.03), sd_ellipse(X, Y, -0.07, -0.02, 0.06, 0.03)) - 0.005)) * (Y < 0.11)
    h += groove(stri, 0.0025, 0.0022) * keep
    holes = np.full(X.shape, 1.0, F32)
    return dict(out=out, holes=holes, h=h, paint=[], metal=True)


def mask_bird(G, n):
    X, Y = G.X, G.Y
    face = sd_ellipse(X, Y, 0, -0.02, 0.2, 0.32)
    crest = np.full(X.shape, 1.0, F32)
    for k in range(7):
        a = (k - 3) / 3
        tip = (a * 0.2, 0.43 + 0.05 * (1 - abs(a)))
        crest = np.minimum(crest, sd_path(X, Y, [(a * 0.12, 0.2), tip], 0.03, 0.004)[0])
    out = smin(face, crest, 0.02)
    h = np.maximum(dome(face, 0.045, 0.11), dome(crest, 0.02, 0.02))
    holes = np.full(X.shape, 1.0, F32)
    for sx in (-1, 1):
        for rr in (0.042, 0.056, 0.07):
            h += groove(np.abs(sd_ellipse(X, Y, sx * 0.08, 0.08, rr, rr)), 0.006, 0.004)
        holes = np.minimum(holes, sd_ellipse(X, Y, sx * 0.08, 0.08, 0.027, 0.027))
    bd, bt = sd_path(X, Y, [(0, 0.06), (0, -0.25), (0, -0.4), (0, -0.44)], 0.048, 0.012)
    br = 0.048 + (0.012 - 0.048) * bt                              # くちばしの太さ（根元 → 先）
    beak_h = (0.025 + 0.07 * bt) * smoothstep(0.0, 0.012, -bd) + tube(bd, br) * 1.4   # 丸く、先ほど前へ突き出る
    h = np.maximum(h, h * (1 - inside(bd, 0.006)) + beak_h)
    beak_m = inside(bd)
    spots = np.min(np.stack([sd_ellipse(X, Y, sx * (0.12 + 0.03 * (k % 2)), -0.05 - k * 0.04, 0.012, 0.012)
                             for sx in (-1, 1) for k in range(5)]), 0)
    paint = [(inside(face) * (1 - beak_m), "#e8e0cc"), (inside(spots), "#121010"),
             (inside(np.minimum(np.abs(sd_ellipse(X, Y, 0.08, 0.08, 0.056, 0.056)), np.abs(sd_ellipse(X, Y, -0.08, 0.08, 0.056, 0.056))) - 0.006), "#9a3a1e"),
             (beak_m, "#b88a3a"), (inside(crest) * (1 - inside(face)), "#121010")]
    return dict(out=out, holes=holes, h=h, paint=paint, wood=("#2a1a10", "#46301e", "#6a4a2e"))


def mask_beard(G, n):
    X, Y = G.X, G.Y
    face = sd_ellipse(X, Y, 0, 0.03, 0.18, 0.3)
    beard = sd_path(X, Y, [(0, -0.12), (0, -0.46)], 0.15, 0.06)[0]
    out = smin(face, beard, 0.04)
    h = np.maximum(dome(face, 0.05, 0.11), dome(beard, 0.03, 0.05))
    hair = inside(0.2 - Y + 0.03 * np.cos(X * 18)) * inside(face)
    hair_y = Y + 0.006 * np.sin(X * 70)
    hatch = np.abs(((hair_y * 0.3 + X + 1) % 0.03) - 0.015)
    hatch = np.minimum(hatch, np.abs(((hair_y * 0.3 - X + 1) % 0.03) - 0.015))
    h += groove(hatch, 0.005, 0.0045) * hair + 0.014 * hair
    bm = inside(beard) * (Y < -0.16)
    wav = np.abs(((X + 0.01 * np.sin(Y * 60) + 1) % 0.018) - 0.009)
    h += groove(wav, 0.005, 0.004) * bm
    for sx in (-1, 1):
        h += dome(sd_ellipse(X, Y, sx * 0.065, 0.07, 0.05, 0.022), 0.016, 0.014)
        h += groove(sd_path(X, Y, [(sx * 0.025, 0.068), (sx * 0.065, 0.06), (sx * 0.105, 0.068)], 0.0)[0], 0.007, 0.003)
    h += dome(sd_path(X, Y, [(0, 0.06), (0, -0.06)], 0.015, 0.035)[0], 0.035, 0.03)
    h += dome(sd_ellipse(X, Y, 0, -0.115, 0.04, 0.016), 0.015, 0.01)
    holes = np.full(X.shape, 1.0, F32)
    resid = inside(groove(hatch, 1, 0.0045) + 0.6) * hair
    return dict(out=out, holes=holes, h=h, paint=[(resid * 0.8, "#d9d0bd")], wood=("#2a120a", "#45200f", "#6a341a"), polish=0.35)


def mask_sun(G, n):
    X, Y = G.X, G.Y
    R = np.hypot(X, Y + 0.0)
    A = np.arctan2(Y, X)
    face = R - 0.185
    k = 14
    a = (A / (2 * np.pi) * k) % 1
    tri = np.abs(a - 0.5) * 2
    long = (np.floor(A / (2 * np.pi) * k + k) % 2) == 0
    ray_len = np.where(long, 0.31, 0.26)
    rays = np.maximum(R - (0.18 + (ray_len - 0.18) * (1 - tri)), 0.15 - R)
    out = smin(face, rays, 0.01)
    h = dome(face, 0.05, 0.1)
    h = np.maximum(h, dome(rays, 0.018, 0.02) * inside(rays))
    h += groove(np.abs(face + 0.004), 0.008, 0.005)
    holes = np.full(X.shape, 1.0, F32)
    for sx in (-1, 1):
        holes = np.minimum(holes, sd_ellipse(X, Y, sx * 0.065, 0.035, 0.026, 0.022))
        h += dome(sd_path(X, Y, bezier((sx * 0.02, 0.07), (sx * 0.065, 0.11), (sx * 0.11, 0.07)), 0.008)[0], 0.014, 0.008)
    h += dome(sd_path(X, Y, [(0, 0.05), (0, -0.04)], 0.012, 0.026)[0], 0.03, 0.025)
    mouth = sd_ellipse(X, Y, 0, -0.095, 0.05, 0.02)
    holes = np.minimum(holes, mouth)
    h += dome(sd_ellipse(X, Y, 0, -0.095, 0.07, 0.035), 0.018, 0.012)
    dots = np.min(np.stack([sd_ellipse(X, Y, 0.24 * math.cos(t), 0.24 * math.sin(t), 0.009, 0.009)
                            for t in np.linspace(0, 2 * np.pi, k, endpoint=False) + np.pi / k]), 0)
    paint = [(inside(face), "#c99a32"), (inside(rays) * (1 - inside(face + 0.004)), "#9a321a"), (inside(dots), "#efe6d0"),
             (inside(sd_ellipse(X, Y, 0, -0.095, 0.07, 0.035)), "#8a2a18")]
    return dict(out=out, holes=holes, h=h, paint=paint, wood=("#2e1c10", "#4c321e", "#70502e"))


MASKS = [("kaolin", mask_kaolin, 31), ("horns", mask_horns, 32), ("plank", mask_plank, 33), ("antelope", mask_antelope, 34),
         ("bronze", mask_bronze, 35), ("bird", mask_bird, 36), ("beard", mask_beard, 37), ("sun", mask_sun, 38)]


# ---------------------------------------------------------------------------------------------- 材質
def wood_albedo(G, n, cols, seed):
    """木目: 不規則な年輪（上下方向）と細かい導管。濃い色を染み込ませたように、コントラストは弱め"""
    X, Y = G.X, G.Y
    q = Perlin(seed + 5)
    gx = X + 0.06 * noise2(q, X, Y, 3, 0.8, 4) + 0.015 * noise2(q, X, Y, 12, 2.5, 3, 2.0)
    ring = (gx * 20 + 1.2 * noise2(q, X, Y, 1.5, 0.4, 3, 4.0)) % 1.0
    late = smoothstep(0.55, 0.85, ring) * smoothstep(1.0, 0.88, ring) * (0.5 + 0.5 * smoothstep(-0.3, 0.3, noise2(q, X, Y, 2, 1, 3, 4.5)))
    pores = smoothstep(0.35, 0.8, noise2(q, X, Y, 500, 12, 2, 5.0) * 0.5 + 0.5)
    # 油や手垢の染み（大きなムラ）
    t = 0.5 + 0.1 * late - 0.08 * pores + 0.3 * noise2(q, X, Y, 4, 2, 5, 8.0) + 0.35 * noise2(q, X, Y, 1.3, 1.3, 3, 9.0)
    c = ramp(t, [(0, cols[0]), (0.5, cols[1]), (1, cols[2])])
    oil = smoothstep(0.02, 0.3, noise2(q, X, Y, 2.5, 2.5, 4, 10.0))          # 油・煤の黒い染み
    return c * (1 - 0.4 * oil)[..., None], late


def _edges(X, Y, cell, seed):
    """ボロノイのセルの境目 = 1"""
    gx, gy = X / cell, Y / cell
    ix, iy = np.floor(gx).astype(np.int64), np.floor(gy).astype(np.int64)
    d1 = np.full(X.shape, 9.0, F32)
    d2 = np.full(X.shape, 9.0, F32)
    for ox in (-1, 0, 1):
        for oy in (-1, 0, 1):
            cx, cy = ix + ox, iy + oy
            hsh = ((cx * 73856093) ^ (cy * 19349663) ^ (seed * 83492791)) * 2654435761 & 0xFFFFFFFF
            d = np.hypot(gx - (cx + (hsh & 0xFFFF) / 65535.0), gy - (cy + ((hsh >> 16) & 0xFFFF) / 65535.0))
            d2 = np.where(d < d1, d1, np.minimum(d2, d))
            d1 = np.minimum(d1, d)
    return np.exp(-((d2 - d1) / 0.06) ** 2)


class Warped:
    """手彫りの不揃い: 図案を少しゆがんだ座標で描く（左右も完全には対称にならない）"""

    def __init__(self, G, n):
        self.w, self.h, self.px = G.w, G.h, G.px
        self.X = G.X + 0.004 * noise2(n, G.X, G.Y, 6, 6, 3, 11.0) + 0.0015 * noise2(n, G.X, G.Y, 25, 25, 2, 12.0)
        self.Y = G.Y + 0.004 * noise2(n, G.X, G.Y, 6, 6, 3, 13.0) + 0.0015 * noise2(n, G.X, G.Y, 25, 25, 2, 14.0)


def build_mask(name, fn, seed, G):
    n = Perlin(seed)
    d = fn(Warped(G, n), n)
    X, Y = G.X, G.Y
    sil = np.maximum(d["out"], -d["holes"])                  # 内側 < 0
    inner = inside(sil, 0.0015)
    h = d["h"].astype(F32)
    # 彫り跡（手斧で削った小さな面）
    # ノミ跡: 縦に長いすくい跡。大きさも不揃い
    tw = 0.004 * noise2(n, X, Y, 9, 9, 3, 36.0)
    vor, rid = voronoi(X + tw, (Y + tw) * 0.42, 0.022, seed)
    vor2, _ = voronoi(X - tw, (Y - tw) * 0.5, 0.011, seed + 7)
    big = smoothstep(-0.2, 0.3, noise2(n, X, Y, 4, 4, 3, 37.0))
    tool = -(0.0032 * vor ** 2 + 0.0005 * rid) * big - 0.0011 * vor2 ** 2 * (1 - big)
    tool *= 0.4 if d.get("metal") else 1.0
    h = h + 0.0025 * noise2(n, X, Y, 5, 5, 3, 21.0) * inside(d["out"] + 0.01)     # 面のうねり
    hn = h + tool + 0.0004 * noise2(n, X, Y, 90, 90, 3, 3.0)
    px = G.px
    conv = h - blur(h, 10)                                   # 出っ張り（+）とくぼみ（-）
    cav = np.clip(-(h - blur(h, 24)) / 0.006, 0, 1)
    cav_fine = np.clip(-conv / 0.002, 0, 1)
    edge = np.clip(conv / 0.0025, 0, 1)
    flake = noise2(n, X, Y, 70, 70, 4, 7.0)
    if d.get("metal"):
        brass = ramp(0.5 + 0.6 * noise2(n, X, Y, 8, 8, 4, 1.0), [(0, "#4a3418"), (0.5, "#76582c"), (1, "#9a7a44")])
        patina = ramp(0.5 + flake, [(0, "#2a2016"), (1, "#3a2c1c")])
        verd = ramp(0.5 + flake, [(0, "#3f6a58"), (1, "#6a9a82")])
        dark = np.clip(0.35 + cav * 0.8 - edge * 0.6 + flake * 0.3, 0, 1)
        green = np.clip(smoothstep(0.15, 0.45, flake + cav * 0.4) * cav * 0.7 * smoothstep(-0.1, 0.3, noise2(n, X, Y, 10, 10, 3, 2.0)), 0, 1)
        alb = mix(mix(brass, patina, dark * 0.85), verd, green)
        alb = mix(alb, ramp(np.full_like(X, 0.5), [(0, "#b89058"), (1, "#b89058")]), edge * 0.55)
        metal = np.clip(1 - green - dark * 0.5, 0, 1)
        rough = np.clip(0.42 - edge * 0.2 + dark * 0.25 + green * 0.4, 0.15, 1)
    else:
        alb, late = wood_albedo(G, n, d["wood"], seed)
        polish = d.get("polish", 0.15)
        # 触れられて磨かれた出っ張りは少し明るく、つやが出る。くぼみは油と煤で黒くかさかさ
        alb = alb * (1 + edge[..., None] * polish * 1.2)
        rough = np.full(X.shape, 0.62, F32) - edge * 0.3 - polish * 0.25 + late * 0.04 + 0.12 * noise2(n, X, Y, 7, 7, 3, 35.0)
        metal = np.zeros(X.shape, F32)
        # ひび: 場所によって出方が違う（出っ張りや厚塗りの所ほど割れる）。網目の大きさもゆがめる
        wx = X + 0.006 * noise2(n, X, Y, 14, 14, 3, 31.0)
        wy = Y + 0.006 * noise2(n, X, Y, 14, 14, 3, 32.0)
        crack_amt = smoothstep(-0.2, 0.35, noise2(n, X, Y, 3.5, 3.5, 3, 33.0) + edge * 0.5)
        cracks = (_edges(wx, wy, 0.014, seed + 50) * 0.8 + _edges(wx, wy, 0.006, seed + 51) * 0.35 * crack_amt) * crack_amt
        _, cell_id = voronoi(wx, wy, 0.014, seed + 50)          # ひびで囲まれた小片（同じ網目）
        streak = noise2(n, X, Y, 6, 70, 2, 34.0)                  # 筆の跡（横に流れる濃淡）
        chips_n = noise2(n, X, Y, 45, 45, 4, 7.0) + 0.35 * noise2(n, X, Y, 140, 140, 2, 9.0)
        thick_n = noise2(n, X, Y, 18, 18, 4, 4.0)
        stain_n = noise2(n, X, Y, 5, 5, 4, 6.0)
        for k, (m, c) in enumerate(d["paint"]):
            m = np.asarray(m, F32)
            # 塗りの縁は筆で少しにじむ
            m = np.clip(m + 0.25 * noise2(n, X, Y, 60, 60, 2, 20.0 + k) * (m > 0.02) * (m < 0.98), 0, 1)
            # はげ: 出っ張り・縁ほどはげる。欠けは形のはっきりした斑
            wear = smoothstep(0.42, 0.5, chips_n * 0.55 + edge * 0.55 + 0.12)
            # 小片ごとに浮いて剥がれ落ちた所
            lifted = (cell_id < 0.3 * crack_amt * smoothstep(-0.1, 0.4, chips_n + edge * 0.6)).astype(F32)
            thin = np.clip(0.72 + 0.22 * thick_n + 0.12 * streak, 0.35, 1)   # 塗りの厚さ（薄いと木が透ける）
            cov = np.clip(m * (1 - wear) * (1 - lifted) * thin, 0, 1)
            hn = hn + 0.00025 * cov - 0.00025 * cracks * cov
            pc = col(c)[None, None] * (0.86 + 0.14 * stain_n)[..., None]
            pc = mix(pc, col("#6a5a40")[None, None], np.clip(0.25 * (0.5 - 0.5 * stain_n), 0, 0.3))   # 黄ばみ・くすみ
            pc = pc * (1 - cracks[..., None] * 0.55 * (np.mean(col(c)) > 0.2))
            alb = mix(alb, pc, cov)
            rough = rough + (0.9 - rough) * cov
        dirt = np.clip(cav * 0.9 + cav_fine * 0.6, 0, 1)
        dust = np.clip(0.15 + 0.2 * noise2(n, X, Y, 9, 9, 3, 15.0), 0, 1) * cav
        alb = alb * (1 - dirt[..., None] * 0.65) + col("#5a4c3c") * dust[..., None] * 0.25
        rough = np.clip(rough + dirt * 0.2, 0.2, 1)
    ao = np.clip(1 - cav * 0.6 - cav_fine * 0.35, 0, 1)
    # 書き出し
    mask_bg = inner[..., None]
    alb = alb * mask_bg + col("#20140c") * (1 - mask_bg)
    # 形（下の 256x384 の網）で表せない凹凸を、すべて法線マップに
    gw, gh = MW // 4, MH // 4
    hs = blur(h, 2)
    hsm = np.asarray(Image.fromarray(hs).resize((gw, gh), Image.BILINEAR), F32)
    hup = np.asarray(Image.fromarray(hsm).resize((MW, MH), Image.BILINEAR), F32)
    hd = blur(hn, 1) - blur(hup, 3)
    nm = normal_map(hd / px, 1.0)
    save = lambda a, f, q=88: Image.fromarray(a).save(os.path.join(OUTDIR, f), quality=q, optimize=True)
    save(to_srgb8(alb), f"mask_{name}.jpg", 88)
    save(nm, f"mask_{name}_n.jpg", 90)
    save(np.stack([to8(ao), to8(rough), to8(metal)], -1), f"mask_{name}_orm.jpg", 88)
    # 形: 256 x 384（高さ 16bit, 縁までの距離）
    ssm = np.asarray(Image.fromarray(sil.astype(F32)).resize((gw, gh), Image.BILINEAR), F32)
    lo, hi = float(hsm.min()), float(hsm.max())
    q16 = np.round((hsm - lo) / max(hi - lo, 1e-6) * 65535).astype(np.uint32)
    sd8 = to8(0.5 + np.clip(ssm, -0.02, 0.02) / 0.04)
    geo = np.stack([(q16 >> 8).astype(np.uint8), (q16 & 255).astype(np.uint8), sd8], -1)
    Image.fromarray(geo).save(os.path.join(OUTDIR, f"mask_{name}_geo.png"), optimize=True)
    return {"name": name, "map": f"mask_{name}.jpg", "normal": f"mask_{name}_n.jpg", "orm": f"mask_{name}_orm.jpg",
            "geo": f"mask_{name}_geo.png", "height": [round(lo, 5), round(hi, 5)], "sdfRange": 0.02,
            "size": [2 / 3, 1.0], "metal": bool(d.get("metal")), "wrap": list(WRAP.get(name, (2.4, 0.5)))}


OUTDIR = OUT

# 顔に沿った丸み（横, 縦）。大きいほど強く後ろへ巻く。横に広い仮面は弱く
WRAP = {"kaolin": (2.6, 0.5), "horns": (1.7, 0.35), "plank": (2.4, 0.25), "antelope": (2.6, 0.35),
        "bronze": (2.4, 0.5), "bird": (2.6, 0.5), "beard": (2.8, 0.45), "sun": (1.5, 1.5)}


def make_masks(out, only=None):
    global OUTDIR
    OUTDIR = out
    G = Grid()
    meta = []
    for name, fn, seed in MASKS:
        if only and name not in only:
            continue
        t0 = time.time()
        meta.append(build_mask(name, fn, seed, G))
        print(f"仮面 {name}: {time.time() - t0:.1f} 秒", flush=True)
    return meta


def preview_masks(out, meta, path, size=384):
    """確認用: 高さから陰影をつけた仮面の一覧（左上から光）"""
    tiles = []
    for e in meta:
        alb = np.asarray(Image.open(os.path.join(out, e["map"])).convert("RGB"), F32) / 255
        nm = np.asarray(Image.open(os.path.join(out, e["normal"])).convert("RGB"), F32) / 255 * 2 - 1
        geo = np.asarray(Image.open(os.path.join(out, e["geo"])).convert("RGB"), np.uint32)
        hq = ((geo[..., 0] << 8) | geo[..., 1]).astype(F32) / 65535 * (e["height"][1] - e["height"][0]) + e["height"][0]
        sd = (geo[..., 2].astype(F32) / 255 - 0.5) * 0.04
        H, W = alb.shape[:2]
        hq = np.asarray(Image.fromarray(hq).resize((W, H), Image.BILINEAR), F32)
        sd = np.asarray(Image.fromarray(sd).resize((W, H), Image.BILINEAR), F32)
        gy, gx = np.gradient(hq * H)
        L = np.array([-0.5, 0.55, 0.67], F32)
        L /= np.linalg.norm(L)
        nx = -gx + nm[..., 0] * 0.6
        ny = gy + nm[..., 1] * 0.6
        nz = np.ones_like(nx)
        inv = 1 / np.sqrt(nx * nx + ny * ny + nz * nz)
        ndl = np.clip((nx * L[0] + ny * L[1] + nz * L[2]) * inv, 0, 1)
        img = (alb ** 2.2) * (ndl[..., None] * 1.25 + 0.08)
        img = np.where((sd < 0)[..., None], img, 0.02)
        im = Image.fromarray(to_srgb8(img)).resize((size * 2 // 3, size), Image.LANCZOS)
        tiles.append(np.asarray(im))
    cols = 4
    rows = (len(tiles) + cols - 1) // cols
    th, tw = tiles[0].shape[:2]
    sheet = np.zeros((rows * th, cols * tw, 3), np.uint8)
    for i, t in enumerate(tiles):
        sheet[(i // cols) * th:(i // cols + 1) * th, (i % cols) * tw:(i % cols + 1) * tw] = t
    Image.fromarray(sheet).save(path)


def main():
    ap = argparse.ArgumentParser(description="変身の形（惑星・仮面）のテクスチャと形を作る")
    ap.add_argument("--out", default=OUT)
    ap.add_argument("--only", choices=("planets", "masks"))
    ap.add_argument("--names", nargs="*", help="作る名前だけ（例 terra kaolin）")
    ap.add_argument("--size", type=int, default=2048, help="惑星の横幅（ピクセル）")
    ap.add_argument("--preview", action="store_true", help="確認用の一覧画像（preview_planets.png / preview_masks.png）も作る")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    path = os.path.join(args.out, "forms.json")
    meta = {"planets": [], "masks": []}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as fh:
            meta.update(json.load(fh))
    names = {n for a in args.names for n in a.split(",") if n} if args.names else None

    def merge(old, new):
        by = {e["name"]: e for e in old}
        for e in new:
            by[e["name"]] = e
        order = [n for n, _, _ in (PLANETS if old is meta["planets"] else MASKS)]
        return [by[n] for n in order if n in by]

    if args.only in (None, "planets"):
        meta["planets"] = merge(meta["planets"], make_planets(args.out, args.size, names))
        if args.preview:
            preview_planets(args.out, meta["planets"], os.path.join(args.out, "..", "preview_planets.png"))
    if args.only in (None, "masks"):
        meta["masks"] = merge(meta["masks"], make_masks(args.out, names))
        if args.preview:
            preview_masks(args.out, meta["masks"], os.path.join(args.out, "..", "preview_masks.png"))
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    print(f"完了: {path}")


if __name__ == "__main__":
    main()
