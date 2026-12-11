import { CHANNEL_JA } from "./deal.js";
import type { Appraisal, Deal, InventoryItem, MarketReport, Recognition } from "./types.js";

/** グラスの 1 行に収める文字数の目安 */
const LINE = 26;

export function clip(text: string, max = LINE): string {
  const chars = Array.from(text.trim());
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
}

export function money(value: number | null | undefined, currency: string): string {
  if (value == null) return "?";
  const n = Math.round(value);
  if (currency.toUpperCase() === "JPY") return `¥${n.toLocaleString("ja-JP")}`;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${n.toLocaleString("en-US")} ${currency}`;
  }
}

/** +¥2,300 / −¥300 */
export function signedMoney(value: number, currency: string): string {
  return `${value >= 0 ? "+" : "−"}${money(Math.abs(value), currency)}`;
}

/** 読み上げ用（「3800円」のように TTS が読みやすい形） */
export function spokenMoney(value: number | null | undefined, currency: string): string {
  if (value == null) return "不明";
  const n = Math.round(value);
  return currency.toUpperCase() === "JPY" ? `${n}円` : `${n} ${currency}`;
}

export function recordName(rec: Pick<Recognition, "artist" | "title">): string {
  if (rec.artist && rec.title) return `${rec.artist} / ${rec.title}`;
  return rec.title || rec.artist || "不明な盤";
}

/** 盤の属性（LP・日本盤・帯付など）を短く */
export function editionTags(
  rec: Pick<Recognition, "media" | "pressing" | "obi" | "catalog_number">,
): string {
  const tags = [
    rec.media !== "unknown" && rec.media !== "other" ? rec.media : "",
    rec.pressing,
    rec.obi === "yes" ? "帯付" : rec.obi === "no" ? "帯なし" : "",
    rec.catalog_number,
  ].filter(Boolean);
  return tags.join(" ");
}

/** グラス用の 2 行: 1 行目はタイトル、2 行目はアーティストと盤の属性 */
export function recordLines(rec: Recognition, prefix = ""): [string, string] {
  const first = `${prefix}${rec.title || rec.artist || "不明な盤"}`;
  const second = [rec.title ? rec.artist : "", editionTags(rec)].filter(Boolean).join(" ");
  return [clip(first), clip(second)];
}

export function marketRange(m: MarketReport): string {
  if (m.low == null && m.high == null) return money(m.typical, m.currency);
  return `${money(m.low, m.currency)}〜${money(m.high, m.currency)}`;
}

const CONFIDENCE_JA = { high: "高", medium: "中", low: "低" } as const;
const SPEED_JA = { fast: "売れ行き速い", normal: "売れ行き普通", slow: "売れ行き遅い", unknown: "" } as const;

/** 「買い ◎ +¥2,300」のような判定の見出し */
export function dealHeadline(deal: Deal, currency: string): string {
  if (!deal.best) return deal.label;
  return `${deal.label} ${signedMoney(deal.best.profit, currency)}`;
}

const scanNo = (n?: number) => (n != null ? `#${n} ` : "");

// ── グラス表示 ──────────────────────────────────────────

export const glassesText = {
  ready: () => "Record Scout\nボタン or「査定」で撮影\n長押し or「ディグ開始」で連続スキャン",
  scanning: (n?: number) => `${scanNo(n)}読み取り中…`,
  notFound: () => "レコードが見つかりません\nジャケか値札を正面から",
  error: (message: string) => `エラー\n${clip(message, LINE * 2)}`,
  digStarted: (sec: number) => `連続スキャン開始\n${sec}秒ごとに撮影\n「ストップ」で終了`,
  digStopped: (scanned: number, buys: number) => `連続スキャン終了\n${scanned}枚 / 買い ${buys}枚`,
  noCamera: () => "このグラスにはカメラがありません",

  /** 読み取り直後の速報（知識と Discogs だけ） */
  quick(rec: Recognition, quick: Deal, researching: boolean, n?: number): string {
    const cur = rec.shop_currency;
    const shop = rec.shop_price != null ? `店頭 ${money(rec.shop_price, cur)}` : "値札なし";
    const est = quick.best ? ` 速報~${money(quick.best.price, cur)}` : "";
    const tail = researching ? "相場を調査中…" : "";
    const verdict = quick.decision === "unknown" ? "" : `速報: ${dealHeadline(quick, cur)}`;
    return [...recordLines(rec, scanNo(n)), `${shop}${est}`, [verdict, tail].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join("\n");
  },

  /** 最終結果（転売の判定） */
  result(a: Appraisal, n?: number): string {
    const { recognition: rec, market, deal } = a;
    const cur = rec.shop_currency;
    const lines = [`${scanNo(n)}${dealHeadline(deal, cur)}`, ...recordLines(rec)];
    if (deal.best && deal.cost != null) {
      lines.push(
        clip(`店頭${money(deal.cost, cur)}→${CHANNEL_JA[deal.best.channel]}${money(deal.best.price, cur)}`, LINE + 4),
      );
    } else if (market) {
      lines.push(clip(`相場 ${marketRange(market)}`, LINE + 4));
    } else {
      lines.push(deal.reasons[0] ?? "相場: 取得できず");
    }
    const info: string[] = [];
    if (deal.best && deal.cost) info.push(`利益率${Math.round(deal.best.roi * 100).toString().replace("-", "−")}%`);
    if (market) {
      info.push(`確度${CONFIDENCE_JA[market.confidence]}`);
      if (SPEED_JA[market.sell_speed]) info.push(SPEED_JA[market.sell_speed]);
    }
    if (a.marketSource === "cache") info.push("保存済み相場");
    if (a.marketSource === "skipped") info.push("速報で判定");
    if (info.length) lines.push(clip(info.join("・"), LINE + 4));
    return lines.join("\n");
  },

  bought(item: InventoryItem, stockCount: number): string {
    return [
      "仕入れ登録 ✓",
      clip(recordName(item.record)),
      `${money(item.purchasePrice, item.currency)}・在庫 ${stockCount}枚`,
    ].join("\n");
  },
};

// ── 読み上げ（画面のないグラス用・「買い」の通知） ────────

export const speechText = {
  ready: () => "レコードスカウト、準備できました。ボタンか、査定、で撮影。長押しで連続スキャンです。",
  notFound: () => "レコードが見つかりませんでした。",
  error: (message: string) => `エラーです。${message}`,
  noCamera: () => "このグラスにはカメラがありません。",
  digStarted: () => "連続スキャンを始めます。止めるときは、ストップ、と言ってください。",
  digStopped: (scanned: number, buys: number) => `連続スキャンを終わります。${scanned}枚、買いは${buys}枚でした。`,

  /** 速報は「買い候補」のときだけ声に出す */
  quick(rec: Recognition, quick: Deal): string | null {
    if (!quick.best || quick.label !== "買い候補？") return null;
    return `${rec.title || rec.artist}、買い候補です。調べています。`;
  },

  result(a: Appraisal): string {
    const { deal, recognition: rec } = a;
    const name = rec.title || rec.artist || "この盤";
    const cur = rec.shop_currency;
    if (!deal.best) return `${name}、${deal.reasons[0] ?? "判定できません"}。`;
    const where = CHANNEL_JA[deal.best.channel];
    switch (deal.decision) {
      case "buy":
        return `買いです！${name}、${where}で利益およそ${spokenMoney(deal.best.profit, cur)}。`;
      case "maybe":
        return `要確認。${name}、${where}で利益${spokenMoney(deal.best.profit, cur)}ほど。`;
      default:
        return `${name}、見送り。`;
    }
  },

  bought(item: InventoryItem): string {
    return `${item.record.title || item.record.artist}を${spokenMoney(item.purchasePrice, item.currency)}で仕入れに登録しました。`;
  },
};
