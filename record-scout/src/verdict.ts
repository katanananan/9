import type { MarketReport, Recognition, Verdict, VerdictLevel } from "./types.js";

const JP_CONSUMPTION_TAX = 0.1;

/** 店頭価格 ÷ 相場 の境目（この比率以下ならそのランク） */
const THRESHOLDS: { max: number; level: VerdictLevel; label: string }[] = [
  { max: 0.7, level: "steal", label: "激安 ◎◎" },
  { max: 0.9, level: "good", label: "お買い得 ◎" },
  { max: 1.1, level: "fair", label: "相場並み ○" },
  { max: 1.35, level: "pricey", label: "やや高い △" },
  { max: Number.POSITIVE_INFINITY, level: "overpriced", label: "割高 ×" },
];

/** 値札が税抜（日本円）なら税込に直す。相場（落札額など）は税込で比べるため */
export function effectiveShopPrice(rec: Recognition): number | null {
  if (rec.shop_price == null || rec.shop_price <= 0) return null;
  if (rec.tax_included === "no" && rec.shop_currency.toUpperCase() === "JPY") {
    return Math.round(rec.shop_price * (1 + JP_CONSUMPTION_TAX));
  }
  return rec.shop_price;
}

function unknown(shopPrice: number | null, note: string): Verdict {
  return { level: "unknown", label: "判定なし", shopPrice, ratio: null, margin: null, note };
}

/** 店頭価格と相場を比べて「買いか」を判定する */
export function judge(rec: Recognition, market: MarketReport | null): Verdict {
  const shopPrice = effectiveShopPrice(rec);
  if (!market) return unknown(shopPrice, "相場が取れませんでした");
  if (shopPrice == null) return unknown(null, "値札が読めませんでした");
  if (market.typical == null || market.typical <= 0) {
    return unknown(shopPrice, "相場データが足りません");
  }
  if (rec.shop_currency.toUpperCase() !== market.currency.toUpperCase()) {
    return unknown(shopPrice, `通貨が違います（店頭 ${rec.shop_currency} / 相場 ${market.currency}）`);
  }

  const ratio = shopPrice / market.typical;
  const margin = Math.round(market.typical - shopPrice);
  // 相場の下限より安ければ、比率に関係なく「激安」
  const t =
    market.low != null && shopPrice < market.low
      ? THRESHOLDS[0]
      : THRESHOLDS.find((x) => ratio <= x.max)!;
  const note =
    market.confidence === "low" ? "相場の確度が低いので参考程度に" : "";
  return {
    level: t.level,
    label: t.label,
    shopPrice,
    ratio: Math.round(ratio * 100) / 100,
    margin,
    note,
  };
}
