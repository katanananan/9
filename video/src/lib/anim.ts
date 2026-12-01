import {Easing, interpolate} from 'remotion';

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** t を [a,b] で 0→1 に正規化してイージング */
export const prog = (t: number, a: number, b: number, ease: (x: number) => number = (x) => x) =>
  ease(clamp01((t - a) / (b - a)));

export const ease = {
  linear: (x: number) => x,
  inOut: Easing.bezier(0.45, 0, 0.2, 1),
  out: Easing.bezier(0.16, 1, 0.3, 1),
  outSoft: Easing.bezier(0.25, 0.8, 0.35, 1),
  in: Easing.bezier(0.5, 0, 0.75, 0),
  inOutSine: (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * x),
};

/** フェードイン→保持→フェードアウト */
export const envelope = (t: number, inA: number, inB: number, outA: number, outB: number) =>
  Math.min(prog(t, inA, inB, ease.inOutSine), 1 - prog(t, outA, outB, ease.inOutSine));

export const map = (t: number, input: number[], output: number[]) =>
  interpolate(t, input, output, {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

/** 決定論的な擬似乱数（シード付き） */
export const rand = (seed: number) => {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};
