import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateDeal, evaluateQuick } from "../src/deal.js";
import { clip, glassesText, money, signedMoney, speechText } from "../src/format.js";
import { appraisal, market, rec } from "./fixtures.js";

test("金額の表示", () => {
  assert.equal(money(3800, "JPY"), "¥3,800");
  assert.equal(money(38, "USD"), "$38");
  assert.equal(money(null, "JPY"), "?");
  assert.equal(signedMoney(-300, "JPY"), "−¥300");
  assert.equal(signedMoney(2300, "JPY"), "+¥2,300");
});

test("長い文字は省略", () => {
  assert.equal(clip("あいうえおかきくけこ", 5), "あいうえ…");
  assert.equal(clip("abc", 5), "abc");
});

test("グラスの最終結果: 判定と利益が 1 行目、5 行以内", () => {
  const r = rec({ shop_price: 6000 });
  const m = market({ channels: [{ channel: "ebay", typical: 14000, note: "" }], sell_speed: "fast" });
  const text = glassesText.result(appraisal({ recognition: r, market: m, deal: evaluateDeal(r, m) }), 12);
  const lines = text.split("\n");
  assert.ok(lines.length <= 5, text);
  assert.equal(lines[0], "#12 買い ◎ +¥5,460");
  assert.equal(lines[1], "Solid State Survivor");
  assert.match(lines[2], /^Yellow Magic Orchestra LP/);
  assert.equal(lines[3], "店頭¥6,000→eBay¥14,000");
  assert.equal(lines[4], "利益率91%・確度中・売れ行き速い");
});

test("速報の表示", () => {
  const r = rec({ shop_price: 3000, quick_estimate: 6000 });
  const text = glassesText.quick(r, evaluateQuick(r, null), true, 3);
  assert.match(text, /^#3 Solid State Survivor/);
  assert.match(text, /店頭 ¥3,000 速報~¥6,000/);
  assert.match(text, /速報: 買い候補？ \+¥2,250 相場を調査中…/);
});

test("読み上げ: 買いは販路と利益、見送りは短く", () => {
  const buy = appraisal({ recognition: rec({ shop_price: 2000 }), market: market({ typical: 6000 }) });
  buy.deal = evaluateDeal(buy.recognition, buy.market);
  assert.equal(speechText.result(buy), "買いです！Solid State Survivor、ヤフオクで利益およそ3250円。");
  const pass = appraisal({ recognition: rec({ shop_price: 9000 }) });
  pass.deal = evaluateDeal(pass.recognition, pass.market);
  assert.equal(speechText.result(pass), "Solid State Survivor、見送り。");
});

test("速報の読み上げは買い候補のときだけ", () => {
  const r = rec({ shop_price: 3000, quick_estimate: 6000 });
  assert.match(speechText.quick(r, evaluateQuick(r, null)) ?? "", /買い候補/);
  const r2 = rec({ shop_price: 9000, quick_estimate: 6000 });
  assert.equal(speechText.quick(r2, evaluateQuick(r2, null)), null);
});
