import assert from "node:assert/strict";
import { test } from "node:test";
import { clip, glassesText, money, speechText } from "../src/format.js";
import type { Appraisal } from "../src/types.js";
import { judge } from "../src/verdict.js";
import { market, rec } from "./fixtures.js";

function appraisal(overrides: Partial<Appraisal> = {}): Appraisal {
  const r = overrides.recognition ?? rec();
  const m = overrides.market === undefined ? market() : overrides.market;
  return {
    id: "1",
    createdAt: new Date().toISOString(),
    recognition: r,
    market: m,
    verdict: judge(r, m),
    discogs: null,
    timings: { recognizeMs: 1, researchMs: 1 },
    ...overrides,
  };
}

test("金額の表示", () => {
  assert.equal(money(3800, "JPY"), "¥3,800");
  assert.equal(money(38, "USD"), "$38");
  assert.equal(money(null, "JPY"), "?");
});

test("長い文字は省略", () => {
  assert.equal(clip("あいうえおかきくけこ", 5), "あいうえ…");
  assert.equal(clip("abc", 5), "abc");
});

test("グラスの結果表示", () => {
  const text = glassesText.result(appraisal());
  const lines = text.split("\n");
  assert.ok(lines.length <= 5, text);
  assert.equal(lines[0], "Solid State Survivor");
  assert.match(lines[1], /^Yellow Magic Orchestra LP/);
  assert.match(text, /相場 ¥4,000〜¥6,500（中 ¥5,200）/);
  assert.match(text, /店頭 ¥3,800 → 激安 ◎◎/);
  assert.match(text, /差額 \+¥1,400・確度 中/);
});

test("相場が取れなかったときの表示", () => {
  const text = glassesText.result(appraisal({ market: null }));
  assert.match(text, /相場: 取得できず/);
});

test("読み上げ文は TTS が読みやすい形", () => {
  const s = speechText.result(appraisal());
  assert.equal(s, "相場はおよそ5200円。店頭3800円なので、激安です。");
  assert.match(speechText.recognized(rec()), /^Yellow Magic Orchestra、Solid State Survivor。店頭価格は3800円。/);
});
