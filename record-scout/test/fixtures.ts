import { evaluateDeal, evaluateQuick } from "../src/deal.js";
import type { Appraisal, MarketReport, Recognition } from "../src/types.js";
import { judge } from "../src/verdict.js";

export function rec(overrides: Partial<Recognition> = {}): Recognition {
  return {
    found: true,
    media: "LP",
    artist: "Yellow Magic Orchestra",
    title: "Solid State Survivor",
    label: "Alfa",
    catalog_number: "ALR-6022",
    barcode: "",
    pressing: "日本盤",
    year: "1979",
    obi: "yes",
    shop_price: 3800,
    shop_currency: "JPY",
    price_tag_text: "¥3,800 税込 盤A ジャケB",
    tax_included: "yes",
    shop_condition: "盤A ジャケB",
    confidence: "high",
    search_query: "YMO Solid State Survivor ALR-6022 帯",
    quick_estimate: null,
    notes: "",
    ...overrides,
  };
}

export function market(overrides: Partial<MarketReport> = {}): MarketReport {
  return {
    matched_release: "YMO / Solid State Survivor (ALR-6022, 日本盤, 帯付)",
    currency: "JPY",
    low: 4000,
    typical: 5200,
    high: 6500,
    basis: "sold",
    sample_size: 12,
    channels: [],
    sell_speed: "normal",
    sources: [
      { site: "ヤフオク", url: "https://aucfan.com/x", price: 5000, kind: "sold", note: "帯付 美品" },
    ],
    summary: "帯付きの落札は 4,000〜6,500 円が中心。",
    caution: "",
    confidence: "medium",
    ...overrides,
  };
}

export function appraisal(overrides: Partial<Appraisal> = {}): Appraisal {
  const r = overrides.recognition ?? rec();
  const m = overrides.market === undefined ? market() : overrides.market;
  return {
    id: "a1",
    createdAt: new Date().toISOString(),
    shop: "テスト店",
    recognition: r,
    discogs: null,
    quick: evaluateQuick(r, null),
    market: m,
    marketSource: m ? "research" : "skipped",
    verdict: judge(r, m),
    deal: evaluateDeal(r, m),
    timings: { recognizeMs: 1, researchMs: 1 },
    ...overrides,
  };
}
