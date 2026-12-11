import "dotenv/config";

const env = (key: string, fallback = ""): string => (process.env[key] ?? "").trim() || fallback;

const intEnv = (key: string, fallback: number): number => {
  const n = Number.parseInt(env(key), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const PHOTO_SIZES = ["small", "medium", "large", "full"] as const;
type PhotoSize = (typeof PHOTO_SIZES)[number];

export const config = {
  model: env("CLAUDE_MODEL", "claude-opus-5-5"),
  /** 拒否（refusal）時にサーバー側で別モデルに切り替えて再試行する */
  fallbacks: env("CLAUDE_FALLBACKS", "default") !== "off",
  currency: env("CURRENCY", "JPY").toUpperCase(),
  marketCountry: env("MARKET_COUNTRY", "JP").toUpperCase(),
  maxWebSearches: intEnv("MAX_WEB_SEARCHES", 6),
  discogsToken: env("DISCOGS_TOKEN"),
  historyFile: env("HISTORY_FILE", "data/history.json"),

  // MentraOS
  packageName: env("PACKAGE_NAME"),
  mentraApiKey: env("MENTRAOS_API_KEY"),
  port: intEnv("PORT", 3000),
  photoSize: ((PHOTO_SIZES as readonly string[]).includes(env("PHOTO_SIZE"))
    ? env("PHOTO_SIZE")
    : "large") as PhotoSize,
  voiceTriggers: list(env("VOICE_TRIGGERS", "査定,いくら,相場,値段,チェック")),
  repeatTriggers: list(env("REPEAT_TRIGGERS", "もう一回,もう一度,もういっかい")),
  /** 音声コマンドを聞き取る言語 */
  voiceLanguage: env("VOICE_LANGUAGE", "ja-JP"),
  /** 読み上げ: auto=画面のないグラスだけ / always / never */
  speak: (["auto", "always", "never"].includes(env("SPEAK")) ? env("SPEAK") : "auto") as
    | "auto"
    | "always"
    | "never",

  /** スマホ用 Web 画面（npm run web）を外に公開するときの合言葉。空なら誰でも使える */
  webAccessToken: env("WEB_ACCESS_TOKEN"),
};

function list(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export type Config = typeof config;
