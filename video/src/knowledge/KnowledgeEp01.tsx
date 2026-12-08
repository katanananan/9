import React from 'react';
import {AbsoluteFill, Audio, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {Glint, Grain} from '../components/Atmosphere';
import {ease, envelope, prog} from '../lib/anim';
import {EngravingScene, projectToWindow} from './EngravingScene';
import ep01 from './ep01.json';
import timing from '../../public/knowledge/ep01/narration-timing.json';
import {Episode, Finder, Header, HookText, ItemCard, Paper, REEL, Summary, useFonts} from './kit';

const ep = ep01 as unknown as Episode;
const T = timing as {id: string; start: number; end: number}[];
const speak = (id: string): [number, number] => {
  const x = T.find((n) => n.id === id)!;
  return [x.start, x.end];
};

const WindowFlash: React.FC<{opacity: number}> = ({opacity}) =>
  opacity > 0.001 ? (
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: REEL.cgTop,
        width: 1080,
        height: REEL.cgH,
        opacity,
        background: 'radial-gradient(ellipse 70% 60% at 50% 50%, #FFFDF8 0%, #FBF8F2 60%, rgba(243,239,232,0) 100%)',
      }}
    />
  ) : null;

/** 保存版｜眠っているジュエリーの読み方 No.01「指輪の内側、読めますか？」（リール 1080×1920） */
export const KnowledgeEp01: React.FC = () => {
  const ready = useFonts(ep);
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const t = frame / fps;
  if (!ready) return null;

  const items = ep.items;
  const current = items.findIndex((it) => t >= it.start && t < it.end);
  const inSummary = t >= ep.summary.start;
  const cgFade = 1 - prog(t, ep.summary.start - 0.25, ep.summary.start + 0.2, ease.inOutSine);
  const cgIn = prog(t, 0, 0.35, ease.out);
  const k18 = items[1];
  // 窓の中央（＝刻印の位置）
  const cx = 540;
  const cy = REEL.cgTop + REEL.cgH / 2;

  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <Audio src={staticFile('knowledge/ep01/mix.wav')} />
      <Paper />

      {/* CG の窓（上下は紙になじませる） */}
      {cgFade > 0.001 && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: REEL.cgTop,
            width: 1080,
            height: REEL.cgH,
            opacity: cgFade * cgIn,
            WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, #000 9%, #000 91%, transparent 100%)',
            maskImage: 'linear-gradient(180deg, transparent 0%, #000 9%, #000 91%, transparent 100%)',
          }}
        >
          <EngravingScene t={t} width={1080} height={REEL.cgH} />
        </div>
      )}
      {/* 宝石のきらめき（フックの全景のみ） */}
      {t < 2 && (() => {
        const g = projectToWindow(t, [0, 1.62, 0.05], 1080, REEL.cgH);
        return <Glint x={g.x} y={REEL.cgTop + g.y} t={t} at={0.7} size={230} dur={0.8} />;
      })()}

      {/* 刻印の読み取り枠 */}
      {items.map((it, i) =>
        i === 1 ? (
          <Finder key={it.key} t={t} at={it.start + 0.15} until={it.end} cx={cx} cy={cy + 4} w={300} h={170} />
        ) : (
          <Finder key={it.key} t={t} at={it.start + (i === 0 ? 0.05 : 0.55)} until={it.end} cx={cx} cy={cy + 4} w={i === 2 ? 220 : 470} h={170} />
        ),
      )}

      <Header ep={ep} t={t} current={inSummary ? items.length : current} />
      <HookText lines={ep.hook.lines} t={t} start={0} end={ep.hook.end} speak={speak(ep.hook.narration)} top={REEL.card + 10} />
      {items.map((it, i) => (
        <ItemCard key={it.key} item={it} index={i} total={items.length} t={t} top={REEL.card} />
      ))}
      <Summary ep={ep} t={t} top={REEL.header + 92} rowH={104} />

      {/* プラチナ ⇄ K18 の切り替えは白い光で */}
      <WindowFlash opacity={envelope(t, k18.start - 0.16, k18.start - 0.02, k18.start + 0.02, k18.start + 0.32) * 0.92} />
      <WindowFlash opacity={envelope(t, k18.end - 0.16, k18.end - 0.02, k18.end + 0.02, k18.end + 0.32) * 0.92} />
      <Grain opacity={0.05} />
    </AbsoluteFill>
  );
};
