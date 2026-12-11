import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarketChannel } from "../src/types.js";
import { channelOption, evaluateDeal, evaluateQuick, worthResearching, type DealSettings } from "../src/deal.js";
import { market, rec } from "./fixtures.js";

const costs: DealSettings["channelCosts"] = {
  yahoo: { feeRate: 0.1, fixedCost: 150 },
  mercari: { feeRate: 0.1, fixedCost: 900 },
  discogs: { feeRate: 0.12, fixedCost: 150 },
  ebay: { feeRate: 0.16, fixedCost: 300 },
};
const settings: DealSettings = { minProfit: 1500, minRoi: 0.3, channelCosts: costs };
const ch = (channel: MarketChannel, typical: number) => ({ channel, typical, note: "" });

test("手取りと利益の計算", () => {
  const o = channelOption("yahoo", 10000, 6000, costs);
  assert.deepEqual(o, { channel: "yahoo", price: 10000, fee: 1000, fixedCost: 150, net: 8850, profit: 2850, roi: 0.48 });
});

test("一番儲かる販路で判定する（帯付き日本盤は eBay が高い）", () => {
  const m = market({ channels: [ch("yahoo", 8000), ch("ebay", 14000), ch("mercari", 9000), ch("shop", 20000)] });
  const d = evaluateDeal(rec({ shop_price: 6000 }), m, settings);
  assert.equal(d.best?.channel, "ebay");
  assert.equal(d.best?.profit, 14000 - 2240 - 300 - 6000);
  assert.equal(d.decision, "buy");
  // 中古店の販売価格（shop）は売り先にしない
  assert.ok(!d.options.some((o) => (o.channel as string) === "shop"));
  assert.deepEqual(d.options.map((o) => o.channel), ["ebay", "mercari", "yahoo"]);
});

test("販路別のデータが無ければ全体の中央値をヤフオク想定で使う", () => {
  const d = evaluateDeal(rec({ shop_price: 3000 }), market({ typical: 6000 }), settings);
  assert.equal(d.best?.channel, "yahoo");
  assert.equal(d.best?.profit, 6000 - 600 - 150 - 3000);
});

test("買い / 要確認 / 見送り", () => {
  const m = market({ typical: 10000, low: 8000 });
  assert.equal(evaluateDeal(rec({ shop_price: 5000 }), m, settings).decision, "buy");
  assert.equal(evaluateDeal(rec({ shop_price: 7000 }), m, settings).decision, "maybe"); // 利益 1850 だが利益率 26%
  assert.equal(evaluateDeal(rec({ shop_price: 8500 }), m, settings).decision, "pass");
});

test("確度が低い・売れ行きが遅いときは買いにしない", () => {
  const r = rec({ shop_price: 3000 });
  const low = evaluateDeal(r, market({ typical: 10000, confidence: "low" }), settings);
  assert.equal(low.decision, "maybe");
  assert.ok(low.reasons.some((x) => x.includes("確度")));
  assert.equal(evaluateDeal(r, market({ typical: 10000, sell_speed: "slow" }), settings).decision, "maybe");
});

test("下振れ（相場の下限）の利益も出す", () => {
  const d = evaluateDeal(rec({ shop_price: 5000 }), market({ typical: 10000, low: 4000 }), settings);
  assert.equal(d.worstProfit, 4000 - 400 - 150 - 5000);
  assert.ok(d.reasons.some((x) => x.includes("赤字")));
});

test("値札なし・相場なしは判定しない", () => {
  assert.equal(evaluateDeal(rec({ shop_price: null }), market(), settings).decision, "unknown");
  assert.equal(evaluateDeal(rec(), null, settings).decision, "unknown");
});

test("速報は知識の見当と Discogs 出品最安値から", () => {
  const discogs = {
    releaseId: 1, title: "", url: "", country: "", year: "", catno: "", have: null, want: null,
    lowestPrice: 9000, lowestPriceCurrency: "JPY", numForSale: 3, suggestions: [],
  };
  const q = evaluateQuick(rec({ shop_price: 3000, quick_estimate: 5000 }), discogs, settings);
  assert.equal(q.preliminary, true);
  assert.equal(q.best?.channel, "discogs");
  assert.equal(q.label, "買い候補？");
  assert.equal(evaluateQuick(rec({ shop_price: 9000, quick_estimate: 5000 }), null, settings).label, "見送り？");
  assert.equal(evaluateQuick(rec({ quick_estimate: null }), null, settings).decision, "unknown");
});

test("速報で明らかに儲からない盤は深く調べない", () => {
  // 見当 5,000 円を 1.5 倍に甘く見ても、店頭 9,000 円では利益が出ない
  assert.equal(worthResearching(evaluateQuick(rec({ shop_price: 9000, quick_estimate: 5000 }), null, settings), settings), false);
  // 1.5 倍なら届くかもしれない → 調べる
  assert.equal(worthResearching(evaluateQuick(rec({ shop_price: 4000, quick_estimate: 5000 }), null, settings), settings), true);
  // 見当が無ければ調べる
  assert.equal(worthResearching(evaluateQuick(rec({ quick_estimate: null }), null, settings), settings), true);
});
