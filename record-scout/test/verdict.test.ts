import assert from "node:assert/strict";
import { test } from "node:test";
import { effectiveShopPrice, judge } from "../src/verdict.js";
import { market, rec } from "./fixtures.js";

test("相場より安ければお買い得、差額はプラス", () => {
  const v = judge(rec({ shop_price: 4400 }), market({ low: 3000 }));
  assert.equal(v.level, "good");
  assert.equal(v.margin, 800);
  assert.equal(v.ratio, 0.85);
});

test("比率ごとのランク", () => {
  const m = market({ low: null, typical: 10000 });
  const level = (p: number) => judge(rec({ shop_price: p }), m).level;
  assert.equal(level(6000), "steal");
  assert.equal(level(8500), "good");
  assert.equal(level(10500), "fair");
  assert.equal(level(12000), "pricey");
  assert.equal(level(20000), "overpriced");
});

test("相場の下限より安ければ比率に関係なく激安", () => {
  const v = judge(rec({ shop_price: 3800 }), market({ low: 4000, typical: 5000 }));
  assert.equal(v.level, "steal");
});

test("税抜の値札は税込に直して比べる", () => {
  const r = rec({ shop_price: 5000, tax_included: "no" });
  assert.equal(effectiveShopPrice(r), 5500);
  assert.equal(judge(r, market()).shopPrice, 5500);
});

test("値札なし・相場なし・通貨違いは判定しない", () => {
  assert.equal(judge(rec({ shop_price: null }), market()).level, "unknown");
  assert.equal(judge(rec(), null).level, "unknown");
  assert.equal(judge(rec(), market({ typical: null })).level, "unknown");
  const v = judge(rec({ shop_currency: "USD" }), market());
  assert.equal(v.level, "unknown");
  assert.match(v.note, /通貨/);
});

test("確度が低いときは注意書き", () => {
  assert.match(judge(rec(), market({ confidence: "low" })).note, /確度/);
});
