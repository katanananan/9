/**
 * 知識シリーズ「保存版｜眠っているジュエリーの読み方」の共通テンプレート。
 * 各回はエピソードの JSON（項目・まとめ・ナレーション）と、その回のCG（Visual）だけを用意すればよい。
 */
import React, {useEffect, useState} from 'react';
import {continueRender, delayRender} from 'remotion';
import {clamp01, ease, envelope, prog} from '../lib/anim';
import {C, FONT_EN, FONT_JP} from '../theme';

import '@fontsource/shippori-mincho/400.css';
import '@fontsource/shippori-mincho/500.css';
import '@fontsource/shippori-mincho/600.css';
import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/400-italic.css';

export type Item = {
  key: string;
  start: number;
  end: number;
  narration: string;
  mark?: string;
  markJp?: string;
  markItalic?: boolean;
  icon?: 'flag';
  label: string;
  value?: string;
  sub?: string[];
  note?: string;
};
export type Row = {mark: string; text: string; icon?: 'flag'; jp?: boolean};
export type Episode = {
  id: string;
  series: string;
  no: string;
  theme: string;
  duration: number;
  hook: {start: number; end: number; narration: string; lines: string[]};
  items: Item[];
  summary: {start: number; narration: string; title: string; rows: Row[]; save: string[]; cta: string[]; notes: string[]};
  narration: {id: string; start: number; text: string}[];
};

/** 縦型リールのレイアウト（1080×1920、上約230px・下約370pxはSNSのUIを避ける） */
export const REEL = {header: 232, cgTop: 290, cgH: 820, card: 1130};

export const INK = '#1d1914';
export const SUB = '#4a4238';
export const LNUM: React.CSSProperties = {fontVariantNumeric: 'lining-nums', fontFeatureSettings: '"lnum"'};

/** 文字列中の全文字を含めてフォントを読み込み、揃うまでレンダリングを待つ */
export const useFonts = (ep: Episode, extra = '') => {
  const [handle] = useState(() => delayRender('fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const jp = JSON.stringify(ep) + extra + '保存版まとめ→／＝※「」';
    const loads = [400, 500, 600].map((w) => document.fonts.load(`${w} 40px "Shippori Mincho"`, jp));
    const en = 'Pt900 K18 750 SV925 D0.30 0.30ct 1979.4.8 No.01 01/05 0123456789 % SAY JEWELRY';
    loads.push(document.fonts.load(`500 40px "Cormorant Garamond"`, en));
    loads.push(document.fonts.load(`400 40px "Cormorant Garamond"`, en));
    loads.push(document.fonts.load(`italic 400 40px "Cormorant Garamond"`, en));
    loads.push(document.fonts.load(`italic 500 40px "Cormorant Garamond"`, en));
    Promise.all(loads)
      .then(() => document.fonts.ready)
      .then(() => {
        setReady(true);
        continueRender(handle);
      });
  }, [handle, ep, extra]);
  return ready;
};

/** 日の丸マーク（造幣局の品位証明）の線画アイコン。実際の刻印の形はイメージ */
export const FlagIcon: React.FC<{w: number; color?: string; stroke?: number}> = ({w, color = INK, stroke}) => {
  const h = w * 0.7;
  const sw = stroke ?? Math.max(2, w * 0.05);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{display: 'block'}}>
      <rect x={sw / 2} y={sw / 2} width={w - sw} height={h - sw} fill="none" stroke={color} strokeWidth={sw} />
      <circle cx={w / 2} cy={h / 2} r={h * 0.27} fill={color} />
    </svg>
  );
};

/** 文字の立ち上がり（ふわっと上へ） */
const rise = (t: number, at: number, dur = 0.5) => {
  const k = ease.out(clamp01((t - at) / dur));
  return {opacity: k, transform: `translateY(${(1 - k) * 22}px)`, filter: k < 0.98 ? `blur(${((1 - k) * 6).toFixed(2)}px)` : undefined};
};

export const Header: React.FC<{ep: Episode; t: number; current: number; top?: number; staticView?: boolean}> = ({ep, t, current, top = REEL.header, staticView}) => {
  const k = staticView ? 1 : prog(t, 0.1, 0.7, ease.out);
  return (
    <div style={{position: 'absolute', left: 64, right: 64, top, opacity: k}}>
      <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'baseline'}}>
        <div style={{fontFamily: FONT_JP, fontWeight: 500, fontSize: 28, letterSpacing: '0.08em', color: C.goldDeep}}>{ep.series}</div>
        <div style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 34, letterSpacing: '0.06em', color: C.goldDeep, ...LNUM}}>{ep.no}</div>
      </div>
      <div style={{display: 'flex', gap: 10, marginTop: 14, alignItems: 'center'}}>
        <div style={{flex: 1, height: 1, background: C.goldLine, opacity: 0.6}} />
        {ep.items.map((_, i) => (
          <div
            key={i}
            style={{
              width: 9,
              height: 9,
              borderRadius: 5,
              border: `1.5px solid ${C.goldDeep}`,
              background: i <= current ? C.goldDeep : 'transparent',
              transition: 'none',
            }}
          />
        ))}
      </div>
    </div>
  );
};

/** フック：大きな問いかけ（ナレーションに合わせて1文字ずつ） */
export const HookText: React.FC<{lines: string[]; t: number; start: number; end: number; speak: [number, number]; top: number}> = ({
  lines,
  t,
  start,
  end,
  speak,
  top,
}) => {
  const out = 1 - prog(t, end - 0.35, end, ease.inOutSine);
  if (t > end) return null;
  const total = lines.reduce((s, l) => s + [...l].length, 0);
  let idx = 0;
  return (
    <div style={{position: 'absolute', left: 0, right: 0, top, textAlign: 'center', opacity: out}}>
      {lines.map((line, li) => (
        <div key={li} style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 92, lineHeight: 1.45, letterSpacing: '0.08em', color: INK}}>
          {[...line].map((ch, ci) => {
            const i = idx++;
            const at = Math.max(start, speak[0] - 0.15) + (i / total) * (speak[1] - speak[0]) * 0.85;
            return (
              <span key={ci} style={{display: 'inline-block', ...rise(t, at, 0.45)}}>
                {ch}
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
};

/** 項目カード：刻印（大）／＝ 意味／補足 */
export const ItemCard: React.FC<{item: Item; index: number; total: number; t: number; top: number; staticView?: boolean}> = ({
  item,
  index,
  total,
  t,
  top,
  staticView,
}) => {
  const s = staticView ? -100 : item.start;
  const vis = staticView ? 1 : envelope(t, item.start - 0.05, item.start + 0.15, item.end - 0.3, item.end);
  if (vis <= 0.001) return null;
  const st = (d: number) => (staticView ? {} : rise(t, s + d));
  return (
    <div style={{position: 'absolute', left: 64, right: 64, top, opacity: vis}}>
      <div style={{display: 'flex', alignItems: 'center', gap: 16, ...st(0)}}>
        <div style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 32, letterSpacing: '0.1em', color: C.goldDeep, ...LNUM}}>
          {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
        </div>
        <div style={{flex: 1, height: 1, background: C.goldLine, opacity: 0.5}} />
      </div>
      <div style={{display: 'flex', alignItems: 'center', gap: 28, height: 150, marginTop: 4, ...st(0.08)}}>
        {item.icon === 'flag' && <FlagIcon w={112} />}
        {item.mark && (
          <div
            style={{
              fontFamily: FONT_EN,
              fontWeight: 500,
              fontStyle: item.markItalic ? 'italic' : 'normal',
              fontSize: 132,
              lineHeight: 1,
              letterSpacing: '0.02em',
              color: INK,
              ...LNUM,
            }}
          >
            {item.mark}
          </div>
        )}
        {item.markJp && <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 80, letterSpacing: '0.06em', color: INK}}>{item.markJp}</div>}
      </div>
      <div style={{display: 'flex', alignItems: 'baseline', gap: 18, marginTop: 6, ...st(0.28)}}>
        <span style={{fontFamily: FONT_JP, fontWeight: 500, fontSize: 60, color: C.goldDeep}}>＝</span>
        <span style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: item.value ? 64 : 60, letterSpacing: '0.06em', color: INK}}>{item.label}</span>
        {item.value && <span style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 100, lineHeight: 1, color: C.goldDeep, ...LNUM}}>{item.value}</span>}
      </div>
      {item.sub && (
        <div style={{marginTop: 18, fontFamily: FONT_JP, fontWeight: 500, fontSize: 34, letterSpacing: '0.04em', color: SUB, lineHeight: 1.5, ...LNUM, ...st(0.5)}}>
          {item.sub.length > 1 && item.sub.every((x) => x.includes('＝')) ? (
            <div style={{display: 'flex', flexWrap: 'wrap', columnGap: 26, rowGap: 4}}>
              {item.sub.map((x, i) => (
                <span key={i} style={{whiteSpace: 'nowrap'}}>
                  {i > 0 && <span style={{color: C.goldLine, marginRight: 26}}>／</span>}
                  {x}
                </span>
              ))}
            </div>
          ) : (
            item.sub.map((x, i) => <div key={i}>{x}</div>)
          )}
        </div>
      )}
      {item.note && <div style={{marginTop: 8, fontFamily: FONT_JP, fontWeight: 500, fontSize: 28, color: SUB, ...st(0.6)}}>{item.note}</div>}
    </div>
  );
};

/** まとめ1枚（保存・スクリーンショット用の静止画面） */
export const Summary: React.FC<{ep: Episode; t: number; top: number; rowH: number; staticView?: boolean; showCta?: boolean; notes?: string[]}> = ({
  ep,
  t,
  top,
  rowH,
  staticView,
  showCta = true,
  notes,
}) => {
  const s0 = staticView ? -100 : ep.summary.start;
  const vis = staticView ? 1 : prog(t, s0 - 0.1, s0 + 0.35, ease.inOutSine);
  if (vis <= 0.001) return null;
  const st = (d: number) => (staticView ? {} : rise(t, s0 + d, 0.55));
  const sm = ep.summary;
  return (
    <div style={{position: 'absolute', left: 64, right: 64, top, opacity: vis}}>
      <div style={{display: 'flex', alignItems: 'center', gap: 22, ...st(0)}}>
        <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 70, letterSpacing: '0.08em', color: INK}}>{sm.title}</div>
        <div
          style={{
            fontFamily: FONT_JP,
            fontWeight: 600,
            fontSize: 30,
            letterSpacing: '0.12em',
            color: C.pearl,
            background: C.goldDeep,
            padding: '6px 16px 8px',
            borderRadius: 6,
          }}
        >
          まとめ
        </div>
      </div>
      <div style={{marginTop: 26, borderTop: `1.5px solid ${C.goldLine}`}}>
        {sm.rows.map((r, i) => (
          <div key={i} style={{display: 'flex', alignItems: 'center', height: rowH, borderBottom: `1px solid rgba(184,154,98,0.55)`, ...st(0.12 + i * 0.07)}}>
            <div style={{width: 380, display: 'flex', alignItems: 'center', gap: 16}}>
              {r.icon === 'flag' && <FlagIcon w={58} />}
              <span
                style={{
                  fontFamily: r.jp || r.icon ? FONT_JP : FONT_EN,
                  fontWeight: r.jp || r.icon ? 600 : 500,
                  fontSize: r.jp || r.icon ? 42 : 60,
                  letterSpacing: r.jp ? '0.06em' : '0.02em',
                  color: INK,
                  ...LNUM,
                }}
              >
                {r.mark}
              </span>
            </div>
            <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 44, letterSpacing: '0.05em', color: INK, ...LNUM}}>{r.text}</div>
          </div>
        ))}
      </div>
      <div style={{marginTop: 36, display: 'flex', gap: 20, alignItems: 'flex-start', ...st(0.65)}}>
        <Bookmark />
        <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 44, lineHeight: 1.5, letterSpacing: '0.05em', color: INK}}>
          {sm.save.map((x, i) => (
            <div key={i}>{x}</div>
          ))}
        </div>
      </div>
      {showCta && (
        <div
          style={{
            marginTop: 34,
            background: INK,
            borderRadius: 66,
            padding: '20px 40px 22px',
            textAlign: 'center',
            ...st(0.85),
          }}
        >
          <div style={{fontFamily: FONT_JP, fontWeight: 500, fontSize: 30, letterSpacing: '0.1em', color: C.pearl}}>{sm.cta[0]}</div>
          <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 44, letterSpacing: '0.06em', color: C.goldLight, marginTop: 4}}>{sm.cta[1]}</div>
        </div>
      )}
      <div style={{marginTop: 24, fontFamily: FONT_JP, fontWeight: 500, fontSize: 26, lineHeight: 1.55, color: SUB, ...st(0.95)}}>
        {(notes ?? sm.notes).map((x, i) => (
          <div key={i}>{x}</div>
        ))}
      </div>
    </div>
  );
};

export const Bookmark: React.FC<{size?: number}> = ({size = 46}) => (
  <svg width={size * 0.75} height={size} viewBox="0 0 30 40" style={{marginTop: 10, flex: 'none'}}>
    <path d="M3 2 H27 V37 L15 28 L3 37 Z" fill="none" stroke={C.goldDeep} strokeWidth={2.6} strokeLinejoin="round" />
  </svg>
);

/** CGの窓の中央に出す「読み取り枠」（四隅の金のかぎ括弧） */
export const Finder: React.FC<{t: number; at: number; until: number; cx: number; cy: number; w: number; h: number}> = ({t, at, until, cx, cy, w, h}) => {
  const a = envelope(t, at, at + 0.35, until - 0.3, until);
  if (a <= 0.001) return null;
  const k = ease.out(prog(t, at, at + 0.55));
  const sw = w * (1.12 - 0.12 * k);
  const sh = h * (1.12 - 0.12 * k);
  const L = 34;
  const x0 = cx - sw / 2;
  const y0 = cy - sh / 2;
  const x1 = cx + sw / 2;
  const y1 = cy + sh / 2;
  const d = [
    `M${x0},${y0 + L} V${y0} H${x0 + L}`,
    `M${x1 - L},${y0} H${x1} V${y0 + L}`,
    `M${x1},${y1 - L} V${y1} H${x1 - L}`,
    `M${x0 + L},${y1} H${x0} V${y1 - L}`,
  ].join(' ');
  return (
    <svg width={1080} height={1920} style={{position: 'absolute', left: 0, top: 0, opacity: a, pointerEvents: 'none'}}>
      <path d={d} fill="none" stroke={C.goldDeep} strokeWidth={2.4} />
    </svg>
  );
};

/** パールホワイトの紙の背景 */
export const Paper: React.FC = () => (
  <div
    style={{
      position: 'absolute',
      inset: 0,
      background: `radial-gradient(ellipse 90% 55% at 50% 33%, #FBF9F5 0%, ${C.pearl} 55%, #E8E1D5 100%)`,
    }}
  />
);
