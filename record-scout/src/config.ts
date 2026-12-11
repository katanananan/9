import "dotenv/config";

const env = (key: string, fallback = ""): string => (process.env[key] ?? "").trim() || fallback;

const numEnv = (key: string, fallback: number): number => {
  const n = Number.parseFloat(env(key));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const intEnv = (key: string, fallback: number): number => {
  const n = Number.parseInt(env(key), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

function oneOf<T extends string>(key: string, values: readonly T[], fallback: T): T {
  const v = env(key);
  return (values as readonly string[]).includes(v) ? (v as T) : fallback;
}

function list(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** 売り先（販路） */
export const SELL_CHANNELS = ["yahoo", "mercari", "discogs", "ebay"] as const;
export type SellChannel = (typeof SELL_CHANNELS)[number];

export interface ChannelCost {
  /** 売値に掛かる手数料率（販売手数料・決済手数料の合計の目安） */
  feeRate: number;
  /** 売り手が持つ固定費（梱包材、送料込みで出すならその送料） */
  fixedCost: number;
}

/**
 * 販路ごとの手数料と固定費の目安。CHANNEL_COSTS で上書きできる。
 * 書式: "yahoo:0.10:150,mercari:0.10:900,discogs:0.12:150,ebay:0.16:300"
 * 手数料は変わることがあるので、自分の条件（会員種別など）に合わせて直すこと。
 */
export function parseChannelCosts(value: string): Record<SellChannel, ChannelCost> {
  const costs: Record<SellChannel, ChannelCost> = {
    yahoo: { feeRate: 0.1, fixedCost: 150 }, // 落札手数料 10%、送料は落札者負担・梱包材だけ
    mercari: { feeRate: 0.1, fixedCost: 900 }, // 販売手数料 10%、送料込み出品（LP は 60〜80 サイズ）
    discogs: { feeRate: 0.12, fixedCost: 150 }, // 販売手数料＋決済手数料、送料は購入者負担
    ebay: { feeRate: 0.16, fixedCost: 300 }, // 落札手数料＋海外手数料＋決済、送料は購入者負担
  };
  for (const part of value.split(",")) {
    const [name, rate, fixed] = part.split(":").map((s) => s.trim());
    if (!(SELL_CHANNELS as readonly string[]).includes(name)) continue;
    const feeRate = Number.parseFloat(rate);
    const fixedCost = Number.parseFloat(fixed);
    if (Number.isFinite(feeRate)) costs[name as SellChannel].feeRate = feeRate;
    if (Number.isFinite(fixedCost)) costs[name as SellChannel].fixedCost = fixedCost;
  }
  return costs;
}

const PHOTO_SIZES = ["small", "medium", "large", "full"] as const;

export const config = {
  model: env("CLAUDE_MODEL", "claude-opus-5-5"),
  /** 拒否（refusal）時にサーバー側で別モデルに切り替えて再試行する */
  fallbacks: env("CLAUDE_FALLBACKS", "default") !== "off",
  currency: env("CURRENCY", "JPY").toUpperCase(),
  marketCountry: env("MARKET_COUNTRY", "JP").toUpperCase(),
  maxWebSearches: intEnv("MAX_WEB_SEARCHES", 6),
  discogsToken: env("DISCOGS_TOKEN"),
  /** Discogs に出品するときの状態: Draft（下書き）か For Sale（すぐ公開） */
  discogsListingStatus: oneOf("DISCOGS_LISTING_STATUS", ["Draft", "For Sale"] as const, "Draft"),

  // ── 仕入れ判定 ──
  /** これ以上の利益が見込めれば「買い」 */
  minProfit: numEnv("MIN_PROFIT", 1500),
  /** 利益 ÷ 仕入れ値 がこれ以上なら「買い」 */
  minRoi: numEnv("MIN_ROI", 0.3),
  channelCosts: parseChannelCosts(env("CHANNEL_COSTS")),
  /**
   * 速報の時点で深い相場調査（Web 検索）をするか。
   * promising: 速報で明らかに儲からない盤は調べない（速くて安い） / all: 全部調べる
   */
  researchMode: oneOf("RESEARCH_MODE", ["promising", "all"] as const, "promising"),
  /** 同じ盤の相場を使い回す日数 */
  priceCacheDays: numEnv("PRICE_CACHE_DAYS", 14),

  // ── 保存先 ──
  dataDir: env("DATA_DIR", "data"),

  // ── MentraOS ──
  packageName: env("PACKAGE_NAME"),
  mentraApiKey: env("MENTRAOS_API_KEY"),
  port: intEnv("PORT", 3000),
  photoSize: oneOf("PHOTO_SIZE", PHOTO_SIZES, "large"),
  /** 同時に査定する枚数（ディグ中に次々撮っても待たされない） */
  concurrency: intEnv("CONCURRENCY", 3),
  /** 連続スキャンの間隔（ミリ秒） */
  digIntervalMs: intEnv("DIG_INTERVAL_MS", 5000),
  voiceLanguage: env("VOICE_LANGUAGE", "ja-JP"),
  voiceTriggers: list(env("VOICE_TRIGGERS", "査定,いくら,相場,値段,チェック")),
  repeatTriggers: list(env("REPEAT_TRIGGERS", "もう一回,もう一度,もういっかい")),
  boughtTriggers: list(env("BOUGHT_TRIGGERS", "買った,購入,仕入れ")),
  digStartTriggers: list(env("DIG_START_TRIGGERS", "ディグ開始,連続スキャン,自動スキャン")),
  digStopTriggers: list(env("DIG_STOP_TRIGGERS", "ストップ,ディグ終了,止めて")),
  /** 読み上げ: auto=画面のないグラスだけ / always / never */
  speak: oneOf("SPEAK", ["auto", "always", "never"] as const, "auto"),
  /** 画面のあるグラスでも「買い」は声で知らせる */
  alertSpeak: env("ALERT_SPEAK", "on") !== "off",

  /** スマホ用 Web 画面（npm run web）を外に公開するときの合言葉。空なら誰でも使える */
  webAccessToken: env("WEB_ACCESS_TOKEN"),
  /** トンネル（cloudflared / ngrok）で外に出すときの URL。QR コードに使い、合言葉が無ければ自動で作る */
  publicUrl: env("PUBLIC_URL"),
};

export type Config = typeof config;
