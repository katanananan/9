import React, {useEffect, useState} from 'react';
import {AbsoluteFill, Audio, OffthreadVideo, Sequence, continueRender, delayRender, staticFile, useCurrentFrame, useVideoConfig} from 'remotion';
import {ASSETS} from './assets';
import {Bokeh, Dust, Flash, Glint, Grain, LightLeak, SmallNote, Vignette} from './components/Atmosphere';
import {Copy} from './components/Copy';
import {RealCut} from './components/RealCut';
import {EndCard, FrameMorph, RealPhotos} from './components/RealAndEnd';
import {Sketch} from './components/Sketch';
import {ease, envelope, map, prog} from './lib/anim';
import {JewelScene} from './three/JewelScene';
import {RING, projector} from './three/rig';
import {C, FONT_EN, FONT_JP} from './theme';
import timeline from './timeline.json';

import '@fontsource/shippori-mincho/400.css';
import '@fontsource/shippori-mincho/500.css';
import '@fontsource/shippori-mincho/600.css';
import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/400-italic.css';

const ALL_JP =
  timeline.narration.map((n) => n.text).join('') +
  'ジュエリーケースの奥眠っていませんか思い出をもう一度身につけるまずは写真で概算を見てみませんかプロフィールの「AI見積もり」から眠っているジュエリーの写真でリメイクの概算の価格帯を確認できます※正式なお見積りは担当者確認のうえご案内します東京・御徒町の工房映像にはCGAI生成によるイメージが含まれます' +
  '※イメージCGで制作したデザインイメージです。実際の制作事例ではありません覆輪留め淡いゴールドの地金実写素材差し替え枠工房にて実際のリメイク事例毎日の手もとに提供の写真・動画を配置推奨予定物ジュエリーリメイクご相談はこちら仮組み正式データ入稿後に（）0123456789：AI見積もりはこちらまず';

/** フォントの読み込み完了までレンダリングを待つ */
const useFontsReady = () => {
  const [handle] = useState(() => delayRender('fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const loads = [400, 500, 600].map((w) => document.fonts.load(`${w} 40px "Shippori Mincho"`, ALL_JP));
    loads.push(document.fonts.load(`500 40px "Cormorant Garamond"`, 'SAYJEWELRY DESIGN IMAGE REAL PHOTO 0123456789'));
    loads.push(document.fonts.load(`400 40px "Cormorant Garamond"`, 'ATELIER REMAKE EVERYDAY'));
    loads.push(document.fonts.load(`italic 400 40px "Cormorant Garamond"`, 'φ 5.2 mm Bezel setting K18 Pale Gold 1979 . 4 . 8 Pt900'));
    Promise.all(loads)
      .then(() => document.fonts.ready)
      .then(() => {
        setReady(true);
        continueRender(handle);
      });
  }, [handle]);
  return ready;
};

const Background: React.FC<{t: number}> = ({t}) => {
  if (t < 4) return <AbsoluteFill style={{background: '#030303'}} />;
  if (t < 10) {
    const warm = envelope(t, 4, 4.6, 9.4, 10);
    return (
      <AbsoluteFill style={{background: `radial-gradient(ellipse 90% 70% at 55% 42%, #3a2c20 0%, #1c1510 45%, #0b0908 100%)`}}>
        <Bokeh opacity={warm * map(t, [4, 6, 9, 10], [0.5, 1, 1, 1.4])} t={t} />
        <LightLeak t={t} from={4.3} to={9.6} strength={0.55} />
      </AbsoluteFill>
    );
  }
  return <AbsoluteFill style={{background: `radial-gradient(ellipse 85% 60% at 50% 42%, #FAF8F3 0%, ${C.pearl} 50%, #E6DFD3 100%)`}} />;
};

const AiClip: React.FC<{src: string; from: number; to: number}> = ({src, from, to}) => {
  const {fps} = useVideoConfig();
  return (
    <Sequence from={Math.round(from * fps)} durationInFrames={Math.round((to - from) * fps)}>
      <AbsoluteFill>
        <OffthreadVideo src={staticFile(src)} muted style={{width: '100%', height: '100%', objectFit: 'cover'}} />
      </AbsoluteFill>
    </Sequence>
  );
};

export type SayRemakeProps = {
  /** 冒頭フック A=依頼文のコピー「もう何年も…」 / B=投稿戦略 フック案1「ジュエリーケースの奥…」 */
  hook: 'A' | 'B';
};

export const SayRemake: React.FC<SayRemakeProps> = ({hook}) => {
  const ready = useFontsReady();
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const t = frame / fps;
  if (!ready) return null;

  const P = projector(t);
  const oldGem = P.ringToScreen(0, RING.oldGemY + 0.1, 0);
  const newGem = P.ringToScreen(0, RING.newGemY + 0.08, 0);
  const ringC = projector(19.35).ringToScreen(0, 0, 0);
  const ringR = (RING.R + 0.08) * projector(19.35).pxPerUnit(0, 0, 0);

  const useAi1 = !!ASSETS.ai.s1_drawer && t < 4;
  const useAi2 = !!ASSETS.ai.s2_memory && t >= 4 && t < 10;
  const useAi3 = !!ASSETS.ai.s3_design && t >= 10 && t < 20;
  const showCg = t < 20.05 && !useAi1 && !useAi2 && !useAi3;
  const cgOpacity = 1 - prog(t, 19.45, 19.95, ease.inOutSine);

  const dark = t < 10;
  return (
    <AbsoluteFill style={{background: C.night, overflow: 'hidden'}}>
      <Audio src={staticFile(hook === 'B' ? 'audio/mix_B.wav' : 'audio/mix.wav')} />
      <Background t={t} />

      {/* 3D（CG）レイヤー。AI生成クリップが入稿されたら区間ごとに置き換わる */}
      {showCg && (
        <AbsoluteFill style={{opacity: cgOpacity}}>
          <JewelScene hideOldRing={(t < 4 && !!ASSETS.realRing.s1) || (t >= 4 && t < 10 && !!ASSETS.realRing.s2)} />
        </AbsoluteFill>
      )}
      {ASSETS.ai.s1_drawer && <AiClip src={ASSETS.ai.s1_drawer} from={0} to={4} />}
      {ASSETS.ai.s2_memory && <AiClip src={ASSETS.ai.s2_memory} from={4} to={10} />}
      {ASSETS.ai.s3_design && <AiClip src={ASSETS.ai.s3_design} from={10} to={20} />}

      {/* 実写の指輪（SAY撮影素材の切り抜き）を新しい背景・光で再構成 */}
      {ASSETS.realRing.s1 && <RealCut cfg={ASSETS.realRing.s1} t={t} start={0} end={4} />}
      {ASSETS.realRing.s2 && <RealCut cfg={ASSETS.realRing.s2} t={t} start={4} end={10} />}

      {/* S1 光の中の埃 */}
      <Dust opacity={envelope(t, 0.6, 2.2, 3.5, 4.0) * 0.8} seed={1} />
      {/* S2 漂う光 */}
      <Dust opacity={envelope(t, 4.2, 5.2, 9.0, 9.8) * 0.55} seed={2} count={28} />

      {/* きらめき */}
      {!useAi1 && !ASSETS.realRing.s1 && <Glint x={oldGem.x} y={oldGem.y} t={t} at={1.3} size={260} dur={0.8} />}
      {!useAi2 && !ASSETS.realRing.s2 && t < 7 && <Glint x={oldGem.x} y={oldGem.y} t={t} at={6.3} size={300} dur={0.8} rot={-8} />}
      {!useAi3 && t > 10 && <Glint x={newGem.x} y={newGem.y} t={t} at={14.85} size={240} dur={0.7} />}
      {!useAi3 && t > 10 && <Glint x={newGem.x} y={newGem.y} t={t} at={17.85} size={340} dur={0.9} rot={20} />}

      {/* S3 デザイン画の線 */}
      {!useAi3 && <Sketch t={t} />}

      {/* ---- コピー（字幕） ---- */}
      {hook === 'B' ? (
        <Copy id="n1b" vertical lines={['ジュエリーケースの奥、', '眠っていませんか？']} style={{right: 92, top: 280}} fontSize={62} out={[3.75, 4.0]} glow="0 0 18px rgba(0,0,0,0.6)" />
      ) : (
        <Copy
          id="n1"
          vertical
          lines={['もう何年も、', '着けていない指輪は', 'ありませんか？']}
          style={{right: 92, top: 300}}
          fontSize={60}
          out={[3.75, 4.0]}
          glow="0 0 18px rgba(0,0,0,0.6)"
        />
      )}
      <Copy id="n2" vertical lines={['大切な思い出は、', 'そのままに。']} style={{left: 96, top: 330}} fontSize={62} out={[8.4, 9.1]} glow="0 0 24px rgba(20,12,6,0.7)" />
      <Copy
        id="n3"
        lines={['今のあなたに似合う、', '新しいかたちへ。']}
        style={{left: 0, right: 0, top: 1318}}
        fontSize={58}
        color={C.ink}
        lineGap={1.75}
        out={[19.3, 19.7]}
      />
      <Copy
        id="n4"
        lines={['もう一度、毎日身につけたくなる', 'ジュエリーに。']}
        style={{left: 0, right: 0, top: FRAMETEXT_TOP}}
        fontSize={48}
        color={C.ink}
        lineGap={1.7}
        letterSpacing="0.12em"
        out={[24.95, 25.35]}
      />
      <Copy
        id="n5"
        lines={['まずは写真で、概算を見てみませんか']}
        style={{left: 0, right: 0, top: 890}}
        fontSize={46}
        color={C.ink}
        lineGap={1.6}
        letterSpacing="0.1em"
        weight={600}
        out={[40, 41]}
      />

      {/* ---- 表記 ---- */}
      <SmallNote text="※イメージ" opacity={envelope(t, 0.2, 0.6, 9.3, 9.7)} />
      <DesignLabel t={t} />

      {/* ---- S4 実写 / S5 ロゴ ---- */}
      <FrameMorph t={t} ringBox={{cx: ringC.x, cy: ringC.y, r: ringR}} />
      <RealPhotos t={t} />
      <EndCard t={t} />

      {/* 輪をくぐる光 */}
      <Flash opacity={map(t, [9.55, 9.95, 10.1, 10.75], [0, 1, 1, 0])} />

      <Vignette strength={dark ? map(t, [0, 4, 4.01, 10], [0.85, 0.8, 0.7, 0.6]) : 0.14} color={dark ? '0,0,0' : '120,100,70'} />
      <Grain opacity={dark ? 0.1 : 0.045} />
    </AbsoluteFill>
  );
};

const FRAMETEXT_TOP = 1392;

const DesignLabel: React.FC<{t: number}> = ({t}) => {
  const o = envelope(t, 10.6, 11.4, 19.2, 19.6);
  if (o <= 0) return null;
  return (
    <>
      <div style={{position: 'absolute', top: 236, left: 0, right: 0, textAlign: 'center', opacity: o}}>
        <div style={{fontFamily: FONT_EN, fontSize: 26, letterSpacing: '0.62em', marginRight: '-0.62em', color: C.goldDeep}}>DESIGN IMAGE</div>
        <div style={{fontFamily: FONT_JP, fontSize: 20, letterSpacing: '0.4em', marginRight: '-0.4em', color: C.muted, marginTop: 8}}>デザインイメージ</div>
      </div>
      <div
        style={{
          position: 'absolute',
          top: 1530,
          left: 0,
          right: 0,
          textAlign: 'center',
          fontFamily: FONT_JP,
          fontSize: 28,
          lineHeight: 1.6,
          fontWeight: 500,
          letterSpacing: '0.06em',
          color: 'rgba(48,41,34,0.9)',
          opacity: o,
        }}
      >
        ※CGで制作したデザインイメージです。
        <br />
        実際の制作事例ではありません。
      </div>
    </>
  );
};
