import React from 'react';
import {AbsoluteFill, Img, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {ease, envelope, map, prog, rand} from '../lib/anim';

/** フィルムグレイン（ノイズタイルの位置を毎フレームずらして動かす） */
export const Grain: React.FC<{opacity: number}> = ({opacity}) => {
  const frame = useCurrentFrame();
  const ox = Math.floor(rand(frame) * 400);
  const oy = Math.floor(rand(frame + 99) * 400);
  return (
    <AbsoluteFill
      style={{
        backgroundImage: `url(${staticFile('fx/grain.png')})`,
        backgroundSize: '512px 512px',
        backgroundPosition: `${ox}px ${oy}px`,
        mixBlendMode: 'overlay',
        opacity,
        pointerEvents: 'none',
      }}
    />
  );
};

export const Vignette: React.FC<{strength: number; color?: string}> = ({strength, color = '0,0,0'}) => (
  <AbsoluteFill
    style={{
      background: `radial-gradient(ellipse 78% 62% at 50% 46%, rgba(${color},0) 55%, rgba(${color},${strength}) 100%)`,
      pointerEvents: 'none',
    }}
  />
);

/** 光の中を漂う埃（引き出しのシーン） */
export const Dust: React.FC<{opacity: number; count?: number; seed?: number; warm?: boolean}> = ({opacity, count = 46, seed = 1, warm = true}) => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  if (opacity <= 0.001) return null;
  return (
    <AbsoluteFill style={{pointerEvents: 'none', opacity}}>
      {Array.from({length: count}).map((_, i) => {
        const s = seed * 1000 + i;
        const size = 2 + rand(s) * 5;
        const depth = rand(s + 1);
        const x = rand(s + 2) * width + Math.sin(frame / (60 + rand(s + 3) * 50) + i) * 22 * depth;
        const y = ((rand(s + 4) * height - frame * (0.25 + depth * 0.6)) % height + height) % height;
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(frame / (18 + rand(s + 5) * 30) + i));
        const blur = depth < 0.3 ? 2.5 : 0;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: x,
              top: y,
              width: size * (1 + (1 - depth) * 1.5),
              height: size * (1 + (1 - depth) * 1.5),
              borderRadius: '50%',
              background: warm ? 'radial-gradient(circle, rgba(255,240,215,0.95) 0%, rgba(255,230,190,0) 70%)' : 'radial-gradient(circle, rgba(255,255,255,0.9) 0%, rgba(255,255,255,0) 70%)',
              opacity: tw * (0.25 + depth * 0.75),
              filter: blur ? `blur(${blur}px)` : undefined,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

const BOKEH_COLORS = ['232,206,160', '246,232,206', '222,190,140', '240,214,200', '250,240,226', '214,182,138'];

/** 思い出のシーンの玉ボケ（円形絞りのような縁の明るいディスク） */
export const Bokeh: React.FC<{opacity: number; t: number}> = ({opacity, t}) => {
  const {width, height} = useVideoConfig();
  if (opacity <= 0.001) return null;
  return (
    <AbsoluteFill style={{pointerEvents: 'none', opacity, mixBlendMode: 'screen'}}>
      {Array.from({length: 18}).map((_, i) => {
        const r = 50 + rand(i + 3) * 170;
        const x = rand(i + 11) * width + Math.sin(t * 0.35 + i) * 40 - (t - 4) * (8 + rand(i) * 20);
        const y = rand(i + 21) * height * 0.95 + Math.cos(t * 0.3 + i * 1.7) * 30;
        const col = BOKEH_COLORS[i % BOKEH_COLORS.length];
        const a = 0.12 + rand(i + 31) * 0.3;
        const pulse = 0.75 + 0.25 * Math.sin(t * 1.1 + i * 2.3);
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: x - r,
              top: y - r,
              width: r * 2,
              height: r * 2,
              borderRadius: '50%',
              background: `radial-gradient(circle, rgba(${col},${a * 0.55 * pulse}) 0%, rgba(${col},${a * 0.7 * pulse}) 78%, rgba(${col},${a * pulse}) 88%, rgba(${col},0) 100%)`,
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

/** 斜めに流れる暖かい光漏れ */
export const LightLeak: React.FC<{t: number; from: number; to: number; strength?: number}> = ({t, from, to, strength = 0.5}) => {
  const k = prog(t, from, to, ease.inOutSine);
  const a = envelope(t, from, from + (to - from) * 0.3, from + (to - from) * 0.6, to) * strength;
  if (a <= 0.001) return null;
  const x = map(k, [0, 1], [120, -40]);
  return (
    <AbsoluteFill
      style={{
        pointerEvents: 'none',
        mixBlendMode: 'screen',
        opacity: a,
        background: `radial-gradient(ellipse 60% 45% at ${x}% 30%, rgba(255,214,160,0.75) 0%, rgba(240,170,120,0.35) 35%, rgba(200,120,110,0) 70%)`,
      }}
    />
  );
};

/** 4方向に伸びる光芒（宝石のきらめき） */
export const Glint: React.FC<{x: number; y: number; t: number; at: number; size?: number; dur?: number; rot?: number}> = ({
  x,
  y,
  t,
  at,
  size = 220,
  dur = 0.75,
  rot = 12,
}) => {
  const k = (t - at) / dur;
  if (k < 0 || k > 1) return null;
  const a = Math.sin(Math.PI * k) ** 1.4;
  const s = 0.4 + 0.6 * Math.sin((Math.PI / 2) * Math.min(1, k * 1.8));
  const ray = (angle: number, len: number, w: number) => (
    <div
      style={{
        position: 'absolute',
        left: -len / 2,
        top: -w / 2,
        width: len,
        height: w,
        transform: `rotate(${angle}deg)`,
        background: 'linear-gradient(90deg, rgba(255,250,240,0) 0%, rgba(255,250,240,0.95) 50%, rgba(255,250,240,0) 100%)',
        borderRadius: w,
      }}
    />
  );
  return (
    <div style={{position: 'absolute', left: x, top: y, transform: `scale(${s}) rotate(${rot + k * 18}deg)`, opacity: a, mixBlendMode: 'screen', pointerEvents: 'none'}}>
      {ray(0, size * 1.6, 3.2)}
      {ray(90, size * 1.1, 2.6)}
      {ray(45, size * 0.55, 1.6)}
      {ray(-45, size * 0.55, 1.6)}
      <div
        style={{
          position: 'absolute',
          left: -size * 0.16,
          top: -size * 0.16,
          width: size * 0.32,
          height: size * 0.32,
          borderRadius: '50%',
          background: 'radial-gradient(circle, rgba(255,255,255,1) 0%, rgba(255,240,215,0.5) 30%, rgba(255,230,200,0) 70%)',
        }}
      />
    </div>
  );
};

export const Flash: React.FC<{opacity: number; color?: string}> = ({opacity, color = '#FBF8F2'}) =>
  opacity > 0.001 ? <AbsoluteFill style={{background: color, opacity, pointerEvents: 'none'}} /> : null;

export const SmallNote: React.FC<{text: string; opacity: number; dark?: boolean; style?: React.CSSProperties}> = ({text, opacity, dark, style}) =>
  opacity > 0.001 ? (
    <div
      style={{
        position: 'absolute',
        left: 64,
        top: 1530,
        fontFamily: "'Shippori Mincho', serif",
        fontSize: 30,
        fontWeight: 500,
        letterSpacing: '0.08em',
        color: dark ? 'rgba(40,34,28,0.85)' : 'rgba(243,239,232,0.88)',
        textShadow: dark ? undefined : '0 0 10px rgba(0,0,0,0.8)',
        opacity,
        ...style,
      }}
    >
      {text}
    </div>
  ) : null;

export {Img};
