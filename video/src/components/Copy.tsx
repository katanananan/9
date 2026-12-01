import React from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
import timing from '../narration-timing.json';
import {clamp01, ease, prog} from '../lib/anim';
import {FONT_JP} from '../theme';

type Timing = {id: string; text: string; start: number; end: number};
const T = timing as Timing[];

/**
 * ナレーションに同期して1文字ずつ現れるコピー（字幕を兼ねる）。
 * 縦書き＝過去・記憶、横書き＝今・新しいかたち、という書字方向の変化も演出の一部。
 */
export const Copy: React.FC<{
  id: string;
  lines: string[];
  vertical?: boolean;
  style?: React.CSSProperties;
  fontSize?: number;
  color?: string;
  glow?: string;
  /** 表示を消し始める/消し終える秒 */
  out: [number, number];
  letterSpacing?: string;
  lineGap?: number;
  weight?: number;
  align?: 'left' | 'center' | 'right';
}> = ({id, lines, vertical, style, fontSize = 58, color = '#F3EFE8', glow, out, letterSpacing = '0.16em', lineGap = 1.95, weight = 500, align = 'center'}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const t = frame / fps;
  const tm = T.find((x) => x.id === id)!;
  const total = lines.reduce((s, l) => s + [...l].length, 0);
  const speak = tm.end - tm.start;
  const fadeOut = 1 - prog(t, out[0], out[1], ease.inOutSine);
  if (t < tm.start - 0.5 || fadeOut <= 0) return null;
  let idx = 0;
  return (
    <div
      style={{
        position: 'absolute',
        writingMode: vertical ? 'vertical-rl' : 'horizontal-tb',
        textOrientation: 'mixed',
        fontFamily: FONT_JP,
        fontWeight: weight,
        fontSize,
        lineHeight: lineGap,
        letterSpacing,
        color,
        textAlign: align,
        whiteSpace: 'pre',
        fontFeatureSettings: vertical ? '"vert", "vpal"' : '"palt"',
        opacity: fadeOut,
        ...style,
      }}
    >
      {lines.map((line, li) => (
        <div key={li}>
          {[...line].map((ch, ci) => {
            const i = idx++;
            const at = tm.start - 0.12 + (i / total) * speak * 0.92;
            const k = clamp01((t - at) / 0.55);
            const e = ease.out(k);
            const blur = (1 - e) * 7;
            const shift = (1 - e) * 14;
            return (
              <span
                key={ci}
                style={{
                  display: 'inline-block',
                  opacity: e,
                  filter: blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : undefined,
                  transform: vertical ? `translateY(${-shift}px)` : `translateY(${shift}px)`,
                  textShadow: glow,
                }}
              >
                {ch}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};

export const narrationTiming = T;
