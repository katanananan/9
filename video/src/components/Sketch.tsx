import React from 'react';
import {AbsoluteFill} from 'remotion';
import {ease, envelope, prog, rand} from '../lib/anim';
import {RING, projector} from '../three/rig';
import {C, FONT_EN, FONT_JP} from '../theme';

type Pt = {x: number; y: number};

const pathOf = (pts: Pt[], closed = false) =>
  pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') + (closed ? ' Z' : '');
const lengthOf = (pts: Pt[]) => pts.reduce((s, p, i) => (i === 0 ? 0 : s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y)), 0);

/** 描かれていく線（stroke-dashoffset） */
const Stroke: React.FC<{pts: Pt[]; k: number; w?: number; color?: string; opacity?: number; dash?: string; closed?: boolean}> = ({
  pts,
  k,
  w = 1.6,
  color = C.goldLine,
  opacity = 1,
  dash,
  closed,
}) => {
  if (k <= 0 || opacity <= 0) return null;
  const len = lengthOf(pts) + (closed ? 0 : 0);
  return (
    <path
      d={pathOf(pts, closed)}
      fill="none"
      stroke={color}
      strokeWidth={w}
      strokeLinecap="round"
      opacity={opacity}
      strokeDasharray={dash ?? `${len} ${len}`}
      strokeDashoffset={dash ? undefined : len * (1 - k)}
      style={dash ? {clipPath: undefined} : undefined}
    />
  );
};

const circlePts = (c: Pt, r: number, a0 = -Math.PI / 2, n = 120, ry = r): Pt[] =>
  Array.from({length: n + 1}, (_, i) => {
    const a = a0 + (i / n) * Math.PI * 2;
    return {x: c.x + r * Math.cos(a), y: c.y + ry * Math.sin(a)};
  });

const jitter = (pts: Pt[], amt: number, seed: number): Pt[] =>
  pts.map((p, i) => ({x: p.x + (rand(seed + i * 0.37) - 0.5) * amt, y: p.y + (rand(seed + 50 + i * 0.41) - 0.5) * amt}));

/**
 * S3：宝石を中心にデザイン画の線が引かれ、新しい指輪のかたちになる。
 * 線はすべて3Dカメラと同じ投影で計算しているので、CGの指輪と正確に重なる。
 */
export const Sketch: React.FC<{t: number}> = ({t}) => {
  if (t < 10.2 || t > 18.2) return null;
  const {ringToScreen, pxPerUnit} = projector(t);
  const G = ringToScreen(0, RING.newGemY, 0);
  const gpx = RING.gemR * pxPerUnit(0, RING.newGemY, 0);
  const all = 1 - prog(t, 16.6, 17.8, ease.inOutSine);

  // 十字の基準線
  const crossK = prog(t, 10.45, 11.4, ease.out);
  const L = 470;
  const guides = envelope(t, 10.4, 10.6, 14.9, 15.8);
  // 同心円
  const c1 = prog(t, 10.75, 11.7, ease.inOut);
  const c2 = prog(t, 11.0, 12.0, ease.inOut);
  const c3 = prog(t, 11.3, 12.4, ease.inOut);
  // 腕（バンド）の線：上から左右へ
  const R = RING.R;
  const bandSide = (rad: number, side: 1 | -1) =>
    Array.from({length: 91}, (_, i) => {
      const th = Math.PI / 2 + side * (i / 90) * Math.PI;
      return ringToScreen(rad * Math.cos(th), rad * Math.sin(th), 0);
    });
  const bandK = prog(t, 12.1, 14.7, ease.inOut);
  const bandOp = 1 - prog(t, 16.2, 17.4, ease.inOutSine);
  const outer = R + RING.newRadial;
  const inner = R - RING.newRadial * 0.75;
  // 石座（ベゼル）の輪郭
  const bezelK = prog(t, 11.9, 12.9, ease.inOut);
  const bz = RING.gemR * 1.12;
  const bezelPts = [
    ringToScreen(-bz, RING.newGemY + 0.06, 0),
    ringToScreen(-bz * 0.98, RING.newGemY - 0.1, 0),
    ringToScreen(-bz * 0.6, RING.newGemY - 0.3, 0),
    ringToScreen(bz * 0.6, RING.newGemY - 0.3, 0),
    ringToScreen(bz * 0.98, RING.newGemY - 0.1, 0),
    ringToScreen(bz, RING.newGemY + 0.06, 0),
  ];
  // 寸法線
  const dimK = prog(t, 12.6, 13.4, ease.out);
  const dimY = G.y - gpx * 2.05;
  const notes = envelope(t, 13.0, 13.8, 15.4, 16.3);

  const gold = C.goldLine;
  return (
    <AbsoluteFill style={{pointerEvents: 'none', opacity: all}}>
      <svg width={1080} height={1920} style={{position: 'absolute', inset: 0}}>
        <g opacity={guides * 0.75}>
          <Stroke pts={[{x: G.x, y: G.y}, {x: G.x - L, y: G.y}]} k={crossK} w={1} />
          <Stroke pts={[{x: G.x, y: G.y}, {x: G.x + L, y: G.y}]} k={crossK} w={1} />
          <Stroke pts={[{x: G.x, y: G.y}, {x: G.x, y: G.y - L * 1.1}]} k={crossK} w={1} />
          <Stroke pts={[{x: G.x, y: G.y}, {x: G.x, y: G.y + L * 1.5}]} k={crossK} w={1} />
          <Stroke pts={circlePts(G, gpx * 1.18)} k={c1} w={1.4} closed />
          <Stroke pts={circlePts(G, gpx * 1.55, Math.PI / 2)} k={c2} w={1} />
          <Stroke pts={jitter(circlePts(G, gpx * 2.35, 0, 160), 1.2, 3)} k={c3} w={0.8} opacity={0.7} />
          {/* 45度の補助線 */}
          <Stroke pts={[{x: G.x - gpx * 2.4, y: G.y - gpx * 2.4}, {x: G.x + gpx * 2.4, y: G.y + gpx * 2.4}]} k={c3} w={0.7} opacity={0.5} />
          <Stroke pts={[{x: G.x + gpx * 2.4, y: G.y - gpx * 2.4}, {x: G.x - gpx * 2.4, y: G.y + gpx * 2.4}]} k={c3} w={0.7} opacity={0.5} />
        </g>
        {/* 石座 */}
        <g opacity={(1 - prog(t, 15.0, 15.9)) * 0.95}>
          <Stroke pts={jitter(bezelPts, 2.2, 9)} k={bezelK} w={0.9} opacity={0.45} />
          <Stroke pts={bezelPts} k={bezelK} w={1.8} />
        </g>
        {/* 腕：ラフ線 → 清書線 */}
        <g opacity={bandOp}>
          {([1, -1] as const).map((side) => (
            <g key={side}>
              <Stroke pts={jitter(bandSide(outer + 0.02, side), 2.6, 20 + side)} k={prog(t, 11.9, 14.2, ease.inOut)} w={0.9} opacity={0.4} />
              <Stroke pts={bandSide(outer, side)} k={bandK} w={2} color={gold} />
              <Stroke pts={bandSide(inner, side)} k={prog(t, 12.4, 14.9, ease.inOut)} w={1.3} color={gold} opacity={0.8} />
            </g>
          ))}
        </g>
        {/* 寸法線 */}
        <g opacity={notes}>
          <Stroke pts={[{x: G.x - gpx, y: dimY}, {x: G.x + gpx, y: dimY}]} k={dimK} w={1} />
          <Stroke pts={[{x: G.x - gpx, y: dimY - 12}, {x: G.x - gpx, y: dimY + 12}]} k={dimK} w={1} />
          <Stroke pts={[{x: G.x + gpx, y: dimY - 12}, {x: G.x + gpx, y: dimY + 12}]} k={dimK} w={1} />
          <Stroke pts={[{x: G.x - gpx, y: dimY + 14}, {x: G.x - gpx, y: G.y}]} k={dimK} w={0.6} dash="4 6" />
          <Stroke pts={[{x: G.x + gpx, y: dimY + 14}, {x: G.x + gpx, y: G.y}]} k={dimK} w={0.6} dash="4 6" />
        </g>
      </svg>
      {/* 注記 */}
      <div style={{position: 'absolute', left: G.x - 160, width: 320, top: dimY - 58, textAlign: 'center', opacity: notes, fontFamily: FONT_EN, fontStyle: 'italic', fontSize: 34, color: C.goldDeep, letterSpacing: '0.06em'}}>
        φ 5.2 mm
      </div>
      <Annotation x={G.x - gpx * 1.25} y={G.y + gpx * 0.25} side="left" en="Bezel setting" jp="覆輪留め" opacity={notes} delay={prog(t, 13.2, 13.9, ease.out)} />
      <Annotation x={G.x + gpx * 1.35} y={G.y + gpx * 1.25} side="right" en="K18 Pale Gold" jp="淡いゴールドの地金" opacity={notes} delay={prog(t, 13.5, 14.2, ease.out)} />
    </AbsoluteFill>
  );
};

const Annotation: React.FC<{x: number; y: number; side: 'left' | 'right'; en: string; jp: string; opacity: number; delay: number}> = ({x, y, side, en, jp, opacity, delay}) => {
  // 引き出し線は画面端の余白（40px）まで伸び、注記はその下に端揃えで置く（はみ出さない）
  const dir = side === 'left' ? -1 : 1;
  const ex = x + dir * 70 * delay;
  const ey = y + 60 * delay;
  const edge = side === 'left' ? 40 : 1040;
  const hx = ex + (edge - ex) * delay;
  return (
    <>
      <svg width={1080} height={1920} style={{position: 'absolute', inset: 0, opacity}}>
        <circle cx={x} cy={y} r={3.5} fill={C.goldLine} />
        <path d={`M${x},${y} L${ex},${ey} L${hx},${ey}`} stroke={C.goldLine} strokeWidth={1} fill="none" />
      </svg>
      <div
        style={{
          position: 'absolute',
          top: ey + 8,
          left: side === 'left' ? 40 : undefined,
          right: side === 'right' ? 40 : undefined,
          textAlign: side === 'left' ? 'left' : 'right',
          opacity: opacity * delay,
          color: C.goldDeep,
          lineHeight: 1.3,
          whiteSpace: 'nowrap',
        }}
      >
        <div style={{fontFamily: FONT_EN, fontStyle: 'italic', fontSize: 30, letterSpacing: '0.04em'}}>{en}</div>
        <div style={{fontFamily: FONT_JP, fontSize: 23, letterSpacing: '0.12em', color: C.muted}}>{jp}</div>
      </div>
    </>
  );
};
