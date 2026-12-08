import {Composition} from 'remotion';
import {SayRemake, SayRemakeProps} from './SayRemake';
import {KnowledgeEp01} from './knowledge/KnowledgeEp01';
import ep01 from './knowledge/ep01.json';
import {KnowledgeEp01Carousel, SLIDES} from './knowledge/KnowledgeEp01Carousel';

const common = {component: SayRemake, durationInFrames: 900, fps: 30, width: 1080, height: 1920} as const;

export const Root: React.FC = () => (
  <>
    {/* 本命：依頼文のコピー「もう何年も、着けていない指輪は、ありませんか？」 */}
    <Composition id="SayRemake" {...common} defaultProps={{hook: 'A'} as SayRemakeProps} />
    {/* 比較用：投稿戦略 第3章 フック案1「ジュエリーケースの奥、眠っていませんか？」 */}
    <Composition id="SayRemakeHookB" {...common} defaultProps={{hook: 'B'} as SayRemakeProps} />
    {/* 知識シリーズ「保存版｜眠っているジュエリーの読み方」 */}
    <Composition id="KnowledgeEp01" component={KnowledgeEp01} durationInFrames={Math.round(ep01.duration * 30)} fps={30} width={1080} height={1920} />
    <Composition id="KnowledgeEp01Carousel" component={KnowledgeEp01Carousel} durationInFrames={SLIDES} fps={30} width={1080} height={1350} />
  </>
);
