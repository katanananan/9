import React from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {C, FONT_EN, FONT_JP} from '../theme';
import {EngravingScene} from './EngravingScene';
import ep01 from './ep01.json';
import {Episode, Finder, Header, INK, ItemCard, LNUM, Paper, SUB, Summary, useFonts} from './kit';

const ep = ep01 as unknown as Episode;

/** カルーセル（1080×1350）。1フレーム＝1枚。CGはリールと同じカメラの瞬間を使う */
export const CAROUSEL = {w: 1080, h: 1350, cgTop: 140, cgH: 600, card: 762};
/** 各項目スライドで使うリール上の時刻（刻印が正面に来る瞬間） */
const SLIDE_T = [5.0, 9.5, 14.0, 18.5, 21.0];
export const SLIDES = 1 + ep.items.length + 2;

const CgWindow: React.FC<{t: number; top: number; h: number}> = ({t, top, h}) => (
  <div
    style={{
      position: 'absolute',
      left: 0,
      top,
      width: 1080,
      height: h,
      WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, #000 10%, #000 90%, transparent 100%)',
      maskImage: 'linear-gradient(180deg, transparent 0%, #000 10%, #000 90%, transparent 100%)',
    }}
  >
    <EngravingScene t={t} width={1080} height={h} />
  </div>
);

const Footer: React.FC<{page: number}> = ({page}) => (
  <div style={{position: 'absolute', left: 64, right: 64, bottom: 54, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline'}}>
    <div style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 30, letterSpacing: '0.22em', color: C.goldDeep}}>SAY JEWELRY</div>
    <div style={{fontFamily: FONT_EN, fontWeight: 500, fontSize: 30, letterSpacing: '0.08em', color: C.goldDeep, ...LNUM}}>
      {page} / {SLIDES}
    </div>
  </div>
);

export const KnowledgeEp01Carousel: React.FC = () => {
  const ready = useFonts(ep, 'スワイプして確かめる刻印の読み方5つ東京・御徒町の工房眠っているジュエリーの写真でリメイクの概算の価格帯を確認できます正式なお見積りは担当者確認のうえご案内します画像はCGによるイメージです');
  const slide = useCurrentFrame();
  if (!ready) return null;
  const n = ep.items.length;
  const cy = CAROUSEL.cgTop + CAROUSEL.cgH / 2;

  let body: React.ReactNode;
  if (slide === 0) {
    // 表紙
    body = (
      <>
        <CgWindow t={2.55} top={130} h={660} />
        <div style={{position: 'absolute', left: 0, right: 0, top: 820, textAlign: 'center'}}>
          {ep.hook.lines.map((l, i) => (
            <div key={i} style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 96, lineHeight: 1.42, letterSpacing: '0.08em', color: INK}}>
              {l}
            </div>
          ))}
          <div style={{marginTop: 26, fontFamily: FONT_JP, fontWeight: 600, fontSize: 38, letterSpacing: '0.14em', color: C.goldDeep}}>刻印の読み方 5つ</div>
        </div>
        <Header ep={ep} t={0} current={-1} top={64} staticView />
        <div style={{position: 'absolute', right: 64, bottom: 54, fontFamily: FONT_JP, fontWeight: 500, fontSize: 30, letterSpacing: '0.1em', color: SUB}}>
          スワイプして確かめる →
        </div>
      </>
    );
  } else if (slide <= n) {
    const i = slide - 1;
    const it = ep.items[i];
    body = (
      <>
        <CgWindow t={SLIDE_T[i]} top={CAROUSEL.cgTop} h={CAROUSEL.cgH} />
        <Finder t={1} at={-10} until={10} cx={540} cy={cy + 4} w={i === 1 ? 300 : i === 2 ? 220 : 470} h={150} />
        <Header ep={ep} t={0} current={i} top={64} staticView />
        <ItemCard item={it} index={i} total={n} t={0} top={CAROUSEL.card} staticView />
        <Footer page={slide + 1} />
      </>
    );
  } else if (slide === n + 1) {
    // まとめ（保存用）
    body = (
      <>
        <Header ep={ep} t={0} current={n} top={64} staticView />
        <Summary ep={ep} t={0} top={150} rowH={96} staticView showCta={false} notes={['※刻印の表記はお店や年代によって異なります', '※画像はCGによるイメージです']} />
        <Footer page={slide + 1} />
      </>
    );
  } else {
    // 導線（投稿戦略 第4章の文面・注記に合わせる）
    body = (
      <>
        <Header ep={ep} t={0} current={n} top={64} staticView />
        <div style={{position: 'absolute', left: 64, right: 64, top: 250, textAlign: 'center'}}>
          <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 58, lineHeight: 1.6, letterSpacing: '0.08em', color: INK}}>
            <div>思い出を、</div>
            <div>もう一度身につける。</div>
          </div>
          <div style={{marginTop: 48, fontFamily: FONT_JP, fontWeight: 500, fontSize: 40, lineHeight: 1.6, letterSpacing: '0.06em', color: INK}}>
            まずは写真で、概算を見てみませんか
          </div>
          <div style={{margin: '40px auto 0', width: 900, background: INK, borderRadius: 80, padding: '26px 0 30px'}}>
            <div style={{fontFamily: FONT_JP, fontWeight: 500, fontSize: 32, letterSpacing: '0.1em', color: C.pearl}}>プロフィールの</div>
            <div style={{fontFamily: FONT_JP, fontWeight: 600, fontSize: 62, letterSpacing: '0.06em', color: C.goldLight, marginTop: 2}}>「AI見積もり」から</div>
          </div>
          <div style={{marginTop: 40, fontFamily: FONT_JP, fontWeight: 500, fontSize: 34, lineHeight: 1.65, letterSpacing: '0.04em', color: INK}}>
            <div>眠っているジュエリーの写真で</div>
            <div>リメイクの概算の価格帯を確認できます</div>
          </div>
          <div style={{marginTop: 22, fontFamily: FONT_JP, fontWeight: 500, fontSize: 28, color: SUB}}>※正式なお見積りは担当者確認のうえご案内します</div>
          <div style={{marginTop: 64, fontFamily: FONT_EN, fontWeight: 500, fontSize: 52, letterSpacing: '0.3em', color: INK}}>SAY JEWELRY</div>
          <div style={{marginTop: 6, fontFamily: FONT_JP, fontWeight: 500, fontSize: 30, letterSpacing: '0.16em', color: C.goldDeep}}>東京・御徒町の工房</div>
        </div>
        <div style={{position: 'absolute', left: 64, bottom: 54, fontFamily: FONT_JP, fontWeight: 500, fontSize: 24, color: SUB}}>※画像はCGによるイメージです</div>
        <div style={{position: 'absolute', right: 64, bottom: 54, fontFamily: FONT_EN, fontWeight: 500, fontSize: 30, color: C.goldDeep, ...LNUM}}>
          {slide + 1} / {SLIDES}
        </div>
      </>
    );
  }
  return (
    <AbsoluteFill style={{overflow: 'hidden'}}>
      <Paper />
      {body}
    </AbsoluteFill>
  );
};
