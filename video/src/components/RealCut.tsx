import React from 'react';
import {AbsoluteFill, Img, staticFile} from 'remotion';
import {ease, lerp, prog} from '../lib/anim';

/**
 * 実写の指輪（切り抜きPNG）を新しい背景・構図・光で再構成するレイヤー。
 * - 指輪そのもの（形・石・色）は加工しない。動かすのは位置・大きさ・回転と「光」だけ。
 * - 別角度が必要なときは実際の別アングル素材を使う（パースの捏造はしない）。
 */
export type Pose = {x: number; y: number; scale: number; rot?: number};
export type CutConfig = {
  /** 指輪の切り抜き（透過PNG, 元素材から書き出したもの） public/ からのパス */
  file: string;
  /** 新しい背景（AI生成画像など）。null の場合は CG/グラフィック背景をそのまま使う */
  bg?: string | null;
  /** 区間の開始/終了時のポーズ（中心座標px・倍率・回転deg） */
  from: Pose;
  to: Pose;
  /** 光が指輪の上を横切るタイミング（秒） */
  sweeps?: number[];
  /** 接地影（引き出しのシーンなど） */
  contactShadow?: boolean;
  /** 素材の元サイズ（px）。未指定なら 1000 */
  width?: number;
  height?: number;
};

export const RealCut: React.FC<{cfg: CutConfig; t: number; start: number; end: number; tone?: 'dark' | 'light'}> = ({cfg, t, start, end, tone = 'dark'}) => {
  if (t < start || t >= end) return null;
  const k = prog(t, start, end, ease.inOutSine);
  const p: Pose = {
    x: lerp(cfg.from.x, cfg.to.x, k),
    y: lerp(cfg.from.y, cfg.to.y, k),
    scale: lerp(cfg.from.scale, cfg.to.scale, k),
    rot: lerp(cfg.from.rot ?? 0, cfg.to.rot ?? 0, k),
  };
  const w = cfg.width ?? 1000;
  const h = cfg.height ?? 1000;
  const src = staticFile(cfg.file);
  const fadeIn = prog(t, start, start + 0.35);
  return (
    <AbsoluteFill style={{opacity: fadeIn}}>
      {cfg.bg && <Img src={staticFile(cfg.bg)} style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${lerp(1.06, 1, k)})`}} />}
      <div
        style={{
          position: 'absolute',
          left: p.x - w / 2,
          top: p.y - h / 2,
          width: w,
          height: h,
          transform: `scale(${p.scale}) rotate(${p.rot}deg)`,
        }}
      >
        {cfg.contactShadow && (
          <div
            style={{
              position: 'absolute',
              left: w * 0.18,
              right: w * 0.18,
              bottom: h * 0.02,
              height: h * 0.1,
              borderRadius: '50%',
              background: 'radial-gradient(ellipse, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 70%)',
              filter: 'blur(6px)',
            }}
          />
        )}
        <Img
          src={src}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            filter: tone === 'dark' ? 'drop-shadow(0 18px 30px rgba(0,0,0,0.45))' : 'drop-shadow(0 22px 36px rgba(90,70,40,0.22))',
          }}
        />
        {/* 指輪の形に沿って走る光（切り抜きのアルファでマスク） */}
        {(cfg.sweeps ?? []).map((s) => {
          const sk = prog(t, s - 0.45, s + 0.45, ease.inOut);
          if (sk <= 0 || sk >= 1) return null;
          return (
            <div
              key={s}
              style={{
                position: 'absolute',
                inset: 0,
                WebkitMaskImage: `url(${src})`,
                WebkitMaskSize: 'contain',
                WebkitMaskRepeat: 'no-repeat',
                WebkitMaskPosition: 'center',
                maskImage: `url(${src})`,
                maskSize: 'contain',
                maskRepeat: 'no-repeat',
                maskPosition: 'center',
                background: `linear-gradient(115deg, rgba(255,250,240,0) ${sk * 160 - 50}%, rgba(255,248,232,0.9) ${sk * 160 - 30}%, rgba(255,250,240,0) ${sk * 160 - 10}%)`,
                mixBlendMode: 'screen',
              }}
            />
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
