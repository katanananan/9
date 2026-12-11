// forms.js — 魚の「変身先」: 惑星・骨（魚の骨格）・仮面・Forma の立体。すべてプログラムで作る（外部の素材なし）。
// Forma の立体は、swarm/forma/*.sculta を tools/make_forma.py で形にした forms/forma/*.glb。
//
// どれも長さ 1（魚の頭が +Z）を基準に作り、魚の大きさに合わせて縮める。
// 種類ごとにいくつかの色・形のバリエーションを用意して、魚ごとに 1 つ選ぶ。

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const FORMS = ['fish', 'planet', 'bone', 'mask', 'forma'];

function rngOf(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 3D の値ノイズ（惑星の模様を継ぎ目なしで球に貼るため）
function noise3(seed) {
  const h = (x, y, z) => {
    let n = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 1013904223) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const s = (t) => t * t * (3 - 2 * t);
  const v = (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = s(x - xi), yf = s(y - yi), zf = s(z - zi);
    const l = (a, b, t) => a + (b - a) * t;
    return l(
      l(l(h(xi, yi, zi), h(xi + 1, yi, zi), xf), l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), xf), yf),
      l(l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), xf), l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), xf), yf), zf);
  };
  return (x, y, z, oct = 4) => {
    let sum = 0, amp = 0.5, f = 1;
    for (let i = 0; i < oct; i++) { sum += amp * v(x * f, y * f, z * f); f *= 2.03; amp *= 0.5; }
    return sum / (1 - Math.pow(0.5, oct));
  };
}

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const lerp3 = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// ---------------------------------------------------------------------------------------------
// 惑星
// ---------------------------------------------------------------------------------------------

const PLANET_KINDS = [
  { type: 'gas', colors: ['#e8c99a', '#b9875a', '#f3e2c4', '#8f5f3a'], ring: true },
  { type: 'gas', colors: ['#9fd3e8', '#5a8fc0', '#d8f0f6', '#3c5f9a'], ring: false },
  { type: 'gas', colors: ['#f0a36b', '#c8553d', '#ffd29a', '#7a2f2a'], ring: false },
  { type: 'rock', colors: ['#2f6fb0', '#3f9a5a', '#d9c48a', '#f4f6f8'] },   // 海と陸
  { type: 'rock', colors: ['#9b5a3c', '#c27a4f', '#6e3b2a', '#e0b08a'] },   // 赤い岩の星
  { type: 'moon', colors: ['#a8a8a2', '#7d7d78', '#cfcfc8', '#5a5a56'] },   // クレーター
  { type: 'ice', colors: ['#dff4ff', '#9cc9e6', '#ffffff', '#6fa3c8'], ring: true },
  { type: 'gas', colors: ['#c9a6e8', '#7b5bb5', '#f0e0ff', '#4b3a80'], ring: true },
  { type: 'lava', colors: ['#2a1a16', '#5a2a1a', '#ff7a1a', '#ffd04a'] },
  { type: 'sun', colors: ['#ffcf4a', '#ff8a1a', '#fff2b0', '#e8501a'] },    // 光る星（SUNDANCE の太陽）
];

function planetTexture(kind, seed) {
  const n = noise3(seed);
  const cols = kind.colors.map(hexRgb);
  return canvasTexture(256, 128, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const lat = (y / (h - 1) - 0.5) * Math.PI;
      for (let x = 0; x < w; x++) {
        const lon = (x / w) * Math.PI * 2;
        const px = Math.cos(lat) * Math.cos(lon), py = Math.sin(lat), pz = Math.cos(lat) * Math.sin(lon);
        let c;
        if (kind.type === 'gas') {
          const warp = n(px * 2, py * 2, pz * 2) * 0.35;
          const band = Math.sin((py + warp) * 14) * 0.5 + 0.5;
          const band2 = Math.sin((py + warp * 0.6) * 37) * 0.5 + 0.5;
          c = lerp3(lerp3(cols[0], cols[1], band), lerp3(cols[2], cols[3], band2), 0.35);
        } else if (kind.type === 'rock' || kind.type === 'ice') {
          const v = n(px * 2.2, py * 2.2, pz * 2.2, 5);
          const pole = Math.abs(py) > 0.82 + n(px * 6, py * 6, pz * 6) * 0.1;
          c = v < 0.5 ? lerp3(cols[0], cols[3], v * 0.4) : lerp3(cols[1], cols[2], (v - 0.5) * 1.6);
          if (pole) c = cols[3];
        } else if (kind.type === 'moon') {
          const v = n(px * 4, py * 4, pz * 4, 5);
          c = lerp3(cols[1], cols[2], v);
        } else if (kind.type === 'lava') {
          const v = n(px * 3, py * 3, pz * 3, 5);
          const crack = Math.abs(n(px * 6 + 3, py * 6, pz * 6, 3) - 0.5) < 0.04;
          c = crack ? cols[2] : lerp3(cols[0], cols[1], v);
        } else {
          const v = n(px * 3, py * 3, pz * 3, 5);
          c = lerp3(cols[1], cols[2], v);
        }
        const i = (y * w + x) * 4;
        img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (kind.type === 'moon') {                       // クレーター
      const r = rngOf(seed + 5);
      for (let k = 0; k < 40; k++) {
        const cx = r() * w, cy = h * (0.15 + r() * 0.7), rad = 2 + Math.pow(r(), 2) * 12;
        ctx.strokeStyle = 'rgba(40,40,38,0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(cx, cy, rad, rad * 0.8, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fill();
      }
    }
  });
}

function ringTexture(colors, seed) {
  const r = rngOf(seed);
  const cols = colors.map(hexRgb);
  return canvasTexture(256, 4, (ctx, w) => {
    for (let x = 0; x < w; x++) {
      const t = x / w;
      const a = (0.25 + 0.6 * r()) * Math.sin(t * Math.PI) * (r() < 0.12 ? 0.1 : 1);
      const c = lerp3(cols[0], cols[2], r());
      ctx.fillStyle = `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a.toFixed(3)})`;
      ctx.fillRect(x, 0, 1, 4);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// 骨（魚の骨格）
// ---------------------------------------------------------------------------------------------

function boneGeometry(variant) {
  const parts = [];
  const add = (g, shade = 1) => {
    const n = g.attributes.position.count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n * 3).fill(shade), 3));
    parts.push(g.toNonIndexed ? g.index ? g.toNonIndexed() : g : g);
  };
  const deep = 1 + variant * 0.25;                     // 体の高さ（種類で変える）
  // 背骨と椎骨
  const spine = new THREE.CylinderGeometry(0.011, 0.011, 0.86, 6).rotateX(Math.PI / 2).translate(0, 0, -0.02);
  add(spine);
  for (let z = -0.42; z <= 0.32; z += 0.038) {
    add(new THREE.CylinderGeometry(0.02, 0.02, 0.022, 8).rotateX(Math.PI / 2).translate(0, 0, z));
  }
  // 肋骨（下へ弧を描く）と、背中のとげ
  const tube = (pts, r) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, r, 4, false);
  for (let z = -0.04; z <= 0.3; z += 0.034) {
    const k = 1 - Math.abs(z - 0.13) / 0.25;
    const depth = (0.1 + 0.07 * k) * deep;
    for (const s of [-1, 1]) {
      add(tube([new THREE.Vector3(0, 0, z), new THREE.Vector3(s * 0.05 * deep, -depth * 0.45, z - 0.02),
        new THREE.Vector3(s * 0.035 * deep, -depth, z - 0.05)], 0.0055));
    }
  }
  for (let z = -0.36; z <= 0.26; z += 0.034) {
    const hgt = (0.06 + 0.05 * (1 - Math.abs(z + 0.05) / 0.35)) * deep;
    add(tube([new THREE.Vector3(0, 0, z), new THREE.Vector3(0, hgt * 0.6, z - 0.02), new THREE.Vector3(0, hgt, z - 0.05)], 0.004));
    if (z < -0.04) {
      add(tube([new THREE.Vector3(0, 0, z), new THREE.Vector3(0, -hgt * 0.6, z - 0.02), new THREE.Vector3(0, -hgt, z - 0.05)], 0.004));
    }
  }
  // 頭（頭骨・あご・目のくぼみ）
  add(new THREE.SphereGeometry(1, 14, 10).scale(0.055, 0.085 * deep, 0.12).translate(0, 0.005, 0.4));
  add(new THREE.ConeGeometry(0.035, 0.1, 8).rotateX(Math.PI / 2).translate(0, -0.045 * deep, 0.47));
  for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.024, 10, 8).translate(s * 0.042, 0.025 * deep, 0.43), 0.18);
  // 尾びれの骨
  for (let k = -4; k <= 4; k++) {
    const a = k / 4;
    add(tube([new THREE.Vector3(0, 0, -0.43), new THREE.Vector3(0, a * 0.05 * deep, -0.5), new THREE.Vector3(0, a * 0.13 * deep, -0.58)], 0.0035));
  }
  const g = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------
// 仮面（オリジナルの図案。実在の儀礼の仮面を写したものではない）
// ---------------------------------------------------------------------------------------------

const MASK_PALETTES = [
  ['#b5482b', '#f2e6d0', '#1c1a18', '#e8b23a'],     // 赤土・白・黒・黄
  ['#1f1c1a', '#e9e2d0', '#c9472f', '#3aa39a'],
  ['#e8b23a', '#2a1f1a', '#b5482b', '#f6f0e0'],
  ['#2f7f86', '#f3ead6', '#1d1b19', '#e06a3a'],
  ['#efe6d2', '#1d1b19', '#b5482b', '#3a6fb0'],
  ['#7a3d2a', '#f0d9a0', '#141210', '#4aa36a'],
];

// 形: 0 楕円, 1 盾（下がとがる）, 2 縦長, 3 太陽（まわりに光線）
function maskShape(type, rng) {
  const s = new THREE.Shape();
  const N = 64;
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    let rx = 0.36, ry = 0.5;
    if (type === 2) { rx = 0.24; ry = 0.55; }
    let x = Math.cos(a) * rx, y = Math.sin(a) * ry;
    if (type === 1 && y < 0) { x *= 1 + y * 0.9; y *= 1.15; }
    if (type === 2) x *= 1 + 0.25 * Math.cos(a * 2);
    if (type === 3) { const r = 0.42 + (i % 4 < 2 ? 0.1 : 0); x = Math.cos(a) * r; y = Math.sin(a) * r; }
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  // 目と口の穴
  const eyeY = type === 2 ? 0.12 : 0.08, eyeX = type === 2 ? 0.09 : 0.13;
  const eyeKind = Math.floor(rng() * 3);
  for (const sx of [-1, 1]) {
    const h = new THREE.Path();
    if (eyeKind === 0) h.absellipse(sx * eyeX, eyeY, 0.06, 0.028, 0, Math.PI * 2, false, 0);
    else if (eyeKind === 1) h.absellipse(sx * eyeX, eyeY, 0.04, 0.04, 0, Math.PI * 2, false, 0);
    else { h.moveTo(sx * eyeX - 0.06, eyeY - 0.02); h.lineTo(sx * eyeX + 0.06, eyeY - 0.02); h.lineTo(sx * eyeX, eyeY + 0.035); h.closePath(); }
    s.holes.push(h);
  }
  const m = new THREE.Path();
  const mouthY = type === 2 ? -0.28 : -0.2;
  if (rng() < 0.5) m.absellipse(0, mouthY, 0.07, 0.035, 0, Math.PI * 2, false, 0);
  else { m.moveTo(-0.08, mouthY); m.lineTo(0.08, mouthY); m.lineTo(0.05, mouthY - 0.05); m.lineTo(-0.05, mouthY - 0.05); m.closePath(); }
  s.holes.push(m);
  return s;
}

function maskTexture(pal, type, seed) {
  const r = rngOf(seed);
  return canvasTexture(256, 256, (ctx, w, h) => {
    const X = (x) => (x + 0.5) * w, Y = (y) => (0.5 - y) * h;       // 形の座標 → 画像
    ctx.fillStyle = pal[0];
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    // おでこの模様（ジグザグ・三角・点）
    const fore = Math.floor(r() * 3);
    ctx.fillStyle = pal[1]; ctx.strokeStyle = pal[2];
    if (fore === 0) {
      ctx.lineWidth = 7; ctx.beginPath();
      for (let i = 0; i <= 8; i++) ctx.lineTo(X(-0.28 + i * 0.07), Y(0.3 + (i % 2) * 0.06));
      ctx.stroke();
    } else if (fore === 1) {
      for (let i = 0; i < 6; i++) {
        ctx.beginPath(); ctx.moveTo(X(-0.24 + i * 0.09), Y(0.26)); ctx.lineTo(X(-0.195 + i * 0.09), Y(0.36)); ctx.lineTo(X(-0.15 + i * 0.09), Y(0.26)); ctx.fill();
      }
    } else {
      for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.arc(X(-0.24 + i * 0.08), Y(0.3), 6, 0, Math.PI * 2); ctx.fill(); }
    }
    // 目のまわりの線
    ctx.strokeStyle = pal[1]; ctx.lineWidth = 6;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(X(s * 0.13), Y(0.08), 30, 18, 0, 0, Math.PI * 2); ctx.stroke(); }
    // ほおの縞
    ctx.strokeStyle = pal[3]; ctx.lineWidth = 5;
    for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
      ctx.beginPath(); ctx.moveTo(X(s * 0.12), Y(-0.04 - k * 0.05)); ctx.lineTo(X(s * 0.3), Y(-0.02 - k * 0.05)); ctx.stroke();
    }
    // 鼻すじ・あご
    ctx.strokeStyle = pal[2]; ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(X(0), Y(0.2)); ctx.lineTo(X(0), Y(-0.08)); ctx.stroke();
    ctx.fillStyle = pal[2];
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.arc(X(-0.12 + i * 0.06), Y(-0.36), 5, 0, Math.PI * 2); ctx.fill(); }
    if (type === 3) {                                   // 太陽の仮面: 光線を塗る
      ctx.fillStyle = pal[3];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        ctx.beginPath(); ctx.arc(X(Math.cos(a) * 0.45), Y(Math.sin(a) * 0.45), 10, 0, Math.PI * 2); ctx.fill();
      }
    }
  });
}

function maskGeometry(type, rng) {
  const g = new THREE.ExtrudeGeometry(maskShape(type, rng), { depth: 0.035, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2, curveSegments: 24 });
  // 顔のように丸める（左右の端を後ろへ）
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, p.getZ(i) - x * x * 0.9 - y * y * 0.25);
  }
  // 表の UV を形の座標（-0.5〜0.5）から画像（0〜1）へ
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + 0.5, uv.getY(i) + 0.5);
  g.translate(0, 0, -0.02);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------------------------
// 実写寄りの形（tools/make_forms.py で作った forms/ のテクスチャと形）
// ---------------------------------------------------------------------------------------------

let ASSETS = null;

// 起動時に 1 回。forms/ がなければ（古いチェックアウトなど）、上の簡単な形のまま
export async function loadFormAssets(base = './forms/') {
  try {
    const res = await fetch(`${base}forms.json`);
    if (!res.ok) throw new Error(`${res.status}`);
    const meta = await res.json();
    const loader = new THREE.TextureLoader();
    const tex = async (file, srgb, mime = 'image/jpeg') => {
      if (!file) return null;
      const t = await loader.loadAsync(base + file);
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = 8;
      t.userData.mimeType = mime;          // glb に書き出すとき（Blender 用）も JPEG のまま
      return t;
    };
    const pixels = async (file) => {
      const blob = await (await fetch(base + file)).blob();
      const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      return { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data };
    };
    const planets = await Promise.all(meta.planets.map(async (p) => ({
      ...p,
      tex: {
        map: await tex(p.map, true), normal: await tex(p.normal, false), rough: await tex(p.roughnessMap, false),
        emissive: await tex(p.emissive, true), clouds: await tex(p.clouds, false),
        ring: p.ring ? await tex(p.ring.map, true, 'image/png') : null,
      },
    })));
    const masks = await Promise.all(meta.masks.map(async (m) => ({
      ...m,
      tex: { map: await tex(m.map, true), normal: await tex(m.normal, false), orm: await tex(m.orm, false) },
      geoData: await pixels(m.geo),
    })));
    ASSETS = { planets, masks };
  } catch (e) {
    console.warn('forms/ を読み込めませんでした（簡単な形を使います）:', e.message);
    ASSETS = null;
  }
  await loadForma(`${base}forma/`);
  return !!ASSETS;
}

// ---------------------------------------------------------------------------------------------
// Forma（Sculta）で作った立体: forms/forma/forma.json の一覧と glb
// ---------------------------------------------------------------------------------------------

let FORMA = [];

// Sculta の座標（Z が上）の軸 → three.js（Y が上）の軸
const FORMA_AXES = {
  '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 0, -1], '-y': [0, 0, 1], '+z': [0, 1, 0], '-z': [0, -1, 0],
};

async function loadForma(base) {
  FORMA = [];
  try {
    const res = await fetch(`${base}forma.json`);
    if (!res.ok) return;
    const meta = await res.json();
    const loader = new GLTFLoader();
    for (const m of meta.models ?? []) {
      try {
        const gltf = await loader.loadAsync(base + m.file);
        FORMA.push(formaTemplate(m, gltf.scene));
      } catch (e) {
        console.warn(`forma/${m.file} を読み込めませんでした:`, e.message);
      }
    }
  } catch (e) {
    console.warn('forms/forma/ を読み込めませんでした:', e.message);
  }
}

// glb の中身を 1 つの形にまとめる: 中心を原点に、いちばん長い所を 1 に。forward の軸を +Z（魚の頭の向き）に
function formaTemplate(m, root) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
      if (mat.transparent) mat.depthWrite = false;
    }
    parts.push({ geo, mat: o.material });
  });
  const fix = new THREE.Matrix4();
  if (m.forward && FORMA_AXES[m.forward]) {
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...FORMA_AXES[m.forward]), new THREE.Vector3(0, 0, 1));
    fix.makeRotationFromQuaternion(q);
  }
  const box = new THREE.Box3();
  for (const p of parts) {
    p.geo.applyMatrix4(fix);
    p.geo.computeBoundingBox();
    box.union(p.geo.boundingBox);
  }
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const k = (m.size ?? 1) / Math.max(size.x, size.y, size.z, 1e-6);
  for (const p of parts) {
    p.geo.translate(-c.x, -c.y, -c.z).scale(k, k, k);
    if (!p.geo.attributes.normal) p.geo.computeVertexNormals();
  }
  return { name: m.name, parts, forward: !!m.forward };
}

// 夜側を暗くする（まわりの光を弱める）。宇宙に浮かぶ星らしく
function darkSide(mat, k) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uAmbientK = { value: k };
    const chunk = THREE.ShaderChunk.lights_fragment_begin.replace(
      'irradiance += getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );',
      'irradiance += uAmbientK * getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal );');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uAmbientK;')
      .replace('#include <lights_fragment_begin>', chunk);
  };
  mat.customProgramCacheKey = () => `darkSide${k}`;
  return mat;
}

// 太陽: ふちほど暗く赤くなる（周辺減光）
function limbDark(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vMu;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvMu = max(dot(normalize(normalMatrix * normal), normalize(-mvPosition.xyz)), 0.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vMu;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(0.5, 0.22, 0.05), vec3(1.0), pow(vMu, 0.7));');
  };
  mat.customProgramCacheKey = () => 'limbDark';
  return mat;
}

// 太陽のまわりの光（カメラを向く板）
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  // 板の半径の 0.45 が太陽のふち
  r.addColorStop(0, 'rgba(255,230,180,1)');
  r.addColorStop(0.43, 'rgba(255,200,120,0.9)');
  r.addColorStop(0.47, 'rgba(255,170,80,0.5)');
  r.addColorStop(0.58, 'rgba(255,140,60,0.2)');
  r.addColorStop(0.78, 'rgba(255,110,40,0.06)');
  r.addColorStop(1, 'rgba(255,100,30,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 大気: ふちが光る（太陽の側ほど明るい）
function atmosphereMaterial(color, sun) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uSun: sun },
    vertexShader: `varying vec3 vN; varying vec3 vW;
      void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uColor; uniform vec3 uSun; varying vec3 vN; varying vec3 vW;
      void main() { vec3 V = normalize(cameraPosition - vW); vec3 N = normalize(vN);
        float rim = pow(1.0 - abs(dot(N, V)), 2.6);
        float lit = smoothstep(-0.35, 0.6, dot(N, normalize(uSun)));
        gl_FragColor = vec4(uColor * rim * lit * 1.3, 1.0); }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.FrontSide,
  });
}

// 仮面の形: 高さ（16bit）と縁までの距離から、穴のあいた曲面と、縁の厚みを作る
function maskGeometryFromData(m, step) {
  const { w: gw, h: gh, data } = m.geoData;
  const [W, H] = m.size;
  const [lo, hi] = m.height;
  const range = m.sdfRange;
  const hAt = (px, py) => {
    const i = (Math.min(Math.max(py, 0), gh - 1) * gw + Math.min(Math.max(px, 0), gw - 1)) * 4;
    return lo + ((data[i] * 256 + data[i + 1]) / 65535) * (hi - lo);
  };
  const sdAt = (px, py) => {
    const i = (Math.min(Math.max(py, 0), gh - 1) * gw + Math.min(Math.max(px, 0), gw - 1)) * 4;
    return (data[i + 2] / 255 - 0.5) * 2 * range;
  };
  const bil = (f, fx, fy) => {      // fx, fy: ピクセルの位置（小数）
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    return (f(x0, y0) * (1 - tx) + f(x0 + 1, y0) * tx) * (1 - ty) + (f(x0, y0 + 1) * (1 - tx) + f(x0 + 1, y0 + 1) * tx) * ty;
  };
  const toX = (fx) => ((fx + 0.5) / gw) * W - W / 2;
  const toY = (fy) => 0.5 - (fy + 0.5) / gh;
  const [wx, wy] = m.wrap ?? [1.4, 0.3];
  const curve = (x, y) => -(wx * x * x + wy * y * y);         // 顔に沿った丸み（横に強く巻く）
  const nx = Math.floor((gw - 1) / step) + 1, ny = Math.floor((gh - 1) / step) + 1;
  const sd = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sd[j * nx + i] = sdAt(i * step, j * step);
  // 外側の点は、縁（距離 0）まで引き寄せる
  const P = new Float32Array(nx * ny * 2);
  const cellPx = step;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      let fx = i * step, fy = j * step;
      const d = sd[j * nx + i];
      if (d > 0) {
        const gx = (sdAt(fx + 1, fy) - sdAt(fx - 1, fy)) / 2, gy = (sdAt(fx, fy + 1) - sdAt(fx, fy - 1)) / 2;
        const g2 = gx * gx + gy * gy;
        if (g2 > 1e-12) {
          const k = Math.min(d / g2, (cellPx * 1.5) / Math.sqrt(g2));
          fx -= gx * k;
          fy -= gy * k;
        }
      }
      P[(j * nx + i) * 2] = fx;
      P[(j * nx + i) * 2 + 1] = fy;
    }
  }
  const pos = [], uv = [], idx = [], pix = [];
  const vid = new Int32Array(nx * ny).fill(-1);
  const vert = (k) => {
    if (vid[k] >= 0) return vid[k];
    const fx = P[k * 2], fy = P[k * 2 + 1];
    const x = toX(fx), y = toY(fy);
    pos.push(x, y, curve(x, y) + bil(hAt, fx, fy));
    uv.push((fx + 0.5) / gw, 1 - (fy + 0.5) / gh);
    pix.push(fx, fy);
    vid[k] = pos.length / 3 - 1;
    return vid[k];
  };
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      const n = (sd[a] < 0) + (sd[b] < 0) + (sd[c] < 0) + (sd[d] < 0);
      if (n === 0) continue;
      // 画像の下 = y が小さい。表（+Z）から見て反時計回り
      if (n >= 3 || (sd[a] < 0 && sd[d] < 0) || (sd[b] < 0 && sd[c] < 0)) {
        idx.push(vert(a), vert(c), vert(b), vert(b), vert(c), vert(d));
      } else {
        // 内側の点が 1〜2 個: その点を含む三角形だけ
        if (sd[a] < 0 || sd[b] < 0 || sd[c] < 0) idx.push(vert(a), vert(c), vert(b));
        if (sd[b] < 0 || sd[c] < 0 || sd[d] < 0) idx.push(vert(b), vert(c), vert(d));
      }
    }
  }
  // 縁の厚み: 1 つの三角形にしか使われていない辺（外の縁と穴の縁）を、丸みをつけて後ろへ回す
  const nFront = idx.length;
  const edges = new Map();
  for (let t = 0; t < nFront; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = idx[t + e], b = idx[t + ((e + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const v = edges.get(key);
      edges.set(key, v === undefined ? [a, b] : null);
    }
  }
  const thick = 0.03, bulge = 0.0045;
  const rings = new Map();          // 表の縁の点 → [表の縁, ふくらみ, 裏の縁]
  const ring = (v) => {
    let r = rings.get(v);
    if (r) return r;
    const fx = pix[v * 2], fy = pix[v * 2 + 1];
    let gx = bil(sdAt, fx + 1, fy) - bil(sdAt, fx - 1, fy), gy = bil(sdAt, fx, fy + 1) - bil(sdAt, fx, fy - 1);
    const gl = Math.hypot(gx, gy) || 1;
    gx /= gl; gy /= gl;
    const ox = gx, oy = -gy;                                    // 外向き（画像の下 = -y）
    const u = (fx - gx * 3 + 0.5) / gw, w = 1 - (fy - gy * 3 + 0.5) / gh;   // 少し内側の色（縁の木地）
    const x = pos[v * 3], y = pos[v * 3 + 1], zf = pos[v * 3 + 2], zb = curve(x, y) - thick;
    const base = pos.length / 3;
    pos.push(x, y, zf, x + ox * bulge, y + oy * bulge, zf + (zb - zf) * 0.45, x, y, zb);
    uv.push(u, w, u, w, u, w);
    r = [base, base + 1, base + 2];
    rings.set(v, r);
    return r;
  };
  for (const e of edges.values()) {
    if (!e) continue;
    const [A, B] = [ring(e[0]), ring(e[1])];
    for (let k = 0; k < 2; k++) idx.push(A[k], A[k + 1], B[k], B[k], A[k + 1], B[k + 1]);
  }
  const nSide = idx.length - nFront;
  // 裏: 顔の丸みに沿ってくり抜いた面
  const nv = pix.length / 2, back = new Int32Array(nv).fill(-1);
  const bv = (v) => {
    if (back[v] < 0) {
      const x = pos[v * 3], y = pos[v * 3 + 1];
      back[v] = pos.length / 3;
      pos.push(x, y, curve(x, y) - thick);
      uv.push(uv[v * 2], uv[v * 2 + 1]);
    }
    return back[v];
  };
  for (let t = 0; t < nFront; t += 3) idx.push(bv(idx[t]), bv(idx[t + 2]), bv(idx[t + 1]));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.addGroup(0, nFront, 0);
  g.addGroup(nFront, nSide, 1);
  g.addGroup(nFront + nSide, idx.length - nFront - nSide, 2);
  g.computeVertexNormals();
  return g;
}

// 金属の映り込み用の、部屋の光（renderer がないときは null）
function roomEnv(renderer) {
  if (!renderer) return null;
  try {
    const pm = new THREE.PMREMGenerator(renderer);
    const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    return env;
  } catch {
    return null;
  }
}

function lodOf(levels, size) {
  const lod = new THREE.LOD();
  levels.forEach(([mesh, k]) => lod.addLevel(mesh, k * size));
  return lod;
}

// ---------------------------------------------------------------------------------------------

export class FormLibrary {
  constructor(seed = 1, renderer = null) {
    const rng = rngOf(seed * 9173 + 5);
    this.sun = { value: new THREE.Vector3(0.4, 0.8, 0.4) };     // 大気の明るい側（setSun で太陽に合わせる）
    this.real = !!ASSETS;
    this.boneGeos = [0, 1, 2].map((v) => boneGeometry(v));
    this.boneMat = new THREE.MeshStandardMaterial({ color: '#efe6d2', vertexColors: true, roughness: 0.6, metalness: 0 });
    this.env = roomEnv(renderer);
    this.buildForma();
    if (ASSETS) {
      this.buildReal(rng, renderer);
      return;
    }
    this.sphere = new THREE.SphereGeometry(1, 40, 24);
    this.ringGeo = new THREE.RingGeometry(1.35, 2.2, 64, 1);
    // RingGeometry の UV を「内側 → 外側」に貼り直す
    const rp = this.ringGeo.attributes.position, ruv = this.ringGeo.attributes.uv;
    for (let i = 0; i < rp.count; i++) {
      const rad = Math.hypot(rp.getX(i), rp.getY(i));
      ruv.setXY(i, (rad - 1.35) / (2.2 - 1.35), 0.5);
    }
    this.planets = PLANET_KINDS.map((k, i) => {
      const map = planetTexture(k, i * 31 + 7);
      const mat = k.type === 'sun'
        ? new THREE.MeshBasicMaterial({ map })
        : new THREE.MeshStandardMaterial({ map, roughness: k.type === 'gas' ? 0.75 : 0.95, metalness: 0,
          emissive: k.type === 'lava' ? new THREE.Color('#ff5a10') : new THREE.Color(0), emissiveIntensity: k.type === 'lava' ? 0.25 : 0 });
      const ring = k.ring ? new THREE.MeshStandardMaterial({ map: ringTexture(k.colors, i * 13 + 3), transparent: true,
        side: THREE.DoubleSide, depthWrite: false, roughness: 0.9 }) : null;
      return { mat, ring, tilt: (rng() - 0.5) * 0.9 };
    });
    this.masks = [];
    for (let i = 0; i < 8; i++) {
      const type = i % 4;
      const pal = MASK_PALETTES[(i * 5) % MASK_PALETTES.length];
      this.masks.push({
        geo: maskGeometry(type, rng),
        mat: new THREE.MeshStandardMaterial({ map: maskTexture(pal, type, i * 101 + 9), roughness: 0.7, metalness: 0, side: THREE.DoubleSide }),
      });
    }
  }

  buildReal(rng, renderer) {
    const env = this.env;
    this.sphereGeos = [[128, 64], [48, 24], [20, 10]].map(([a, b]) => new THREE.SphereGeometry(1, a, b));
    this.cloudGeos = [[128, 64], [48, 24], [20, 10]].map(([a, b]) => new THREE.SphereGeometry(1.012, a, b));
    this.atmoGeo = new THREE.SphereGeometry(1.035, 48, 24);
    this.planets = ASSETS.planets.map((p) => {
      const t = p.tex;
      const mat = p.unlit
        ? limbDark(new THREE.MeshBasicMaterial({ map: t.emissive ?? t.map }))
        : darkSide(new THREE.MeshStandardMaterial({
          map: t.map, normalMap: t.normal, roughnessMap: t.rough, roughness: t.rough ? 1 : p.roughness, metalness: 0,
          emissiveMap: t.emissive, emissive: t.emissive ? new THREE.Color('#ffffff') : new THREE.Color(0), emissiveIntensity: t.emissive ? 1.6 : 0,
        }), 0.18);
      if (mat.normalMap) mat.normalScale.set(1, 1);
      const clouds = t.clouds ? darkSide(new THREE.MeshStandardMaterial({ color: '#ffffff', alphaMap: t.clouds, transparent: true,
        depthWrite: false, roughness: 1, metalness: 0 }), 0.18) : null;
      let ring = null, ringGeo = null;
      if (p.ring) {
        ringGeo = new THREE.RingGeometry(p.ring.inner, p.ring.outer, 128, 1);
        const rp = ringGeo.attributes.position, ruv = ringGeo.attributes.uv;
        for (let i = 0; i < rp.count; i++) ruv.setXY(i, (Math.hypot(rp.getX(i), rp.getY(i)) - p.ring.inner) / (p.ring.outer - p.ring.inner), 0.5);
        ring = darkSide(new THREE.MeshStandardMaterial({ map: t.ring, transparent: true, side: THREE.DoubleSide, depthWrite: false,
          roughness: 0.95, metalness: 0 }), 0.25);
      }
      const atmo = p.atmosphere && !p.unlit ? atmosphereMaterial(p.atmosphere, this.sun) : null;
      const glow = p.unlit ? new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending,
        depthWrite: false, transparent: true }) : null;
      // 天王星は横倒し（輪が縦に見える）
      const tilt = (rng() - 0.5) * 0.9 + (p.name === 'uranus' ? 1.45 : 0);
      return { name: p.name, mat, clouds, ring, ringGeo, atmo, glow, tilt };
    });
    this.masks = ASSETS.masks.map((m) => {
      const t = m.tex;
      const front = new THREE.MeshStandardMaterial({
        map: t.map, normalMap: t.normal, aoMap: t.orm, aoMapIntensity: 1, roughnessMap: t.orm, metalnessMap: t.orm,
        roughness: 1, metalness: m.metal ? 1 : 0, envMap: env, envMapIntensity: m.metal ? 1.0 : 0.5,
      });
      // 縁: 表の端の色（木地・塗り）をそのまま回す。裏: くり抜いた生の木
      const side = new THREE.MeshStandardMaterial({ map: t.map, color: '#a8a8a8', roughness: m.metal ? 0.45 : 0.8,
        metalness: m.metal ? 0.8 : 0, side: THREE.DoubleSide, envMap: env, envMapIntensity: 0.4 });
      const back = new THREE.MeshStandardMaterial({ color: m.metal ? '#3a2c1a' : '#2c1c12', roughness: m.metal ? 0.5 : 0.92,
        metalness: m.metal ? 0.7 : 0, side: THREE.DoubleSide, envMap: env, envMapIntensity: 0.3 });
      const geos = [1, 2, 4].map((st) => maskGeometryFromData(m, st));
      return { name: m.name, geos, mats: [front, side, back] };
    });
  }

  // Forma の立体。金属は映り込みがないと黒く沈むので、部屋の光を映す。forms/forma/ がなければ仮の形（正二十面体）
  buildForma() {
    // 選ぶ順番は惑星などとは別の乱数で（forma を足しても、今までの群れの見た目が変わらないように）
    this.formaRng = rngOf(7717);
    if (!FORMA.length) {
      const mat = new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 0.9, roughness: 0.35, envMap: this.env, envMapIntensity: 0.7 });
      this.forma = [{ name: 'placeholder', parts: [{ geo: new THREE.IcosahedronGeometry(0.5, 0), mat }], forward: false }];
      return;
    }
    for (const f of FORMA) {
      for (const p of f.parts) {
        for (const mat of Array.isArray(p.mat) ? p.mat : [p.mat]) {
          if (mat.isMeshStandardMaterial && this.env && !mat.envMap) {
            mat.envMap = this.env;
            mat.envMapIntensity = 0.7;
          }
        }
      }
    }
    this.forma = FORMA;
  }

  formaInstance(len) {
    const r = this.formaRng;
    const fk = Math.floor(r() * this.forma.length);
    const f = this.forma[fk];
    const g = new THREE.Group();
    f.parts.forEach((p, j) => {
      const mesh = new THREE.Mesh(p.geo, p.mat);
      mesh.userData.formKey = `forma${fk}_${j}`;
      g.add(mesh);
    });
    g.scale.setScalar(len * 0.9);
    // 進む向きのない物は、ばらばらの軸でゆっくり回る
    g.userData.forward = f.forward;
    g.userData.spin = f.forward ? null : [(r() - 0.5) * 1.2, (0.3 + r() * 0.6) * (r() < 0.5 ? -1 : 1), (r() - 0.5) * 0.8];
    g.userData.phase = r() * 6.28;
    return g;
  }

  // 大気の明るい側を、光の向き（ワールド座標）に合わせる
  setSun(dir) {
    this.sun.value.copy(dir).normalize();
  }

  // 長さ len (m) の魚の変身先を 1 そろい作る。戻り値の group を魚の object に入れる
  instance(rng, len) {
    if (this.real) return this.instanceReal(rng, len);
    const group = new THREE.Group();
    const p = this.planets[Math.floor(rng() * this.planets.length)];
    const planet = new THREE.Group();
    const ball = new THREE.Mesh(this.sphere, p.mat);
    planet.add(ball);
    if (p.ring) {
      const ring = new THREE.Mesh(this.ringGeo, p.ring);
      ring.rotation.x = -Math.PI / 2;
      planet.add(ring);
    }
    planet.rotation.z = p.tilt;
    planet.scale.setScalar(len * (0.32 + rng() * 0.18));
    planet.userData.spin = (0.3 + rng() * 0.9) * (rng() < 0.5 ? -1 : 1);
    planet.userData.ball = ball;
    const bone = new THREE.Mesh(this.boneGeos[Math.floor(rng() * this.boneGeos.length)], this.boneMat);
    bone.scale.setScalar(len);
    const m = this.masks[Math.floor(rng() * this.masks.length)];
    const mask = new THREE.Mesh(m.geo, m.mat);
    mask.scale.setScalar(len * 0.95);
    mask.userData.wobble = rng() * 6.28;
    const forma = this.formaInstance(len);
    group.add(planet, bone, mask, forma);
    for (const o of group.children) o.visible = false;
    return { group, planet, bone, mask, forma };
  }

  instanceReal(rng, len) {
    const group = new THREE.Group();
    const pk = Math.floor(rng() * this.planets.length);
    const p = this.planets[pk];
    const planet = new THREE.Group();
    const size = len * (0.32 + rng() * 0.18);
    const meshes = (mat, geos = this.sphereGeos) => geos.map((g) => new THREE.Mesh(g, mat));
    const [b0, b1, b2] = meshes(p.mat);
    const ball = lodOf([[b0, 0], [b1, 14], [b2, 45]], size);
    ball.userData.formKey = `planet${pk}`;
    ball.userData.exportMesh = b0;
    planet.add(ball);
    if (p.clouds) {
      const [c0, c1, c2] = meshes(p.clouds, this.cloudGeos);
      const clouds = lodOf([[c0, 0], [c1, 14], [c2, 45]], size);
      clouds.userData.formKey = `cloud${pk}`;
      clouds.userData.exportMesh = c0;
      planet.add(clouds);
      planet.userData.clouds = clouds;
    }
    if (p.atmo) planet.add(new THREE.Mesh(this.atmoGeo, p.atmo));
    if (p.glow) {
      const glow = new THREE.Sprite(p.glow);
      glow.scale.setScalar(4.4);
      planet.add(glow);
    }
    if (p.ring) {
      const ring = new THREE.Mesh(p.ringGeo, p.ring);
      ring.rotation.x = -Math.PI / 2;
      ring.userData.formKey = `ring${pk}`;
      planet.add(ring);
    }
    planet.rotation.z = p.tilt;
    planet.scale.setScalar(size);
    planet.userData.spin = (0.15 + rng() * 0.5) * (rng() < 0.5 ? -1 : 1);
    planet.userData.ball = ball;
    const bk = Math.floor(rng() * this.boneGeos.length);
    const bone = new THREE.Mesh(this.boneGeos[bk], this.boneMat);
    bone.scale.setScalar(len);
    bone.userData.formKey = `bone${bk}`;
    const mk = Math.floor(rng() * this.masks.length);
    const m = this.masks[mk];
    const msize = len * 0.95;
    const [m0, m1, m2] = m.geos.map((g) => new THREE.Mesh(g, m.mats));
    const mask = lodOf([[m0, 0], [m1, 5], [m2, 14]], msize);
    mask.scale.setScalar(msize);
    mask.userData.wobble = rng() * 6.28;
    mask.userData.formKey = `mask${mk}`;
    mask.userData.exportMesh = m1;
    const forma = this.formaInstance(len);
    group.add(planet, bone, mask, forma);
    for (const o of group.children) o.visible = false;
    return { group, planet, bone, mask, forma };
  }
}
