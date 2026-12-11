import type { Appraisal, MarketReport, Recognition } from "./types.js";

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

/** 読み上げ用（「3800円」のように TTS が読みやすい形） */
export function spokenMoney(value: number | null | undefined, currency: string): string {
  if (value == null) return "不明";
  const n = Math.round(value);
  return currency.toUpperCase() === "JPY" ? `${n}円` : `${n} ${currency}`;
}

export function recordName(rec: Recognition): string {
  if (rec.artist && rec.title) return `${rec.artist} / ${rec.title}`;
  return rec.title || rec.artist || "不明な盤";
}

/** グラス用の 2 行: 1 行目はタイトル、2 行目はアーティストと盤の属性 */
export function recordLines(rec: Recognition): [string, string] {
  const first = rec.title || rec.artist || "不明な盤";
  const second = [rec.title ? rec.artist : "", editionTags(rec)].filter(Boolean).join(" ");
  return [clip(first), clip(second)];
}

/** 盤の属性（LP・日本盤・帯付など）を短く */
export function editionTags(rec: Recognition): string {
  const tags = [
    rec.media !== "unknown" && rec.media !== "other" ? rec.media : "",
    rec.pressing,
    rec.obi === "yes" ? "帯付" : rec.obi === "no" ? "帯なし" : "",
    rec.catalog_number,
  ].filter(Boolean);
  return tags.join(" ");
}

export function marketRange(m: MarketReport): string {
  if (m.low == null && m.high == null) return money(m.typical, m.currency);
  return `${money(m.low, m.currency)}〜${money(m.high, m.currency)}`;
}

const CONFIDENCE_JA = { high: "高", medium: "中", low: "低" } as const;

// ── グラス表示 ──────────────────────────────────────────

export const glassesText = {
  ready: () => "Record Scout\nボタン or「査定」で撮影",
  capturing: () => "撮影中…",
  recognizing: () => "読み取り中…",
  notFound: () => "レコードが見つかりません\nジャケか値札を正面から",
  busy: () => "査定中です。お待ちください",
  error: (message: string) => `エラー\n${clip(message, LINE * 2)}`,

  recognized(rec: Recognition): string {
    const shop =
      rec.shop_price != null ? `店頭 ${money(rec.shop_price, rec.shop_currency)}` : "値札なし";
    return [...recordLines(rec), shop, "相場を調べています…"].filter(Boolean).join("\n");
  },

  result(a: Appraisal): string {
    const { recognition: rec, market, verdict } = a;
    const lines = recordLines(rec).filter(Boolean);
    if (market) {
      lines.push(
        clip(`相場 ${marketRange(market)}（中 ${money(market.typical, market.currency)}）`, LINE + 6),
      );
    } else {
      lines.push("相場: 取得できず");
    }
    if (verdict.shopPrice != null) {
      lines.push(`店頭 ${money(verdict.shopPrice, rec.shop_currency)} → ${verdict.label}`);
    } else {
      lines.push(verdict.note || "値札なし");
    }
    if (verdict.margin != null && market) {
      const sign = verdict.margin >= 0 ? "+" : "−";
      lines.push(
        `差額 ${sign}${money(Math.abs(verdict.margin), market.currency)}・確度 ${CONFIDENCE_JA[market.confidence]}`,
      );
    }
    return lines.join("\n");
  },
};

// ── 読み上げ（画面のないグラス用） ──────────────────────

export const speechText = {
  ready: () => "レコードスカウト、準備できました。ボタンを押すか、査定、と言ってください。",
  capturing: () => "撮影します。",
  notFound: () => "レコードが見つかりませんでした。ジャケットか値札を正面から写してください。",
  busy: () => "いま査定中です。",
  error: (message: string) => `エラーです。${message}`,

  recognized(rec: Recognition): string {
    const shop =
      rec.shop_price != null ? `店頭価格は${spokenMoney(rec.shop_price, rec.shop_currency)}。` : "";
    return `${recordName(rec).replace(" / ", "、")}。${shop}相場を調べます。`;
  },

  result(a: Appraisal): string {
    const { market, verdict, recognition: rec } = a;
    if (!market || market.typical == null) return "相場が見つかりませんでした。";
    const parts = [`相場はおよそ${spokenMoney(market.typical, market.currency)}。`];
    if (verdict.level !== "unknown" && verdict.shopPrice != null) {
      parts.push(`店頭${spokenMoney(verdict.shopPrice, rec.shop_currency)}なので、${verdict.label.replace(/\s*[◎○△×]+$/u, "")}です。`);
    }
    if (market.confidence === "low") parts.push("ただし確度は低めです。");
    return parts.join("");
  },
};
