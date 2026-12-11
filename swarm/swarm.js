// swarm.js — トラッキングしたカメラで「いろんな魚の大群」を描き、透過 PNG 連番にする。
// 魚のモデルと泳ぎは Fish Kit（CC0, https://cda-social.github.io/aquarium/）を使う。
//
//   CameraTrack   Blender から書き出したカメラ JSON（tracking_composite.py）を読む
//   simulate()    群れ（ボイド）の動きを全フレームぶん先に計算する（毎回同じ結果になる）
//   SwarmView     three.js で描画・プレビュー・書き出し

import * as THREE from 'three';
import { loadFish, createFish, FishActor, FISH } from './kit/fish-kit.js';
import { Environment } from './environment.js';
import { FormLibrary, FORMS } from './forms.js';

const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();
const CHEST = new THREE.Vector3(0, 1.0, 0);     // 原点に立つ人の胸の高さ（手前・奥の分け目、ピントの位置）

// ---------------------------------------------------------------------------------------------
// 小物
// ---------------------------------------------------------------------------------------------

export function mulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deepMerge(base, over) {
  if (over === undefined) return structuredClone(base);
  if (base === null || typeof base !== 'object' || Array.isArray(base)) return structuredClone(over);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over ?? {})) {
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object')
      ? deepMerge(base[k], v) : structuredClone(v);
  }
  return out;
}

function gauss(rng) {
  const u = Math.max(rng(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function inDisk(rng) {
  const r = Math.sqrt(rng());
  const a = 2 * Math.PI * rng();
  return [r * Math.cos(a), r * Math.sin(a)];
}

// ---------------------------------------------------------------------------------------------
// カメラ
// ---------------------------------------------------------------------------------------------

export class CameraTrack {
  constructor(json) {
    if (json.format !== 'trackcomp-camera') throw new Error('tracking_composite.py で書き出したカメラ JSON ではありません');
    this.fps = json.fps;
    this.start = json.frame_start;
    this.end = json.frame_end;
    [this.width, this.height] = json.resolution;
    this.shift = json.shift ?? [0, 0];
    this.near = json.near ?? 0.01;
    this.far = json.far ?? 1000;
    this.plate = json.plate ?? null;
    this.points = json.points ?? [];
    this.isDemo = !!json.demo;
    this.frames = new Map(json.frames.map((f) => [f.frame, {
      position: new THREE.Vector3(...f.position),
      quaternion: new THREE.Quaternion(...f.quaternion),
      fov: f.fov,
    }]));
  }

  // カメラ JSON がないとき用: 床の原点を見ながら横に移動するカメラ
  static demo({ width = 1920, height = 1080, fps = 24, seconds = 6 } = {}) {
    const frames = [];
    const cam = new THREE.PerspectiveCamera();
    const n = Math.round(fps * seconds);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      cam.position.set(-1.6 + 3.2 * t, 1.5, 4.6);
      cam.lookAt(0.3 * t - 0.15, 0.9, 0);
      frames.push({ frame: i + 1, position: cam.position.toArray(), quaternion: cam.quaternion.toArray(), fov: 37 });
    }
    return new CameraTrack({
      format: 'trackcomp-camera', demo: true, fps, frame_start: 1, frame_end: n,
      resolution: [width, height], frames,
    });
  }

  // 三脚で固定したカット用: トラッキングせず、高さ・下向きの角度・焦点距離からカメラを作る。
  // 原点（床の上）はカメラの正面 distance m の位置（人が立っている位置に合わせる）。
  static fixed({ width = 1920, height = 1080, fps = 24, seconds = 5, camHeight = 1.3, tiltDeg = 5,
    focal35 = 35, distance = 8, panDeg = 0 } = {}) {
    const hfov = 2 * Math.atan(18 / focal35);
    const vfov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) * height / width));
    const cam = new THREE.Object3D();
    cam.position.set(0, camHeight, distance);
    cam.rotation.set(THREE.MathUtils.degToRad(-tiltDeg), THREE.MathUtils.degToRad(panDeg), 0, 'YXZ');
    cam.updateMatrixWorld();
    const n = Math.max(1, Math.round(fps * seconds));
    const frames = [];
    for (let i = 0; i < n; i++) {
      frames.push({ frame: i + 1, position: cam.position.toArray(), quaternion: cam.quaternion.toArray(), fov: vfov });
    }
    const t = new CameraTrack({
      format: 'trackcomp-camera', fps, frame_start: 1, frame_end: n, resolution: [width, height], frames,
    });
    t.isFixed = true;
    return t;
  }

  get count() { return this.end - this.start + 1; }

  // 小数フレームも OK（モーションブラー用に補間する）
  sample(frame, out = {}) {
    const f = Math.min(Math.max(frame, this.start), this.end);
    const a = this.frames.get(Math.floor(f));
    const b = this.frames.get(Math.min(Math.floor(f) + 1, this.end)) ?? a;
    const t = f - Math.floor(f);
    out.position = (out.position ?? new THREE.Vector3()).lerpVectors(a.position, b.position, t);
    out.quaternion = (out.quaternion ?? new THREE.Quaternion()).slerpQuaternions(a.quaternion, b.quaternion, t);
    out.fov = a.fov + (b.fov - a.fov) * t;
    return out;
  }

  apply(camera, frame, scale = 1) {
    const s = this.sample(frame, this._tmp ?? (this._tmp = {}));
    camera.position.copy(s.position);
    camera.quaternion.copy(s.quaternion);
    camera.fov = s.fov;
    camera.aspect = this.width / this.height;
    camera.near = this.near;
    camera.far = this.far;
    const [sx, sy] = this.shift;
    if (sx || sy) {
      const w = this.width * scale;
      const h = this.height * scale;
      const big = Math.max(w, h);
      camera.setViewOffset(w, h, sx * big, -sy * big, w, h);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
}

// ---------------------------------------------------------------------------------------------
// 群れの流れ（川・渦）
// ---------------------------------------------------------------------------------------------

const DIRS = { right: [1, 0, 0], left: [-1, 0, 0], toward: [0, 0, 1], away: [0, 0, -1] };

function makeRiver(cfg, track) {
  const r = cfg.river;
  const dir = new THREE.Vector3(...(DIRS[r.direction] ?? DIRS.right)).normalize();
  const side = new THREE.Vector3().crossVectors(dir, UP).normalize();
  const center = new THREE.Vector3(r.center[0], r.center[1] + r.height, r.center[2]);
  let half = r.halfLength;
  if (half === 'auto' || !(half > 0)) half = autoRiverHalf(track, center, dir, Math.max(r.width, r.thickness));
  const tmp = new THREE.Vector3();
  return {
    kind: 'river', center, dir, half,
    extent: half,
    spawn(rng, out) {
      const [u, v] = inDisk(rng);
      return out.copy(center).addScaledVector(dir, (rng() * 2 - 1) * half)
        .addScaledVector(side, u * r.width).addScaledVector(UP, v * r.thickness);
    },
    // p での「流れたい向き」を out に入れる
    guide(p, out) {
      tmp.subVectors(p, center);
      const h = tmp.dot(side) / r.width;
      const vv = tmp.dot(UP) / r.thickness;
      const e = Math.hypot(h, vv);
      const k = Math.max(0, e - 0.55) * 2.0;
      return out.copy(dir).addScaledVector(side, -h / Math.max(e, 1e-6) * k).addScaledVector(UP, -vv / Math.max(e, 1e-6) * k);
    },
    // 下流の端まで行ったら上流へ戻す（画面の外なので見えない）。戻したら true
    wrap(p) {
      const s = tmp.subVectors(p, center).dot(dir);
      if (s > half) { p.addScaledVector(dir, -2 * half); return true; }
      if (s < -half - 1) { p.addScaledVector(dir, 2 * half); return true; }
      return false;
    },
  };
}

// 流れの中心線のうち、どこかのフレームで画面に映る範囲を調べる
function autoRiverHalf(track, center, dir, radius) {
  const cam = new THREE.PerspectiveCamera();
  const p = new THREE.Vector3();
  let maxS = 0;
  const step = Math.max(1, Math.floor(track.count / 24));
  for (let f = track.start; f <= track.end; f += step) {
    track.apply(cam, f);
    for (let s = -60; s <= 60; s += 0.25) {
      p.copy(center).addScaledVector(dir, s).project(cam);
      if (p.z < 1 && Math.abs(p.x) < 1.25 && Math.abs(p.y) < 1.4) maxS = Math.max(maxS, Math.abs(s));
    }
  }
  return (maxS > 0 ? maxS : 8) + radius + 1.5;
}

function makeVortex(cfg) {
  const v = cfg.vortex;
  const c = new THREE.Vector3(...v.center);
  const sign = v.clockwise ? -1 : 1;
  const tmp = new THREE.Vector3();
  const tan = new THREE.Vector3();
  return {
    kind: 'vortex', center: new THREE.Vector3(c.x, (v.heightMin + v.heightMax) / 2, c.z),
    extent: v.radius + v.ringWidth + 1,
    spawn(rng, out) {
      const a = rng() * Math.PI * 2;
      const rad = v.radius + (rng() * 2 - 1) * v.ringWidth;
      return out.set(c.x + Math.cos(a) * rad, v.heightMin + rng() * (v.heightMax - v.heightMin), c.z + Math.sin(a) * rad);
    },
    guide(p, out) {
      tmp.set(p.x - c.x, 0, p.z - c.z);
      const d = Math.max(tmp.length(), 1e-6);
      tan.set(tmp.z, 0, -tmp.x).multiplyScalar(sign / d);         // 円周の向き
      const radial = (v.radius - d) / v.ringWidth;                 // 帯の中心へ
      let vert = 0;
      if (p.y < v.heightMin) vert = (v.heightMin - p.y) * 2;
      if (p.y > v.heightMax) vert = (v.heightMax - p.y) * 2;
      return out.copy(tan).addScaledVector(tmp, radial * 0.5 / d).addScaledVector(UP, vert);
    },
    wrap() { return false; },
  };
}

// 空間を流れる群れ: カメラのすぐ横を抜けて奥へ泳ぎ、人の後ろを回り込んで、反対側から手前へ戻ってくる
// 大きな輪。輪の一部はカメラの後ろ（画面の外）を通るので、途切れずに流れ続ける。
function makeFlow(cfg, track) {
  const fw = cfg.flow;
  const { points: pts, camPos, camDist } = fw.points?.length >= 3
    ? { points: fw.points.map((p) => new THREE.Vector3(...p)), ...flowCamera(fw, track) }
    : flowPoints(fw, track);
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const N = Math.max(200, Math.ceil(curve.getLength() / 0.08));
  const C = curve.getSpacedPoints(N).slice(0, N);
  const T = C.map((_, k) => new THREE.Vector3().subVectors(C[(k + 1) % N], C[(k - 1 + N) % N]).normalize());
  // 太さ: カメラの近くは細く、奥ほど太い
  const rad = C.map((c) => {
    const d = Math.hypot(c.x - camPos.x, c.z - camPos.z);
    return fw.width * THREE.MathUtils.clamp(0.45 + 0.55 * d / camDist, 0.45, 1.4);
  });
  const center = C.reduce((a, c) => a.add(c), new THREE.Vector3()).multiplyScalar(1 / N);
  const extent = Math.max(...C.map((c) => c.distanceTo(center)));
  const idx = [];                                   // 魚ごとの「いま輪のどこにいるか」（隣の道に飛び移らないように）
  const tmp = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();

  function nearest(p, i) {
    let best = idx[i], bd = Infinity;
    if (best === undefined) {
      for (let k = 0; k < N; k++) { const d = C[k].distanceToSquared(p); if (d < bd) { bd = d; best = k; } }
    } else {
      const k0 = best;
      for (let o = -8; o <= 40; o++) {
        const k = (k0 + o + N) % N;
        const d = C[k].distanceToSquared(p);
        if (d < bd) { bd = d; best = k; }
      }
    }
    idx[i] = best;
    return best;
  }
  return {
    kind: 'flow', center, extent, curve: C, length: curve.getLength(),
    spawn(rng, out) {
      const k = Math.floor(rng() * N);
      side.crossVectors(T[k], UP).normalize();
      up.crossVectors(side, T[k]).normalize();
      const [u, v] = inDisk(rng);
      return out.copy(C[k]).addScaledVector(side, u * rad[k]).addScaledVector(up, v * rad[k] * 0.7);
    },
    guide(p, out, i = 0) {
      const k = nearest(p, i);
      tmp.subVectors(p, C[k]);
      tmp.addScaledVector(T[k], -tmp.dot(T[k]));       // 道の中心線からのずれ
      const e = tmp.length() / rad[k];
      const pull = Math.max(0, e - 0.55) * 2.0;
      return out.copy(T[(k + 4) % N]).addScaledVector(tmp, -pull / Math.max(tmp.length(), 1e-6));
    },
    wrap() { return false; },
  };
}

// 真ん中のフレームのカメラ位置と、カメラから人（中心）までの水平距離
function flowCamera(fw, track) {
  const cam = new THREE.PerspectiveCamera();
  track.apply(cam, Math.round((track.start + track.end) / 2));
  const c = new THREE.Vector3(...fw.center);
  return { cam, camPos: cam.position.clone(), camDist: Math.max(Math.hypot(c.x - cam.position.x, c.z - cam.position.z), 1) };
}

function flowPoints(fw, track) {
  const { cam, camPos, camDist: D } = flowCamera(fw, track);
  const target = new THREE.Vector3(...fw.center);
  const f = new THREE.Vector3(target.x - camPos.x, 0, target.z - camPos.z);
  if (f.lengthSq() < 0.25) { cam.getWorldDirection(f); f.y = 0; }
  f.normalize();
  const r = new THREE.Vector3().crossVectors(f, UP).normalize();
  const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * cam.aspect;    // 横の画角（tan）
  const s = fw.approachFrom === 'left' ? -1 : 1;                                // 手前に来る側
  const near = fw.nearDistance;
  const sNear = tanH * near * fw.nearSide;                                      // カメラの横を抜ける位置
  const sBack = Math.max(sNear + 0.6, 1.2);                                     // カメラの後ろで折り返す幅（レンズの前は通さない）
  const hC = camPos.y + fw.nearHeight;
  const hP = fw.height, hF = fw.heightFar;
  const sp = fw.spread, dp = fw.depth;
  const mix = (a, b, t) => a + (b - a) * t;
  const P = (a, x, h) => new THREE.Vector3(camPos.x, h, camPos.z).addScaledVector(f, a).addScaledVector(r, x * s);
  return {
    camPos, camDist: D,
    points: [
      P(-1.2, sBack, hC + 0.2),                  // カメラの後ろで折り返す（画面の外）
      P(-1.2, -sBack, hC + 0.2),
      P(near, -sNear, hC),                       // カメラのすぐ横を抜けて奥へ
      P(D * 0.55, -sp * 0.8, mix(hC, hP, 0.6)),
      P(D, -sp, hP),                             // 人の横
      P(D + dp * 0.6, -sp * 0.6, mix(hP, hF, 0.7)),
      P(D + dp, 0, hF),                          // いちばん奥（人の後ろ）
      P(D + dp * 0.6, sp * 0.6, mix(hP, hF, 0.7)),
      P(D, sp, hP),                              // 反対側の人の横
      P(D * 0.55, sp * 0.8, mix(hC, hP, 0.6)),
      P(near, sNear, hC),                        // 手前へ戻ってきて、カメラのすぐ横を抜ける
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// 群れのシミュレーション（ボイド）
// ---------------------------------------------------------------------------------------------

function fishInfo(id) {
  return FISH.find((f) => f.id === id);
}

function pickSpecies(cfg, available, rng) {
  const ids = (cfg.species ?? available).filter((id) => available.includes(id) && fishInfo(id));
  if (!ids.length) throw new Error('使える魚がありません。swarm/setup.py で魚をダウンロードしてください');
  const w = ids.map((id) => Math.pow(fishInfo(id).typicalCm, -cfg.smallFishMore));
  const sum = w.reduce((a, b) => a + b, 0);
  const exact = w.map((x) => (x / sum) * cfg.count);
  const counts = exact.map(Math.floor);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; counts.reduce((a, b) => a + b, 0) < cfg.count; k++) counts[order[k % order.length][1]]++;
  const list = [];
  ids.forEach((id, i) => { for (let k = 0; k < counts[i]; k++) list.push(id); });
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function displayLengthCm(id, cfg, rng) {
  const real = fishInfo(id).typicalCm;
  const { minCm, maxCm, scale, jitter } = cfg.size;
  const t = THREE.MathUtils.clamp((Math.log(real) - Math.log(2)) / (Math.log(200) - Math.log(2)), 0, 1);
  const cm = Math.exp(Math.log(minCm) + t * (Math.log(maxCm) - Math.log(minCm)));
  return cm * scale * (1 + gauss(rng) * jitter);
}

function speedMultiplier(keys, frame) {
  if (!keys?.length) return 1;
  if (frame <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (frame <= keys[i][0]) {
      const [f0, m0] = keys[i - 1];
      const [f1, m1] = keys[i];
      return m0 + ((frame - f0) / Math.max(f1 - f0, 1e-6)) * (m1 - m0);
    }
  }
  return keys[keys.length - 1][1];
}

/**
 * 群れの動きを計算する。結果は「フレーム start-1 〜 end」の各魚の位置・向き・速さ・曲がり具合。
 */
export function simulate(cfg, track, available) {
  const rng = mulberry32(cfg.seed * 7919 + 13);
  const species = pickSpecies(cfg, available, rng);
  const n = species.length;
  const fish = species.map((id) => ({ id, lengthCm: displayLengthCm(id, cfg, rng), rand: rng() }));
  const path = cfg.shape === 'vortex' ? makeVortex(cfg) : cfg.shape === 'flow' ? makeFlow(cfg, track) : makeRiver(cfg, track);

  const F = track.count + 1;                       // start-1 .. end
  const pos = new Float32Array(F * n * 3);
  const quat = new Float32Array(F * n * 4);
  const spd = new Float32Array(F * n);
  const turn = new Float32Array(F * n);
  const jump = new Uint8Array(F * n);

  const P = Array.from({ length: n }, () => new THREE.Vector3());
  const D = Array.from({ length: n }, () => new THREE.Vector3());
  const ND = Array.from({ length: n }, () => new THREE.Vector3());
  const yawRate = new Float32Array(n);
  const jumped = new Uint8Array(n);
  const len = fish.map((f) => f.lengthCm / 100);
  const maxTurn = fish.map((f, i) => THREE.MathUtils.degToRad(cfg.flock.maxTurnDeg) * THREE.MathUtils.clamp(0.25 / len[i], 0.6, 2.2));
  const g = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    path.spawn(rng, P[i]);
    path.guide(P[i], g, i);
    D[i].copy(g).normalize();
  }

  const fl = cfg.flock;
  const R = fl.neighborRadius;
  const maxPitch = Math.sin(THREE.MathUtils.degToRad(fl.maxPitchDeg));
  const sub = 2;
  const dt = 1 / track.fps / sub;
  const camPos = new THREE.Vector3();
  const sep = new THREE.Vector3(), ali = new THREE.Vector3(), coh = new THREE.Vector3();
  const want = new THREE.Vector3(), tmp = new THREE.Vector3(), axis = new THREE.Vector3();
  const grid = new Map();
  const key = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

  function step(frameTime) {
    camPos.copy(track.sample(frameTime).position);
    const speed = cfg.speed * speedMultiplier(cfg.speedKeys, frameTime);
    grid.clear();
    for (let i = 0; i < n; i++) {
      const k = key(Math.floor(P[i].x / R), Math.floor(P[i].y / R), Math.floor(P[i].z / R));
      let cell = grid.get(k);
      if (!cell) grid.set(k, (cell = []));
      cell.push(i);
    }
    for (let i = 0; i < n; i++) {
      const p = P[i];
      sep.set(0, 0, 0); ali.set(0, 0, 0); coh.set(0, 0, 0);
      let wsum = 0;
      const cx = Math.floor(p.x / R), cy = Math.floor(p.y / R), cz = Math.floor(p.z / R);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const cell = grid.get(key(cx + dx, cy + dy, cz + dz));
        if (!cell) continue;
        for (const j of cell) {
          if (j === i) continue;
          tmp.subVectors(p, P[j]);
          const d = tmp.length();
          if (d >= R || d < 1e-6) continue;
          const sepR = 0.6 * (len[i] + len[j]) + 0.04;
          if (d < sepR) sep.addScaledVector(tmp, (1 - d / sepR) / d);
          const w = fish[i].id === fish[j].id ? fl.sameSpecies : 1;
          ali.addScaledVector(D[j], w);
          coh.addScaledVector(P[j], w);
          wsum += w;
        }
      }
      path.guide(p, want, i).multiplyScalar(fl.path);
      want.addScaledVector(sep, fl.separation);
      if (wsum > 0) {
        want.addScaledVector(ali.multiplyScalar(1 / wsum), fl.alignment);
        coh.multiplyScalar(1 / wsum).sub(p);
        want.addScaledVector(coh, fl.cohesion / Math.max(coh.length(), R * 0.5));
      }
      // カメラと床をよける
      tmp.subVectors(p, camPos);
      const dc = tmp.length();
      if (dc < fl.avoidCamera * 1.5) want.addScaledVector(tmp, 3 * (1 - dc / (fl.avoidCamera * 1.5)) / Math.max(dc, 1e-3));
      const floorY = fl.minHeight + len[i] * 0.3;
      if (p.y < floorY + 0.2) want.y += 2 * (floorY + 0.2 - p.y) / 0.2;

      // 向きを、曲がれる角度の範囲でゆっくり変える
      if (want.lengthSq() < 1e-9) want.copy(D[i]);
      want.normalize();
      want.y = THREE.MathUtils.clamp(want.y, -maxPitch, maxPitch);
      want.normalize();
      const ang = D[i].angleTo(want);
      const lim = maxTurn[i] * dt;
      if (ang > lim) {
        axis.crossVectors(D[i], want);
        if (axis.lengthSq() < 1e-12) axis.copy(UP);
        ND[i].copy(D[i]).applyAxisAngle(axis.normalize(), lim);
      } else {
        ND[i].copy(want);
      }
      // 水平の曲がり具合（左がプラス）→ Fish Kit の turnRate
      const raw = Math.atan2(D[i].z * ND[i].x - D[i].x * ND[i].z, D[i].x * ND[i].x + D[i].z * ND[i].z) / dt;
      yawRate[i] += (raw - yawRate[i]) * 0.25;
    }
    for (let i = 0; i < n; i++) {
      D[i].copy(ND[i]);
      const v = speed * (0.9 + 0.2 * fish[i].rand);
      P[i].addScaledVector(D[i], v * dt);
      if (path.wrap(P[i])) jumped[i] = 1;
    }
  }

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  function record(fi, frameTime) {
    const speed = cfg.speed * speedMultiplier(cfg.speedKeys, frameTime);
    for (let i = 0; i < n; i++) {
      pos.set([P[i].x, P[i].y, P[i].z], (fi * n + i) * 3);
      q.setFromRotationMatrix(m.lookAt(D[i], ORIGIN, UP));
      quat.set([q.x, q.y, q.z, q.w], (fi * n + i) * 4);
      spd[fi * n + i] = speed * (0.9 + 0.2 * fish[i].rand);
      turn[fi * n + i] = yawRate[i];
      jump[fi * n + i] = jumped[i];
      jumped[i] = 0;
    }
  }

  const pre = Math.round(cfg.preroll * track.fps * sub);
  for (let k = 0; k < pre; k++) step(track.start);
  jumped.fill(0);
  record(0, track.start - 1);
  for (let f = track.start; f <= track.end; f++) {
    for (let k = 0; k < sub; k++) step(f - 1 + (k + 1) / sub);
    record(f - track.start + 1, f);
  }
  return { fish, path, n, start: track.start - 1, frames: F, pos, quat, spd, turn, jump };
}

// ---------------------------------------------------------------------------------------------
// 描画
// ---------------------------------------------------------------------------------------------

export class SwarmView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.01, 1000);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
    this.sun = new THREE.DirectionalLight(0xffffff, 1);
    this.rim = new THREE.DirectionalLight(0xffffff, 1);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.rim);

    this.shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2),
      new THREE.ShadowMaterial({ opacity: 0.3 }));
    this.shadowFloor.receiveShadow = true;
    this.scene.add(this.shadowFloor);

    this.helpers = new THREE.Group();          // プレビューだけに出す（書き出しでは消す）
    this.grid = new THREE.GridHelper(20, 40, 0x66ccff, 0x2a6a88);
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.5;
    this.helpers.add(this.grid);
    // 身長 1.7m の目安（原点と左右 1.5m）: 実写の人と大きさを比べてカメラを合わせる
    this.people = new THREE.Group();
    const body = new THREE.MeshBasicMaterial({ color: 0xff3fa4, transparent: true, opacity: 0.45, depthWrite: false });
    for (const x of [-1.5, 0, 1.5]) {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.3, 4, 12), body);
      m.position.set(x, 0.85, 0);
      this.people.add(m);
    }
    this.helpers.add(this.people);
    this.scene.add(this.helpers);
    this.display = null;                       // ボケ・背景入りのプレビューを描く 2D キャンバス（index.html が渡す）
    this.env = new Environment();              // 背景の差し替え（海の中）
    this.formSets = [];                        // 魚ごとの変身先（惑星・骨・仮面）
    this.wave = [];                            // トランジションで画面いっぱいに飛んでくる物
    this.trackId = 0;

    this.fishGroup = new THREE.Group();
    this.scene.add(this.fishGroup);
    this.actors = [];
    this.rngs = [];
    this.frame = null;
    this.scale = 1;
  }

  setTrack(track) {
    this.track = track;
    this.trackId++;
    if (this.points) { this.helpers.remove(this.points); this.points.geometry.dispose(); }
    this.points = null;
    if (track.points.length) {
      const geo = new THREE.BufferGeometry().setAttribute('position',
        new THREE.Float32BufferAttribute(track.points.flat(), 3));
      this.points = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffdd33, size: 5, sizeAttenuation: false }));
      this.helpers.add(this.points);
    }
    this.setScale(this.scale);
  }

  setScale(scale) {
    this.scale = scale;
    if (!this.track) return;
    this.renderer.setSize(Math.round(this.track.width * scale), Math.round(this.track.height * scale), false);
  }

  setHelpers({ grid, points, people }) {
    this.grid.visible = !!grid;
    this.people.visible = !!people;
    if (this.points) this.points.visible = !!points;
  }

  // 手前／奥の分け目: カメラから原点（人の胸の高さ）までの距離。layers.distance > 0 ならその距離
  splitDistance() {
    const d = this.cfg.layers?.distance;
    return d > 0 ? d : this.camera.position.distanceTo(CHEST);
  }

  // layer（'all' | 'front' | 'back' | 'wave'）に入る物なら 1。'wave' はトランジションで飛んでくる物だけ
  layerMask(layer) {
    const items = this.items();
    const m = new Uint8Array(items.length);
    const split = layer === 'all' || layer === 'wave' ? 0 : this.splitDistance();
    items.forEach((o, i) => {
      if (!this.itemActive(i)) return;
      if (layer === 'wave') { m[i] = i >= this.actors.length ? 1 : 0; return; }
      if (layer === 'all') { m[i] = 1; return; }
      const near = o.position.distanceTo(this.camera.position) < split;
      m[i] = (layer === 'front') === near ? 1 : 0;
    });
    return m;
  }

  dofOn() {
    return !!this.cfg.render.dof?.enabled;
  }

  envOn() {
    return !!this.cfg.environment?.enabled;
  }

  // ボケの計算に使う値: 距離 s の物のボケの直径 (px) = k * |s - focus| / s
  dofParams() {
    const dof = this.cfg.render.dof;
    const cam = this.camera;
    const v = this._v ?? (this._v = new THREE.Vector3());
    const aspect = this.track.width / this.track.height;
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) * aspect);
    const f = 18 / Math.tan(hfov / 2);                                       // 35mm 換算の焦点距離 (mm)
    const focus = dof.focus > 0 ? dof.focus : Math.max(-v.copy(CHEST).applyMatrix4(cam.matrixWorldInverse).z, 0.3);
    const k = (f * f) / (Math.max(dof.fNumber, 0.5) * Math.max(focus * 1000 - f, 1)) / 36 * this.canvas.width;
    return { k, focus };
  }

  // ピントのボケ（被写界深度）: 魚をボケの大きさごとの「層」に分ける。奥の層から順に並べて返す。
  // 戻り値: { slice: Int16Array（魚ごとの層の番号, -1 = 描かない）, blurs: [層ごとのぼかし px] }
  dofSlices(mask) {
    const items = this.items();
    const n = items.length;
    const slice = new Int16Array(n).fill(-1);
    if (!this.dofOn()) {
      for (let i = 0; i < n; i++) if (mask[i]) slice[i] = 0;
      return { slice, blurs: [0] };
    }
    const { k, focus: s1 } = this.dofParams();
    const cam = this.camera;
    const v = this._v ?? (this._v = new THREE.Vector3());
    const keys = new Map();                                                  // 層のキー → 番号
    const lv = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      const s2 = Math.max(-v.copy(items[i].position).applyMatrix4(cam.matrixWorldInverse).z, 0.05);
      const c = k * Math.abs(s2 - s1) / s2;                                  // ボケの直径 (px)
      const level = c < 1.2 ? 0 : Math.min(Math.round(Math.log(c / 1.2) / Math.log(1.55)) + 1, 14);
      lv[i] = level === 0 ? 0 : (s2 < s1 ? -level : level);                  // マイナス = ピントより手前
      keys.set(lv[i], 0);
    }
    // 奥（プラスの大きい方）→ ピント → 手前（マイナスの大きい方）の順
    const order = [...keys.keys()].sort((a, b) => b - a);
    order.forEach((key, j) => keys.set(key, j));
    for (let i = 0; i < n; i++) if (mask[i]) slice[i] = keys.get(lv[i]);
    const blurs = order.map((key) => (key === 0 ? 0 : 1.2 * Math.pow(1.55, Math.abs(key) - 1) * 0.3));
    return { slice, blurs };
  }

  // 背景（海の中）を設定とカメラに合わせる
  syncEnv() {
    if (this.envOn()) this.env.build(this.cfg, this.track, this.trackId);
  }

  // 今のポーズで layer を描き、ctx（2D）に置く。
  //   'all' | 'front' | 'back': 魚（ボケがオンなら層ごとに描いてぼかして重ねる）。背景がオンなら手前の漂う粒も
  //   'wave':  トランジションで飛んでくる物だけ（次のカットへ切り替える形 = ワイプのマットに使う）
  //   'bg':    背景（水・地面・岩・海藻・光の筋・奥の漂う粒）
  //   'light': 人に重ねるゆらめく光（黒地に白）
  drawLayer(frame, layer, ctx, withHelpers = false, clear = true) {
    this.track.apply(this.camera, frame, this.scale);
    const { width: w, height: h } = this.canvas;
    if (clear) ctx.clearRect(0, 0, w, h);
    const env = this.envOn() ? this.env : null;
    if (env) {
      this.syncEnv();
      env.setTime((frame - this.track.start) / this.track.fps);
    }
    if (layer === 'bg' || layer === 'light') {
      if (!env) return;
      if (layer === 'light') {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, w, h);
        this.renderer.render(env.lightScene, this.camera);
        ctx.drawImage(this.canvas, 0, 0, w, h);
        return;
      }
      this.renderer.render(env.bgScene, this.camera);
      ctx.drawImage(this.canvas, 0, 0, w, h);
      if (env.setSnow(this.camera, w, this.splitDistance(), 1e9, this.dofOn() ? this.dofParams() : null)) {
        this.renderer.render(env.snowScene, this.camera);
        ctx.drawImage(this.canvas, 0, 0, w, h);
      }
      return;
    }
    const items = this.items();
    const { slice, blurs } = this.dofSlices(this.layerMask(layer));
    const floor = this.shadowFloor.visible;
    const helpers = this.helpers.visible;
    this.helpers.visible = false;
    try {
      for (let s = 0; s < blurs.length; s++) {
        let any = false;
        items.forEach((o, i) => { o.visible = slice[i] === s; any ||= slice[i] === s; });
        if (!any) continue;
        this.shadowFloor.visible = floor && layer !== 'back' && layer !== 'wave';
        this.renderer.render(this.scene, this.camera);
        ctx.filter = blurs[s] > 0.3 ? `blur(${blurs[s].toFixed(2)}px)` : 'none';
        ctx.drawImage(this.canvas, 0, 0, w, h);
      }
      ctx.filter = 'none';
      if (env && layer !== 'back' && layer !== 'wave' && env.setSnow(this.camera, w, 0, this.splitDistance(), this.dofOn() ? this.dofParams() : null)) {
        this.renderer.render(env.snowScene, this.camera);
        ctx.drawImage(this.canvas, 0, 0, w, h);
      }
      if (withHelpers && helpers) {
        for (const o of items) o.visible = false;
        this.shadowFloor.visible = false;
        this.helpers.visible = true;
        this.renderer.render(this.scene, this.camera);
        ctx.drawImage(this.canvas, 0, 0, w, h);
      }
    } finally {
      ctx.filter = 'none';
      items.forEach((o, i) => { o.visible = this.itemActive(i); });
      this.shadowFloor.visible = floor;
      this.helpers.visible = helpers;
    }
  }

  applyConfig(cfg) {
    this.cfg = cfg;
    const L = cfg.light;
    const az = THREE.MathUtils.degToRad(L.sun.azimuth);
    const el = THREE.MathUtils.degToRad(L.sun.elevation);
    const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    this.sun.color.set(L.sun.color);
    this.sun.intensity = L.sun.intensity;
    this.rim.color.set(L.rim.color);
    this.rim.intensity = L.rim.intensity;
    this.rim.position.copy(dir).multiplyScalar(-10).setY(6);
    this.sunDir = dir;
    this.formLib?.setSun?.(dir);
    this.hemi.color.set(L.hemi.sky);
    this.hemi.groundColor.set(L.hemi.ground);
    this.hemi.intensity = L.hemi.intensity;

    // 空気の霞み: haze.distance m 先の魚が haze.amount の割合で霞の色に溶ける（遠くの魚ほど薄く、奥行きが出る）
    const hz = L.haze;
    if (this.envOn() && this.track) {
      // 海の中: 魚も背景と同じ水の色に溶ける
      this.env.build(cfg, this.track, this.trackId);
      this.scene.fog = this.scene.fog ?? new THREE.FogExp2(0, 0);
      this.scene.fog.color.copy(this.env.fogColor);
      this.scene.fog.density = this.env.fogDensity;
    } else if (hz && hz.amount > 0.001) {
      const density = Math.sqrt(-Math.log(1 - Math.min(hz.amount, 0.99))) / Math.max(hz.distance, 0.1);
      if (!this.scene.fog) this.scene.fog = new THREE.FogExp2(hz.color, density);
      this.scene.fog.color.set(hz.color);
      this.scene.fog.density = density;
    } else {
      this.scene.fog = null;
    }

    const sh = cfg.shadow;
    this.renderer.shadowMap.enabled = sh.enabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.shadowFloor.visible = sh.enabled;
    this.shadowFloor.material.opacity = sh.opacity;
    this.sun.castShadow = sh.enabled;
    const center = this.sim?.path.center ?? new THREE.Vector3();
    const ext = Math.min(this.sim?.path.extent ?? 6, 15) + 2;
    this.sun.target.position.set(center.x, 0, center.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(dir, 20);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -ext;
    sc.right = sc.top = ext;
    sc.near = 0.5;
    sc.far = 60;
    sc.updateProjectionMatrix();
    this.sun.shadow.mapSize.set(sh.mapSize, sh.mapSize);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.sun.shadow.bias = -0.0005;
    this.actors.forEach((a) => a.object.traverse((o) => { if (o.isMesh) o.castShadow = sh.enabled; }));
  }

  // シミュレーション結果から魚を作り直す
  setSim(sim) {
    this.sim = sim;
    this.reset();
    this.applyConfig(this.cfg);
  }

  reset() {
    for (const s of this.formSets ?? []) s.group.removeFromParent();     // 共有の形は捨てない
    for (const a of this.actors) { this.fishGroup.remove(a.object); a.dispose?.(); }
    const sim = this.sim;
    const saved = Math.random;
    FishActor.softFins = this.cfg.render.softFins;
    this.rngs = sim.fish.map((f, i) => mulberry32(this.cfg.seed * 1000003 + i * 7907 + 1));
    try {
      this.actors = sim.fish.map((f, i) => {
        Math.random = this.rngs[i];
        const a = createFish(f.id, f.lengthCm);
        a.drive = { speed: 0, turnRate: 0 };
        a.object.traverse((o) => { if (o.isMesh) o.castShadow = this.cfg.shadow.enabled; });
        this.fishGroup.add(a.object);
        return a;
      });
    } finally {
      Math.random = saved;
    }
    this.buildForms();
    this.buildWave();
    // ウォームアップ（尾の振りなどをばらけさせる）
    this.frame = sim.start;
    this.pose(sim.start);
    for (let k = 0; k < 24; k++) this.updateActors(1 / 24);
  }

  // フレーム（小数可）の位置・向きを魚に入れる
  pose(frame) {
    const sim = this.sim;
    const n = sim.n;
    const fa = THREE.MathUtils.clamp(Math.floor(frame) - sim.start, 0, sim.frames - 1);
    const fb = Math.min(fa + 1, sim.frames - 1);
    const t = THREE.MathUtils.clamp(frame - Math.floor(frame), 0, 1);
    const qa = this._qa ?? (this._qa = new THREE.Quaternion());
    const qb = this._qb ?? (this._qb = new THREE.Quaternion());
    for (let i = 0; i < n; i++) {
      const a = this.actors[i];
      const ia = fa * n + i, ib = fb * n + i;
      const tt = sim.jump[ib] ? (t < 0.5 ? 0 : 1) : t;            // ループで飛んだときは補間しない
      a.object.position.set(
        sim.pos[ia * 3] + (sim.pos[ib * 3] - sim.pos[ia * 3]) * tt,
        sim.pos[ia * 3 + 1] + (sim.pos[ib * 3 + 1] - sim.pos[ia * 3 + 1]) * tt,
        sim.pos[ia * 3 + 2] + (sim.pos[ib * 3 + 2] - sim.pos[ia * 3 + 2]) * tt);
      qa.fromArray(sim.quat, ia * 4);
      qb.fromArray(sim.quat, ib * 4);
      a.object.quaternion.slerpQuaternions(qa, qb, tt);
      a.drive.speed = sim.spd[ia] + (sim.spd[ib] - sim.spd[ia]) * tt;
      a.drive.turnRate = sim.turn[ia] + (sim.turn[ib] - sim.turn[ia]) * tt;
    }
    if (this.formSets.length) this.applyForms(frame);
    if (this.wave.length) this.poseWave(frame);
  }

  // 描く物の一覧（魚と、トランジションで飛んでくる物）。手前／奥・ボケの振り分けはこの順番で行う
  items() {
    if (!this.wave.length) return this._fishObjs ?? (this._fishObjs = this.actors.map((a) => a.object));
    return this._items ?? (this._items = [...this.actors.map((a) => a.object), ...this.wave.map((w) => w.object)]);
  }

  itemActive(i) {
    return i < this.actors.length || this.wave[i - this.actors.length].active;
  }

  // ------------------------------------------------------------------ 変身（魚 → 惑星・骨・仮面）
  formsUsed() {
    const keys = this.cfg.morph?.keys ?? [];
    return keys.some((k) => k[1] !== 'fish') || !!this.cfg.transition?.enabled;
  }

  ensureFormLib() {
    if (!this.formLib) {
      this.formLib = new FormLibrary(1, this.renderer);
      if (this.sunDir) this.formLib.setSun(this.sunDir);
    }
    return this.formLib;
  }

  buildForms() {
    this.formSets = [];
    this._fishObjs = null;
    this._items = null;
    if (!this.formsUsed()) return;
    this.ensureFormLib();
    const sim = this.sim;
    const rng = mulberry32(this.cfg.seed * 4111 + 3);
    const mixOf = this.cfg.morph.mix?.length ? this.cfg.morph.mix : FORMS;
    this.formSets = this.actors.map((a, i) => {
      const set = this.formLib.instance(rng, sim.fish[i].lengthCm / 100);
      set.fishParts = [...a.object.children];
      set.mixForm = mixOf[Math.floor(rng() * mixOf.length)];
      set.current = 'fish';
      a.object.add(set.group);
      return set;
    });
    // 切り替わりの遅れ（画面の左から順に、など）: 真ん中のフレームでの見え方で決める
    const M = this.cfg.morph;
    const cam = new THREE.PerspectiveCamera();
    const mid = Math.round(sim.start + (sim.frames - 1) / 2);
    this.track.apply(cam, Math.min(Math.max(mid, this.track.start), this.track.end));
    const fi = mid - sim.start;
    const v = new THREE.Vector3();
    const dist = [];
    this.morphDelay = new Float32Array(sim.n);
    for (let i = 0; i < sim.n; i++) {
      v.fromArray(sim.pos, (fi * sim.n + i) * 3);
      dist.push(v.distanceTo(cam.position));
      const ndc = v.clone().project(cam);
      let t = 0;
      if (M.sweep === 'left') t = (ndc.x + 1) / 2;
      else if (M.sweep === 'right') t = (1 - ndc.x) / 2;
      else if (M.sweep === 'up') t = (1 - ndc.y) / 2;
      else if (M.sweep === 'down') t = (ndc.y + 1) / 2;
      else if (M.sweep === 'random') t = rng();
      this.morphDelay[i] = THREE.MathUtils.clamp(t, 0, 1) * M.sweepFrames;
    }
    if (M.sweep === 'near' || M.sweep === 'far') {
      const order = dist.map((d, i) => [d, i]).sort((a, b) => a[0] - b[0]);
      order.forEach(([, i], r) => {
        const t = r / Math.max(order.length - 1, 1);
        this.morphDelay[i] = (M.sweep === 'near' ? t : 1 - t) * M.sweepFrames;
      });
    }
  }

  // チラつきで入れ替わる形: このカットで使う形だけ（キーに出てくる形と、「いろいろ」の中身と、魚）
  flickerPool(M) {
    if (this._pool && this._poolKeys === M.keys && this._poolMix === M.mix) return this._pool;
    const set = new Set(['fish']);
    for (const [, name] of M.keys ?? []) {
      if (name === 'mix') for (const f of (M.mix?.length ? M.mix : FORMS)) set.add(f);
      else set.add(name);
    }
    this._pool = [...set].filter((f) => FORMS.includes(f));
    this._poolKeys = M.keys;
    this._poolMix = M.mix;
    return this._pool;
  }

  // 魚 i のフレーム fq（コマ打ち済み）での形
  formAt(i, fq) {
    const M = this.cfg.morph;
    const keys = M.keys ?? [];
    const t = fq - this.morphDelay[i];
    let k = -1;
    for (let j = 0; j < keys.length; j++) if (keys[j][0] <= t) k = j;
    const next = keys[k + 1];
    if (next && M.flicker > 0 && t >= next[0] - M.flicker) {
      // 切り替わる直前は、形がコマごとにバラバラに入れ替わる
      let h = Math.imul(i + 1, 2654435761) ^ Math.imul(Math.floor(fq) + 977, 2246822519);
      h = Math.imul(h ^ (h >>> 15), 2246822519);
      h ^= h >>> 13;
      const pool = this.flickerPool(M);
      return pool[(h >>> 0) % pool.length];
    }
    if (k < 0) return 'fish';
    const name = keys[k][1];
    return name === 'mix' ? this.formSets[i].mixForm : name;
  }

  applyForms(frame) {
    const M = this.cfg.morph;
    const hold = Math.max(1, Math.round(M.hold || 1));
    const fq = Math.floor(Math.round(frame * 1000) / 1000 / hold) * hold;
    const time = (frame - this.track.start) / this.track.fps;
    const camPos = this.track.sample(frame, this._camS ?? (this._camS = {})).position;
    for (let i = 0; i < this.formSets.length; i++) {
      const set = this.formSets[i];
      const form = this.formAt(i, fq);
      if (form !== set.current) {
        set.current = form;
        const fish = form === 'fish';
        for (const p of set.fishParts) p.visible = fish;
        set.group.visible = !fish;
        set.planet.visible = form === 'planet';
        set.bone.visible = form === 'bone';
        set.mask.visible = form === 'mask';
        if (set.forma) set.forma.visible = form === 'forma';
      }
      this.animateForm(set, form, time, i, camPos, this.actors[i].object);
    }
  }

  animateForm(set, form, time, i, camPos, root) {
    if (form === 'planet') {
      set.planet.userData.ball.rotation.y = time * set.planet.userData.spin;
      if (set.planet.userData.clouds) set.planet.userData.clouds.rotation.y = time * set.planet.userData.spin * 1.2;
    }
    else if (form === 'bone') set.bone.rotation.y = Math.sin(time * 7 + i) * 0.12;
    else if (form === 'mask') {
      root.updateMatrixWorld();
      set.mask.lookAt(camPos);
      set.mask.rotateZ(Math.sin(time * 1.4 + set.mask.userData.wobble) * 0.18);
    }
    else if (form === 'forma' && set.forma) {
      const u = set.forma.userData;
      if (u.spin) set.forma.rotation.set(u.phase + time * u.spin[0], u.phase * 2 + time * u.spin[1], time * u.spin[2]);
      else set.forma.rotation.set(0, 0, Math.sin(time * 1.1 + u.phase) * 0.25);     // 進む向きのまま、少し傾く
    }
  }

  // ------------------------------------------------------------------ トランジション（画面いっぱいに物が来る）
  buildWave() {
    for (const w of this.wave ?? []) {
      if (w.set) w.set.group.removeFromParent();
      w.object.removeFromParent();
      w.actor?.dispose?.();
    }
    this.wave = [];
    this._items = null;
    const T = this.cfg.transition;
    if (!T?.enabled) return;
    this.ensureFormLib();
    if (!this.waveGroup) { this.waveGroup = new THREE.Group(); this.scene.add(this.waveGroup); }
    const rng = mulberry32(this.cfg.seed * 313 + 17);
    const tr = this.track;
    const aspect = tr.width / tr.height;
    const cols = Math.max(2, Math.round(Math.sqrt(T.count * aspect)));
    const rows = Math.max(2, Math.round(T.count / cols));
    const cell = 2.3 / cols;
    const kinds = T.form === 'mix' ? (T.mix?.length ? T.mix : FORMS) : [T.form];
    const ids = [...new Set(this.sim.fish.map((f) => f.id))];
    const cs = {};
    const right = new THREE.Vector3(), up = new THREE.Vector3(), fwd = new THREE.Vector3();
    const saved = Math.random;
    try {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = -1.15 + (c + 0.5 + (rng() - 0.5) * 0.9) * cell;
          const y = -1.15 + (r + 0.5 + (rng() - 0.5) * 0.9) * (2.3 / rows);
          const d = 0.7 + Math.pow(rng(), 1.4) * 3.5;
          const Ti = T.frame + (rng() - 0.5) * T.spread;
          tr.sample(Math.min(Math.max(Ti, tr.start), tr.end), cs);
          const tanV = Math.tan(THREE.MathUtils.degToRad(cs.fov) / 2), tanH = tanV * aspect;
          right.set(1, 0, 0).applyQuaternion(cs.quaternion);
          up.set(0, 1, 0).applyQuaternion(cs.quaternion);
          fwd.set(0, 0, -1).applyQuaternion(cs.quaternion);
          const posT = cs.position.clone().addScaledVector(fwd, d).addScaledVector(right, x * d * tanH).addScaledVector(up, y * d * tanV);
          const len = cell * d * tanH * 1.7 * T.size * (0.8 + rng() * 0.4);
          const vel = fwd.clone().multiplyScalar(-1).addScaledVector(right, x * 0.35).addScaledVector(up, y * 0.35)
            .normalize().multiplyScalar(T.speed * (0.85 + rng() * 0.3));
          const kind = kinds[Math.floor(rng() * kinds.length)];
          const w = { Ti, posT, vel, kind, active: false, rng: mulberry32(Math.floor(rng() * 1e9)) };
          if (kind === 'fish') {
            Math.random = w.rng;
            w.actor = createFish(ids[Math.floor(rng() * ids.length)], len * 100);
            w.actor.drive = { speed: T.speed, turnRate: 0 };
            w.object = w.actor.object;
          } else {
            w.set = this.formLib.instance(rng, len);
            w.set.group.visible = true;
            w.set[kind].visible = true;
            w.object = new THREE.Group();
            w.object.add(w.set.group);
          }
          w.i = this.wave.length;
          this.waveGroup.add(w.object);
          this.wave.push(w);
        }
      }
    } finally {
      Math.random = saved;
    }
  }

  poseWave(frame) {
    const fps = this.track.fps;
    const time = (frame - this.track.start) / fps;
    const camPos = this.track.sample(frame, this._camW ?? (this._camW = {})).position;
    const tgt = this._tgt ?? (this._tgt = new THREE.Vector3());
    for (const w of this.wave) {
      const dt = (frame - w.Ti) / fps;
      w.active = dt > -6 && dt < 1.5;
      w.object.visible = w.active;
      if (!w.active) { w.object.position.set(0, -1e4, 0); continue; }
      w.object.position.copy(w.posT).addScaledVector(w.vel, dt);
      if (w.kind === 'fish' || w.kind === 'bone' || (w.kind === 'forma' && w.set.forma.userData.forward)) {
        w.object.lookAt(tgt.copy(w.object.position).add(w.vel));
      } else {
        w.object.quaternion.identity();
        this.animateForm(w.set, w.kind, time, w.i, camPos, w.object);
      }
    }
  }

  updateActors(dt) {
    const saved = Math.random;
    try {
      for (let i = 0; i < this.actors.length; i++) {
        Math.random = this.rngs[i];
        this.actors[i].update(dt);
      }
      for (const w of this.wave ?? []) {
        if (!w.actor) continue;
        Math.random = w.rng;
        w.actor.update(dt);
      }
    } finally {
      Math.random = saved;
    }
  }

  // 魚の状態をフレーム frame まで進める（戻るときは最初からやり直す）
  stepTo(frame) {
    if (this.frame === null || frame < this.frame) this.reset();
    const dt = 1 / this.track.fps;
    while (this.frame < frame) {
      this.frame++;
      this.pose(this.frame);
      this.updateActors(dt);
    }
  }

  render(frame) {
    this.track.apply(this.camera, frame, this.scale);
    this.renderer.render(this.scene, this.camera);
  }

  // プレビュー。ボケがオンなら、display（2D キャンバス）に仕上がりを描いて、WebGL のキャンバスと入れ替える
  // コマ打ち（render.step コマごとに動かす。カメラは毎フレーム実写に合わせる）
  heldFrame(frame) {
    const n = Math.max(1, Math.round(this.cfg.render.step || 1));
    return n === 1 ? frame : this.track.start + Math.floor((frame - this.track.start) / n) * n;
  }

  showFrame(frame) {
    this.stepTo(this.heldFrame(frame));
    const d = this.display;
    if (d && (this.dofOn() || this.envOn())) {
      if (d.width !== this.canvas.width || d.height !== this.canvas.height) {
        d.width = this.canvas.width;
        d.height = this.canvas.height;
      }
      const ctx = d.getContext('2d');
      if (this.envOn()) this.drawLayer(frame, 'bg', ctx);
      this.drawLayer(frame, 'all', ctx, true, !this.envOn());
      d.style.visibility = 'visible';
      this.canvas.style.visibility = 'hidden';
    } else {
      this.render(frame);
      if (d) d.style.visibility = 'hidden';
      this.canvas.style.visibility = 'visible';
    }
  }

  // いまプレビューに見えている絵のキャンバス
  get shownCanvas() {
    return this.display && (this.dofOn() || this.envOn()) ? this.display : this.canvas;
  }

  // 書き出し用: フルサイズ・補助線なし・モーションブラー付きで 1 フレーム描いて PNG の Blob を返す。
  // layers: ['all'] か ['front', 'back']（手前と奥を別々の PNG に）。戻り値は { layer: Blob }
  async exportFrame(frame, layers = ['all']) {
    const step = Math.max(1, Math.round(this.cfg.render.step || 1));
    const samples = step > 1 ? 0 : Math.max(0, Math.round(this.cfg.render.motionBlur));   // コマ打ちならブラーなし
    const shutter = THREE.MathUtils.clamp(this.cfg.render.shutter, 0.01, 1);
    if (this.scale !== 1) this.setScale(1);
    const newCanvas = () => Object.assign(document.createElement('canvas'), { width: this.canvas.width, height: this.canvas.height });
    const accs = {};
    for (const layer of layers) {
      const acc = newCanvas();
      accs[layer] = { acc, ctx: acc.getContext('2d') };
    }
    const out = {};
    if (samples < 2) {
      this.stepTo(this.heldFrame(frame));
      for (const layer of layers) this.drawLayer(frame, layer, accs[layer].ctx);
    } else {
      // フレーム frame-shutter 〜 frame の間を samples 回に分けて描き、平均する
      const work = newCanvas();
      const wctx = work.getContext('2d');
      for (const { ctx } of Object.values(accs)) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 1 / samples;
      }
      this.stepTo(frame - 1);
      const fdt = 1 / this.track.fps;
      let prev = frame - 1;
      for (let k = 0; k < samples; k++) {
        const t = frame - shutter + shutter * (k + 1) / samples;
        this.pose(t);
        this.updateActors((t - prev) * fdt);
        prev = t;
        for (const layer of layers) {
          this.drawLayer(t, layer, wctx);
          accs[layer].ctx.drawImage(work, 0, 0);
        }
      }
      this.frame = frame;
    }
    for (const layer of layers) out[layer] = await canvasToBlob(accs[layer].acc);
    return out;
  }
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG にできませんでした'))), 'image/png'));
}

// ---------------------------------------------------------------------------------------------
// 魚の読み込み
// ---------------------------------------------------------------------------------------------

export async function loadAvailableFish(base = './kit/') {
  const res = await fetch(`${base}available.json`);
  if (!res.ok) throw new Error('kit/available.json がありません。先に python swarm/setup.py を実行してください');
  const list = await res.json();
  const ids = list.map((f) => f.id);
  await loadFish(`${base}fish/`, ids);
  return list;
}
