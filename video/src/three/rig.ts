/**
 * カメラ・オブジェクトの時間関数（3Dシーンと2Dスケッチ線の両方がこれを参照する）
 * t は秒。
 */
import * as THREE from 'three';
import {ease, lerp, prog} from '../lib/anim';

export const W = 1080;
export const H = 1920;

// 指輪の寸法（中心線半径 R=1）
export const RING = {
  R: 1,
  oldRadial: 0.058,
  oldAxial: 0.07,
  newRadial: 0.062,
  newAxial: 0.085,
  gemR: 0.31,
  oldGemY: 1.5,
  newGemY: 1.27,
};

type V3 = [number, number, number];
export type RigState = {
  shot: 'drawer' | 'memory' | 'design';
  cam: {pos: V3; target: V3; fov: number};
  ring: {pos: V3; rot: V3};
  drawerZ: number;
  shutterZ: number; // 光を遮る見えない板の端（引き出しが開くほど奥へ）
  gemSpin: number;
  gemTilt: number;
};

const mix3 = (a: V3, b: V3, k: number): V3 => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** 俯角 pitch・方位 yaw・距離 d で target を見るカメラ位置 */
const orbit = (target: V3, d: number, pitch: number, yaw = 0): V3 => [
  target[0] + d * Math.cos(pitch) * Math.sin(yaw),
  target[1] + d * Math.sin(pitch),
  target[2] + d * Math.cos(pitch) * Math.cos(yaw),
];

export function rigAt(t: number): RigState {
  if (t < 4) {
    // ---- S1 引き出し ----
    const open = prog(t, 0.0, 1.1, ease.out);
    const drawerZ = lerp(-0.8, 0, open);
    const shutterZ = lerp(2.2, -3.5, prog(t, 0.0, 1.6, ease.out));
    const push = prog(t, 0, 4, ease.inOutSine);
    const target: V3 = [lerp(0.5, 0.42, push), lerp(2.05, 2.1, push), lerp(0.1, -0.1, push)];
    const d = lerp(18.5, 15.2, push);
    const lift = prog(t, 3.3, 4.0, ease.in);
    return {
      shot: 'drawer',
      cam: {pos: orbit(target, d, lerp(0.7, 0.62, push), lerp(0.2, 0.26, push)), target, fov: 30},
      ring: {pos: [0, 1.05 + lift * 1.1, drawerZ + lift * 0.2], rot: [lift * -0.15, 0.02 + lift * 0.3, 0]},
      drawerZ,
      shutterZ,
      gemSpin: 0,
      gemTilt: 0,
    };
  }
  if (t < 10) {
    // ---- S2 思い出 ----
    if (t < 7) {
      const k = prog(t, 4, 7, ease.inOutSine);
      const rise = prog(t, 4, 5.4, ease.out);
      const target: V3 = [0, 0.45, 0];
      return {
        shot: 'memory',
        cam: {pos: orbit(target, lerp(10.8, 9.4, k), lerp(0.06, 0.12, k), lerp(0.12, -0.05, k)), target, fov: 30},
        ring: {pos: [0, lerp(-0.6, 0, rise), 0], rot: [lerp(-0.12, 0.08, k), lerp(0.95, 0.3, k), lerp(0.05, -0.04, k)]},
        drawerZ: 0,
        shutterZ: 0,
        gemSpin: 0,
        gemTilt: 0,
      };
    }
    // 刻印のマクロ → 正面 → 輪をくぐる
    const k1 = prog(t, 7, 8.7, ease.inOutSine);
    const k2 = prog(t, 8.5, 10, ease.in);
    const closeTarget: V3 = [0.18, -0.92, 0];
    const closePos = orbit(closeTarget, lerp(3.6, 3.0, k1), lerp(0.98, 0.86, k1), lerp(0.42, 0.16, k1));
    const throughTarget: V3 = [0, 0, -6];
    const frontPos: V3 = [0, 0.02, lerp(5.2, -0.9, k2)];
    const camPos = mix3(closePos, frontPos, prog(t, 8.45, 9.55, ease.inOut));
    const camTarget = mix3(closeTarget, throughTarget, prog(t, 8.45, 9.4, ease.inOut));
    return {
      shot: 'memory',
      cam: {pos: camPos, target: camTarget, fov: lerp(30, 34, k2)},
      ring: {pos: [0, 0, 0], rot: [lerp(0.04, 0, k1), lerp(0.22, 0.0, prog(t, 7, 9.2, ease.inOut)), 0]},
      drawerZ: 0,
      shutterZ: 0,
      gemSpin: 0,
      gemTilt: 0,
    };
  }
  // ---- S3 新しいかたちへ ----
  const gemC: V3 = [0, RING.newGemY, 0];
  const ringC: V3 = [0, 0.18, 0];
  const pull = prog(t, 14.4, 16.9, ease.inOut);
  const target = mix3(gemC, ringC, pull);
  const d = lerp(lerp(6.8, 6.0, prog(t, 10, 14.4, ease.inOutSine)), 10.6, pull);
  const hero = prog(t, 16.6, 20, ease.inOutSine);
  const settle = prog(t, 14.2, 15.4, ease.inOut);
  return {
    shot: 'design',
    cam: {pos: orbit(target, d, lerp(0.1, 0.13, pull), 0), target, fov: 30},
    ring: {pos: [0, 0, 0], rot: [lerp(0, 0.1, hero), lerp(0, -0.62, hero), 0]},
    drawerZ: 0,
    shutterZ: 0,
    gemSpin: (1 - settle) * (t - 10) * 0.55 + settle * 2.42,
    gemTilt: lerp(0.55, 0, settle),
  };
}

/** 3D ワールド座標 → 画面ピクセル */
const _cam = new THREE.PerspectiveCamera(30, W / H, 0.01, 200);
export function projector(t: number) {
  const r = rigAt(t);
  _cam.fov = r.cam.fov;
  _cam.aspect = W / H;
  _cam.position.set(...r.cam.pos);
  _cam.up.set(0, 1, 0);
  _cam.lookAt(new THREE.Vector3(...r.cam.target));
  _cam.updateProjectionMatrix();
  _cam.updateMatrixWorld(true);
  const ringM = new THREE.Matrix4().compose(
    new THREE.Vector3(...r.ring.pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...r.ring.rot)),
    new THREE.Vector3(1, 1, 1),
  );
  const v = new THREE.Vector3();
  /** リングローカル座標の点を画面座標へ */
  const ringToScreen = (x: number, y: number, z: number) => {
    v.set(x, y, z).applyMatrix4(ringM).project(_cam);
    return {x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H, z: v.z};
  };
  /** ワールド距離 len が、ワールド点 p 付近で何pxになるか */
  const pxPerUnit = (x: number, y: number, z: number) => {
    const a = ringToScreen(x, y, z);
    const b = ringToScreen(x + 0.1, y, z);
    return Math.hypot(b.x - a.x, b.y - a.y) / 0.1;
  };
  return {rig: r, ringToScreen, pxPerUnit};
}
