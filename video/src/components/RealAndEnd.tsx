import React from 'react';
import {AbsoluteFill, Img, OffthreadVideo, staticFile} from 'remotion';
import {ASSETS, RealSlot} from '../assets';
import {ease, envelope, lerp, map, prog} from '../lib/anim';
import {C, FONT_EN, FONT_JP} from '../theme';

// S4 の写真フレーム（4:5）
export const FRAME = {x: 140, y: 290, w: 800, h: 1000};
// S5 のロゴを囲む円
export const SEAL = {cx: 540, cy: 560, r: 150};
// 実写パート（3枚×1.8秒）とエンドカードの開始
export const REAL = {start: 20.0, slot: 1.8, end: 25.4};
export const END_START = 25.4;

const isVideo = (f: string) => /\.(mp4|mov|webm)$/i.test(f);

/** 実写素材 1 枚（未入稿時は差し替え枠を表示） */
const Slot: React.FC<{slot: RealSlot; index: number; k: number}> = ({slot, index, k}) => {
  const scale = lerp(1.075, 1.0, ease.outSoft(k));
  const pan = lerp(-14, 10, k);
  if (slot.cut && slot.bg) {
    // 背景を差し替えて「新しく撮影した」印象に再構成（被写体そのものは加工しない）
    return (
      <div style={{width: '100%', height: '100%', position: 'relative', overflow: 'hidden'}}>
        <Img src={staticFile(slot.bg)} style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${scale * 1.02})`}} />
        <Img
          src={staticFile(slot.cut)}
          style={{position: 'absolute', inset: '8%', width: '84%', height: '84%', objectFit: 'contain', transform: `scale(${scale}) translateY(${pan * 0.6}px)`, filter: 'drop-shadow(0 20px 30px rgba(60,45,25,0.28))'}}
        />
      </div>
    );
  }
  if (slot.file) {
    const src = staticFile(slot.file);
    const st: React.CSSProperties = {width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${scale}) translateY(${pan}px)`};
    return isVideo(slot.file) ? <OffthreadVideo src={src} muted style={st} /> : <Img src={src} style={st} />;
  }
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        transform: `scale(${scale})`,
        background: `linear-gradient(160deg, #EEE9E1 0%, #E2DBCF 55%, #D8CFC1 100%)`,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        textAlign: 'center',
        color: C.inkSoft,
      }}
    >
      <div style={{fontFamily: FONT_EN, fontSize: 30, letterSpacing: '0.42em', color: C.goldDeep}}>REAL PHOTO {String(index + 1).padStart(2, '0')}</div>
      <div style={{width: 60, height: 1, background: C.goldLine, margin: '30px 0'}} />
      <div style={{fontFamily: FONT_JP, fontSize: 40, letterSpacing: '0.16em', fontWeight: 500}}>実写素材 差し替え枠</div>
      <div style={{fontFamily: FONT_JP, fontSize: 28, letterSpacing: '0.08em', marginTop: 26, lineHeight: 1.7, color: C.muted, maxWidth: 620}}>{slot.need}</div>
      <div style={{fontFamily: FONT_JP, fontSize: 21, letterSpacing: '0.06em', marginTop: 40, lineHeight: 1.8, color: '#8a8073'}}>
        SAY JEWELRY 提供の写真・動画を配置
        <br />
        4:5（1080×1350px 以上）推奨
      </div>
    </div>
  );
};

export const RealPhotos: React.FC<{t: number}> = ({t}) => {
  if (t < 19.9 || t > REAL.end + 0.2) return null;
  const slots = ASSETS.real;
  const per = slots.map((_, i) => REAL.start + i * REAL.slot);
  const vis = envelope(t, 19.95, 20.35, REAL.end - 0.4, REAL.end);
  const fadeOf = (i: number) => {
    const a = per[i];
    const fin = i === 0 ? 1 : prog(t, a - 0.15, a + 0.25, ease.inOutSine);
    const fout = i === slots.length - 1 ? 1 : 1 - prog(t, a + REAL.slot - 0.15, a + REAL.slot + 0.25, ease.inOutSine);
    return Math.min(fin, fout);
  };
  return (
    <AbsoluteFill style={{opacity: vis}}>
      <div style={{position: 'absolute', left: FRAME.x, top: FRAME.y, width: FRAME.w, height: FRAME.h, overflow: 'hidden', background: C.pearlDeep}}>
        {slots.map((s, i) => {
          const opacity = fadeOf(i);
          if (opacity <= 0.001) return null;
          return (
            <AbsoluteFill key={i} style={{opacity}}>
              <Slot slot={s} index={i} k={prog(t, per[i] - 0.2, per[i] + REAL.slot + 0.3)} />
            </AbsoluteFill>
          );
        })}
        {/* 切り替え時の光のスイープ */}
        {per.slice(1).map((a) => {
          const k = prog(t, a - 0.35, a + 0.45, ease.inOut);
          if (k <= 0 || k >= 1) return null;
          return (
            <div
              key={a}
              style={{
                position: 'absolute',
                inset: 0,
                background: `linear-gradient(115deg, rgba(255,250,240,0) ${k * 140 - 40}%, rgba(255,248,235,0.85) ${k * 140 - 20}%, rgba(255,250,240,0) ${k * 140}%)`,
                mixBlendMode: 'screen',
              }}
            />
          );
        })}
      </div>
      {/* キャプション */}
      {slots.map((s, i) => {
        const a = per[i];
        const o = Math.min(prog(t, a + 0.1, a + 0.45), i === slots.length - 1 ? 1 : 1 - prog(t, a + REAL.slot - 0.2, a + REAL.slot));
        if (o <= 0) return null;
        return (
          <div key={i} style={{position: 'absolute', left: FRAME.x, top: FRAME.y + FRAME.h + 24, width: FRAME.w, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', opacity: o}}>
            <div style={{fontFamily: FONT_EN, fontSize: 28, letterSpacing: '0.26em', color: C.goldDeep}}>
              {String(i + 1).padStart(2, '0')} — {s.en}
              <span style={{fontFamily: FONT_JP, fontSize: 25, letterSpacing: '0.1em', color: C.inkSoft, marginLeft: 14}}>{s.jp}</span>
            </div>
            <div style={{fontFamily: FONT_JP, fontSize: 24, letterSpacing: '0.08em', color: C.inkSoft}}>{s.file || s.cut ? 'SAY JEWELRY 実物写真' : '※実写差し替え予定'}</div>
          </div>
        );
      })}
    </AbsoluteFill>
  );
};

/** S3→S4 円→フレーム、S4→エンドカード フレーム→円 の金の細線 */
export const FrameMorph: React.FC<{t: number; ringBox: {cx: number; cy: number; r: number}}> = ({t, ringBox}) => {
  if (t < 19.3) return null;
  const outA = REAL.end - 0.45;
  let cx: number, cy: number, w: number, h: number, rx: number, sw: number;
  if (t < outA) {
    const k = prog(t, 19.35, 20.15, ease.inOut);
    cx = lerp(ringBox.cx, FRAME.x + FRAME.w / 2, k);
    cy = lerp(ringBox.cy, FRAME.y + FRAME.h / 2, k);
    w = lerp(ringBox.r * 2, FRAME.w + 36, k);
    h = lerp(ringBox.r * 2, FRAME.h + 36, k);
    rx = lerp(ringBox.r, 2, Math.pow(k, 0.6));
    sw = lerp(2.2, 1.2, k);
  } else {
    const k = prog(t, outA, REAL.end + 0.45, ease.inOut);
    cx = lerp(FRAME.x + FRAME.w / 2, SEAL.cx, k);
    cy = lerp(FRAME.y + FRAME.h / 2, SEAL.cy, k);
    w = lerp(FRAME.w + 36, SEAL.r * 2, k);
    h = lerp(FRAME.h + 36, SEAL.r * 2, k);
    rx = lerp(2, SEAL.r, Math.pow(k, 1.6));
    sw = lerp(1.2, 1.5, k);
  }
  const op = prog(t, 19.3, 19.5);
  const draw = prog(t, 19.3, 19.9, ease.out);
  const per = 2 * (w + h);
  return (
    <svg width={1080} height={1920} style={{position: 'absolute', inset: 0, pointerEvents: 'none', opacity: op}}>
      <rect
        x={cx - w / 2}
        y={cy - h / 2}
        width={w}
        height={h}
        rx={Math.min(rx, w / 2)}
        ry={Math.min(rx, h / 2)}
        fill="none"
        stroke={C.goldLine}
        strokeWidth={sw}
        strokeDasharray={`${per} ${per}`}
        strokeDashoffset={per * (1 - draw)}
      />
    </svg>
  );
};

/**
 * エンドカード（投稿戦略 第4章の文面どおり）
 *   思い出を、もう一度身につける。
 *   まずは写真で、概算を見てみませんか（ナレーション同期・SayRemake側で表示）
 *   プロフィールの「AI見積もり」から  ← 最も大きく
 *   眠っているジュエリーの写真で／リメイクの概算の価格帯を確認できます
 *   ※正式なお見積りは担当者確認のうえご案内します
 *   SAY JEWELRY｜東京・御徒町の工房
 * LINE・電話番号・料金・納期は載せない。
 */
export const EndCard: React.FC<{t: number}> = ({t}) => {
  if (t < END_START - 0.1) return null;
  const titleK = prog(t, END_START + 0.1, END_START + 0.8, ease.out);
  const logoK = prog(t, END_START + 0.35, END_START + 1.2, ease.out);
  const pillK = prog(t, 26.9, 27.5, ease.out);
  const infoK = prog(t, 27.5, 28.1, ease.out);
  const noteK = prog(t, 27.8, 28.4, ease.out);
  const ang = -Math.PI / 2 + prog(t, END_START + 0.6, 30, ease.inOutSine) * Math.PI * 2 * 0.9;
  const dot = envelope(t, END_START + 0.6, END_START + 1.1, 29.2, 29.9);
  const rise = (k: number) => ({opacity: k, transform: `translateY(${(1 - k) * 16}px)`});
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{background: `radial-gradient(circle at ${SEAL.cx}px ${SEAL.cy}px, rgba(236,216,170,${0.42 * logoK}) 0%, rgba(236,216,170,0) 30%)`}} />
      {/* タイトル */}
      <div style={{position: 'absolute', left: 0, right: 0, top: 250, textAlign: 'center', fontFamily: FONT_JP, fontWeight: 500, fontSize: 50, letterSpacing: '0.14em', marginRight: '-0.14em', color: C.ink, ...rise(titleK)}}>
        思い出を、もう一度身につける。
      </div>
      {/* ロゴ */}
      <svg width={1080} height={1920} style={{position: 'absolute', inset: 0}}>
        <defs>
          <radialGradient id="dotg">
            <stop offset="0%" stopColor="#fffaf0" stopOpacity={1} />
            <stop offset="40%" stopColor="#f2dfb6" stopOpacity={0.7} />
            <stop offset="100%" stopColor="#e8cf9c" stopOpacity={0} />
          </radialGradient>
        </defs>
        <circle cx={SEAL.cx + SEAL.r * Math.cos(ang)} cy={SEAL.cy + SEAL.r * Math.sin(ang)} r={20} fill="url(#dotg)" opacity={dot} />
      </svg>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: SEAL.cy - 90,
          height: 180,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: logoK,
          filter: logoK < 1 ? `blur(${(1 - logoK) * 6}px)` : undefined,
        }}
      >
        {ASSETS.logo ? (
          <Img src={staticFile(ASSETS.logo)} style={{maxWidth: 250, maxHeight: 150, objectFit: 'contain'}} />
        ) : (
          <>
            <div style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 92, lineHeight: 1, color: C.ink, letterSpacing: `${lerp(0.6, 0.3, logoK)}em`, marginRight: `-${lerp(0.6, 0.3, logoK)}em`}}>SAY</div>
            <div style={{width: lerp(16, 130, logoK), height: 1, background: C.goldLine, margin: '14px 0 12px'}} />
            <div style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 22, color: C.ink, letterSpacing: `${lerp(0.9, 0.6, logoK)}em`, marginRight: `-${lerp(0.9, 0.6, logoK)}em`}}>JEWELRY</div>
          </>
        )}
      </div>
      <div style={{position: 'absolute', left: 0, right: 0, top: SEAL.cy + SEAL.r + 26, textAlign: 'center', fontFamily: FONT_JP, fontSize: 30, letterSpacing: '0.32em', marginRight: '-0.32em', color: C.goldDeep, opacity: logoK}}>
        東京・御徒町の工房
      </div>
      {/* AI見積もり（最も大きく） */}
      <div
        style={{
          position: 'absolute',
          left: 540 - 430,
          width: 860,
          top: 1006,
          height: 136,
          borderRadius: 68,
          background: C.ink,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          color: C.pearl,
          fontFamily: FONT_JP,
          ...rise(pillK),
        }}
      >
        <span style={{fontSize: 32, letterSpacing: '0.06em'}}>プロフィールの</span>
        <span style={{fontSize: 62, fontWeight: 600, letterSpacing: '0.04em', color: C.goldLight}}>「AI見積もり」</span>
        <span style={{fontSize: 32, letterSpacing: '0.06em'}}>から</span>
        <svg width={34} height={16} viewBox="0 0 40 16" style={{marginLeft: 6}}>
          <path d="M0 8 H36 M29 2 L36 8 L29 14" stroke={C.goldLight} strokeWidth={2} fill="none" />
        </svg>
      </div>
      <div style={{position: 'absolute', left: 0, right: 0, top: 1188, textAlign: 'center', fontFamily: FONT_JP, fontWeight: 500, fontSize: 34, lineHeight: 1.65, letterSpacing: '0.08em', color: C.ink, ...rise(infoK)}}>
        眠っているジュエリーの写真で
        <br />
        リメイクの概算の価格帯を確認できます
      </div>
      <div style={{position: 'absolute', left: 0, right: 0, top: 1316, textAlign: 'center', fontFamily: FONT_JP, fontSize: 28, letterSpacing: '0.04em', color: C.inkSoft, ...rise(noteK)}}>
        ※正式なお見積りは担当者確認のうえご案内します
      </div>
      <div style={{position: 'absolute', left: 0, right: 0, top: 1460, textAlign: 'center', fontFamily: FONT_JP, fontSize: 24, letterSpacing: '0.06em', color: 'rgba(60,52,44,0.8)', opacity: logoK}}>
        {ASSETS.imageryNote}
      </div>
      {!ASSETS.logo && (
        <div style={{position: 'absolute', right: 40, top: 1830, fontFamily: FONT_JP, fontSize: 16, color: 'rgba(110,101,90,0.6)', opacity: logoK}}>※ロゴは仮組み（正式データ入稿後に差し替え）</div>
      )}
    </AbsoluteFill>
  );
};
