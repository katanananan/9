import { z } from "zod";
import type { SellChannel } from "./config.js";

/** 写真から読み取ったレコードと値札の情報（＋知識による速報の相場） */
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
  shop_currency: z
    .string()
    .describe("値札の通貨（ISO 4217、円なら JPY）。値札が無ければ指示された通貨"),
  price_tag_text: z.string().describe("値札に書かれた文字をそのまま。値札がなければ空文字"),
  tax_included: z.enum(["yes", "no", "unknown"]).describe("値札の価格が税込か"),
  shop_condition: z
    .string()
    .describe("値札や袋に書かれた盤質・ジャケ状態（例: 盤A ジャケB、VG+/EX）。なければ空文字"),
  confidence: z.enum(["high", "medium", "low"]).describe("盤の特定の確かさ"),
  search_query: z
    .string()
    .describe("相場検索に一番効く検索語（アーティスト タイトル 品番 帯 など）"),
  quick_estimate: z
    .number()
    .nullable()
    .describe(
      "検索せずに知識だけで見積もった、この盤（帯の有無・国・オリジナル/再発を考慮）の状態の良い中古の売れ値の中央値。shop_currency と同じ通貨。見当がつかなければ null",
    ),
  notes: z.string().describe("見えにくかった所、迷った点など。短く"),
});
export type Recognition = z.infer<typeof RecognitionSchema>;

export const MARKET_CHANNELS = ["yahoo", "mercari", "discogs", "ebay", "shop", "other"] as const;
export type MarketChannel = (typeof MARKET_CHANNELS)[number];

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
  channels: z
    .array(
      z.object({
        channel: z
          .enum(MARKET_CHANNELS)
          .describe("yahoo=ヤフオク, mercari=メルカリ, discogs, ebay, shop=中古店の販売価格, other"),
        typical: z.number().nullable().describe("その販路で売れている価格の中央値（換算済み）"),
        note: z.string().describe("件数・時期・帯の有無など。短く"),
      }),
    )
    .describe("販路ごとの相場。データが見つかった販路だけ"),
  sell_speed: z
    .enum(["fast", "normal", "slow", "unknown"])
    .describe("売れやすさ（落札件数の多さ、Discogs の want の多さなどから）"),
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

/** 店頭価格は相場より安いか（コレクター目線） */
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

/** 販路ごとの手取りと利益 */
export interface ChannelOption {
  channel: SellChannel;
  /** 想定売値 */
  price: number;
  /** 手数料 */
  fee: number;
  /** 梱包材・送料など売り手の固定費 */
  fixedCost: number;
  /** 手取り（売値 − 手数料 − 固定費） */
  net: number;
  /** 利益（手取り − 仕入れ値） */
  profit: number;
  /** 利益 ÷ 仕入れ値 */
  roi: number;
}

export type DealDecision = "buy" | "maybe" | "pass" | "unknown";

/** 転売して儲かるか（仕入れ目線） */
export interface Deal {
  decision: DealDecision;
  /** 表示用ラベル（例: 買い ◎） */
  label: string;
  /** 速報（知識・Discogs だけ）の判定か */
  preliminary: boolean;
  /** 仕入れ値（税込） */
  cost: number | null;
  /** 一番利益が出る販路 */
  best: ChannelOption | null;
  options: ChannelOption[];
  /** 相場の下限で売れたときの利益（下振れの目安） */
  worstProfit: number | null;
  reasons: string[];
}

export type MarketSource = "research" | "cache" | "skipped" | "failed";

export interface Appraisal {
  id: string;
  createdAt: string;
  /** スキャンした店 */
  shop: string;
  recognition: Recognition;
  discogs: DiscogsSummary | null;
  /** 速報（読み取りと同時に出る判定） */
  quick: Deal;
  market: MarketReport | null;
  /** 相場をどこから得たか */
  marketSource: MarketSource;
  /** キャッシュを使ったとき、その相場を調べた日時 */
  cachedAt?: string;
  verdict: Verdict;
  deal: Deal;
  /** 撮影画像の縮小版（data URL） */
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
  | { stage: "quick"; recognition: Recognition; discogs: DiscogsSummary | null; quick: Deal }
  | { stage: "researching"; recognition: Recognition }
  | { stage: "done"; appraisal: Appraisal }
  | { stage: "error"; message: string };

// ── 在庫・販売 ──────────────────────────────────────────

/** Discogs の盤質表記（出品 API にそのまま渡す文字列） */
export const DISCOGS_CONDITIONS = [
  "Mint (M)",
  "Near Mint (NM or M-)",
  "Very Good Plus (VG+)",
  "Very Good (VG)",
  "Good Plus (G+)",
  "Good (G)",
  "Fair (F)",
  "Poor (P)",
] as const;
export const DISCOGS_SLEEVE_EXTRA = ["Generic", "Not Graded", "No Cover"] as const;

export interface ItemCondition {
  /** 盤の状態（Discogs 表記） */
  media: string;
  /** ジャケットの状態（Discogs 表記） */
  sleeve: string;
  /** 帯・インサート・ライナーなど付属品 */
  extras: string;
  /** キズ・ノイズ・汚れなどのメモ */
  notes: string;
}

export const ListingKitSchema = z.object({
  recommended_channel: z.enum(["yahoo", "mercari", "discogs", "ebay"]),
  reason: z.string().describe("その販路を勧める理由。日本語 1 文"),
  prices: z
    .array(
      z.object({
        channel: z.enum(["yahoo", "mercari", "discogs", "ebay"]),
        list_price: z.number().describe("出品価格（即決・固定価格）。指定の通貨"),
        start_price: z
          .number()
          .nullable()
          .describe("オークションの開始価格（ヤフオク・eBay オークションのとき）。使わないなら null"),
        note: z.string(),
      }),
    )
    .describe("販路ごとの値付け"),
  yahoo_title: z.string().describe("ヤフオクのタイトル（全角 65 文字以内）"),
  mercari_title: z.string().describe("メルカリの商品名（40 文字以内）"),
  ja_description: z.string().describe("ヤフオク・メルカリ用の説明文（日本語）"),
  hashtags: z.array(z.string()).describe("メルカリ用のハッシュタグ（# なし、5 個まで）"),
  en_title: z.string().describe("eBay のタイトル（英語 80 文字以内）"),
  en_description: z.string().describe("eBay 用の説明文（英語）"),
  discogs_comments: z.string().describe("Discogs の出品コメント（英語、状態と付属品を短く）"),
  photo_checklist: z.array(z.string()).describe("出品前に撮るべき写真（帯、盤面、マトリクスなど）"),
  shipping_note: z.string().describe("おすすめの発送方法と梱包の注意"),
});
export type ListingKit = z.infer<typeof ListingKitSchema>;

export type ItemStatus = "stock" | "listed" | "sold";

export interface Sale {
  channel: SellChannel;
  price: number;
  fee: number;
  fixedCost: number;
  /** 利益（売値 − 手数料 − 固定費 − 仕入れ値） */
  profit: number;
  soldAt: string;
}

export interface InventoryItem {
  id: string;
  userId: string;
  status: ItemStatus;
  /** 仕入れた日時 */
  boughtAt: string;
  shop: string;
  purchasePrice: number;
  currency: string;
  appraisalId: string;
  record: Pick<
    Recognition,
    "artist" | "title" | "label" | "catalog_number" | "media" | "pressing" | "year" | "obi"
  >;
  thumbnail?: string;
  discogsReleaseId: number | null;
  /** 仕入れ時点の相場と販路別の見込み */
  market: MarketReport | null;
  expected: ChannelOption | null;
  condition: ItemCondition;
  listing: ListingKit | null;
  listed?: { channel: SellChannel; price: number; listedAt: string; discogsListingId?: number };
  sale?: Sale;
}
