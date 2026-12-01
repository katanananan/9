import type {CutConfig} from './components/RealCut';

/**
 * 素材差し替え設定
 * ------------------------------------------------------------
 * 実素材を public/assets/ に置き、ここにパスを書くだけで差し替わります。
 * null の間は「差し替え枠（プレースホルダー）」または CG が表示されます。
 */
export type RealSlot = {
  /** public/ からの相対パス（画像 jpg/png/webp、または動画 mp4） */
  file: string | null;
  /** 背景を差し替える場合：被写体の切り抜きPNG と 新しい背景（file より優先） */
  cut?: string | null;
  bg?: string | null;
  /** 画面に出す小見出し（英） */
  en: string;
  /** 画面に出す小見出し（日） */
  jp: string;
  /** プレースホルダー時の説明 */
  need: string;
};

export const ASSETS = {
  /** SAY JEWELRY 正式ロゴ（透過PNG or SVG 推奨）。null の間は仮ワードマーク */
  logo: null as string | null,

  /** 20〜26秒：SAYの実際の商品・工房写真（各2秒） */
  real: [
    {file: null, en: 'ATELIER', jp: '工房にて', need: '工房・職人の手元（ルーペ／石留め／磨き など）'},
    {file: null, en: 'REMAKE', jp: '実際のリメイク事例', need: 'リメイク完成品の商品写真（白・黒背景）'},
    {file: null, en: 'EVERYDAY', jp: '毎日の手もとに', need: '着用カット または 完成品のディテール'},
  ] as RealSlot[],

  /**
   * 実写の指輪（SAY撮影素材から切り抜いた透過PNG）。指定するとCGの指輪を置き換え、
   * 背景（CGの引き出し／玉ボケ、または AI 生成背景）と光の演出で再構成します。
   * 例: s1: {file: 'assets/cuts/s1_ring.png', bg: null, from: {x: 430, y: 1180, scale: 0.62}, to: {x: 440, y: 1150, scale: 0.7}, sweeps: [1.9], contactShadow: true}
   */
  realRing: {
    s1: null as CutConfig | null, // 0–4s 引き出しの中
    s2: null as CutConfig | null, // 4–10s 手に取る・思い出
  },

  /**
   * AI生成映像（費用承認後に生成）。指定すると該当区間のCGを置き換えます。
   * 各クリップは 1080×1920 / 30fps / 区間の長さ以上 で用意してください。
   */
  ai: {
    s1_drawer: null as string | null, // 0–4s
    s2_memory: null as string | null, // 4–10s
    s3_design: null as string | null, // 10–20s
  },

  /**
   * エンドカード最下部のイメージ表記。AI生成の背景・映像を使ったら
   * '※映像にはAI生成・CGによるイメージが含まれます' に変更する（投稿戦略 第4章・第6章）
   */
  imageryNote: '※映像にはCGによるイメージが含まれます' as string,
};
