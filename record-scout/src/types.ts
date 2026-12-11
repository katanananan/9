import { z } from "zod";

/** 写真から読み取ったレコードと値札の情報 */
export const RecognitionSchema = z.object({
  found: z
    .boolean()
    .describe("レコード（ジャケット・盤・帯・CD など）が写っていれば true"),
  media: z.enum(["LP", "12inch", "7inch", "CD", "cassette", "other", "unknown"]),
  artist: z.string().describe("アーティスト名。読めなければ空文字"),
  title: z.string().describe("アルバム／曲タイトル。読めなければ空文字"),
  label: z.string().describe("レーベル。読めなければ空文字"),
  catalog_number: z.string().describe("品番（帯・背・盤・値札の品番）。読めなければ空文字"),
  barcode: z.string().describe("バーコードの数字。読めなければ空文字"),
  pressing: z
    .string()
    .describe("日本盤 / US盤 / UKオリジナル / 再発 / 限定盤 など、判別できた範囲。不明なら空文字"),
  year: z.string().describe("発売年。不明なら空文字"),
  obi: z.enum(["yes", "no", "unknown"]).describe("帯が付いているか"),
  shop_price: z
    .number()
    .nullable()
    .describe("値札の今の売値（数値のみ。割引があれば割引後）。値札が見えなければ null"),
  shop_currency: z.string().describe("値札の通貨（ISO 4217、円なら JPY）"),
  price_tag_text: z.string().describe("値札に書かれた文字をそのまま。値札がなければ空文字"),
  tax_included: z.enum(["yes", "no", "unknown"]).describe("値札の価格が税込か"),
  shop_condition: z
    .string()
    .describe("値札や袋に書かれた盤質・ジャケ状態（例: 盤A ジャケB、VG+/EX）。なければ空文字"),
  confidence: z.enum(["high", "medium", "low"]).describe("盤の特定の確かさ"),
  search_query: z
    .string()
    .describe("相場検索に一番効く検索語（アーティスト タイトル 品番 帯 など）"),
  notes: z.string().describe("見えにくかった所、迷った点など。短く"),
});
export type Recognition = z.infer<typeof RecognitionSchema>;

/** 相場調査の結果（report_market_price ツールの入力） */
export const MarketReportSchema = z.object({
  matched_release: z
    .string()
    .describe("価格を調べた対象の盤（例: 'YMO / Solid State Survivor (ALR-6022, 日本盤, 帯付)'）"),
  currency: z.string().describe("価格の通貨（ISO 4217）"),
  low: z.number().nullable().describe("状態の良い盤の相場の下限。データがなければ null"),
  typical: z.number().nullable().describe("一番よくある価格（中央値）。データがなければ null"),
  high: z.number().nullable().describe("相場の上限（極端な外れ値は除く）。データがなければ null"),
  basis: z
    .enum(["sold", "listings", "mixed", "estimate"])
    .describe("sold=落札・販売済み価格, listings=出品中の価格, mixed=両方, estimate=データ不足で推定"),
  sample_size: z.number().describe("参考にした価格データの件数"),
  sources: z
    .array(
      z.object({
        site: z.string().describe("サイト名（ヤフオク, Discogs, eBay, ディスクユニオン など）"),
        url: z.string(),
        price: z.number().nullable().describe("その情報源での価格（report の通貨に換算済み）"),
        kind: z.enum(["sold", "listing", "shop", "reference"]),
        note: z.string().describe("状態・帯の有無・日付など。短く"),
      }),
    )
    .describe("根拠にした情報源（多くても 6 件）"),
  summary: z.string().describe("相場の根拠と傾向を日本語 1〜2 文で"),
  caution: z
    .string()
    .describe("再発盤との混同、帯の有無で大きく変わる等の注意点。なければ空文字"),
  confidence: z.enum(["high", "medium", "low"]),
});
export type MarketReport = z.infer<typeof MarketReportSchema>;

export type VerdictLevel = "steal" | "good" | "fair" | "pricey" | "overpriced" | "unknown";

export interface Verdict {
  level: VerdictLevel;
  /** 表示用ラベル（例: お買い得 ◎） */
  label: string;
  /** 比較に使った店頭価格（税抜表示なら税込に換算） */
  shopPrice: number | null;
  /** 店頭価格 ÷ 相場の中央値 */
  ratio: number | null;
  /** 相場の中央値 − 店頭価格（プラスなら得） */
  margin: number | null;
  /** 判定できなかった理由など */
  note: string;
}

export interface Appraisal {
  id: string;
  createdAt: string;
  recognition: Recognition;
  market: MarketReport | null;
  verdict: Verdict;
  discogs: DiscogsSummary | null;
  /** 撮影画像の縮小版（data URL）。履歴ページ用 */
  thumbnail?: string;
  error?: string;
  timings: { recognizeMs: number; researchMs: number };
}

export interface DiscogsSummary {
  releaseId: number;
  title: string;
  url: string;
  country: string;
  year: string;
  catno: string;
  have: number | null;
  want: number | null;
  lowestPrice: number | null;
  lowestPriceCurrency: string | null;
  numForSale: number | null;
  /** 盤質ごとの Discogs 推奨価格（取得できたときだけ） */
  suggestions: { condition: string; value: number; currency: string }[];
}

/** 査定の途中経過（グラスの表示・Web 画面の進捗に使う） */
export type ProgressEvent =
  | { stage: "recognizing" }
  | { stage: "recognized"; recognition: Recognition }
  | { stage: "researching"; recognition: Recognition }
  | { stage: "done"; appraisal: Appraisal }
  | { stage: "error"; message: string };
