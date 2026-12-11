import assert from "node:assert/strict";
import { test } from "node:test";
import { appraise, reResearch, type AppraiseDeps } from "../src/appraise.js";
import { AppraisalError } from "../src/claude.js";
import { PriceCache } from "../src/priceCache.js";
import { KeyValue } from "../src/store.js";
import type { ProgressEvent } from "../src/types.js";
import { market, rec } from "./fixtures.js";

const img = { data: "", mediaType: "image/jpeg" as const, width: 1, height: 1 };
const deps = (o: Partial<AppraiseDeps> = {}): Partial<AppraiseDeps> => ({
  prepare: async () => img,
  thumbnail: async () => "data:image/jpeg;base64,xx",
  recognize: async () => rec(),
  discogs: async () => null,
  research: async () => ({ report: market(), searches: 3 }),
  cache: null,
  ...o,
});
const photo = Buffer.from("x");

test("読み取り → 速報 → 調査 → 判定の順に進捗が出る", async () => {
  const events: ProgressEvent["stage"][] = [];
  const a = await appraise(photo, (e) => events.push(e.stage), deps(), { researchMode: "all", shop: "A店" });
  assert.deepEqual(events, ["recognizing", "quick", "researching", "done"]);
  assert.equal(a.market?.typical, 5200);
  assert.equal(a.marketSource, "research");
  assert.equal(a.shop, "A店");
  assert.equal(a.deal.preliminary, false);
  assert.equal(a.deal.best?.channel, "yahoo");
  assert.equal(a.thumbnail, "data:image/jpeg;base64,xx");
});

test("同じ盤は 2 回目から保存済みの相場で一瞬", async () => {
  const cache = new PriceCache(new KeyValue(null), 14);
  let researched = 0;
  const d = deps({ cache, research: async () => { researched++; return { report: market(), searches: 1 }; } });
  await appraise(photo, undefined, d, { researchMode: "all" });
  const events: ProgressEvent["stage"][] = [];
  const a = await appraise(photo, (e) => events.push(e.stage), d, { researchMode: "all" });
  assert.equal(researched, 1);
  assert.deepEqual(events, ["recognizing", "quick", "done"]);
  assert.equal(a.marketSource, "cache");
  assert.ok(a.cachedAt);
  assert.equal(a.market?.typical, 5200);
});

test("promising モード: 速報で明らかに儲からない盤は Web で調べない", async () => {
  let researched = false;
  const a = await appraise(photo, undefined, deps({
    recognize: async () => rec({ shop_price: 9000, quick_estimate: 3000 }),
    research: async () => { researched = true; return { report: market(), searches: 1 }; },
  }), { researchMode: "promising" });
  assert.equal(researched, false);
  assert.equal(a.marketSource, "skipped");
  assert.equal(a.market, null);
  assert.equal(a.deal, a.quick);
  assert.equal(a.deal.decision, "pass");
});

test("promising モードでも見込みのある盤は調べる", async () => {
  const a = await appraise(photo, undefined, deps({
    recognize: async () => rec({ shop_price: 1000, quick_estimate: 3000 }),
  }), { researchMode: "promising" });
  assert.equal(a.marketSource, "research");
});

test("レコードが無ければ調査しない", async () => {
  let researched = false;
  const events: ProgressEvent["stage"][] = [];
  const a = await appraise(photo, (e) => events.push(e.stage), deps({
    recognize: async () => rec({ found: false }),
    research: async () => { researched = true; return { report: market(), searches: 0 }; },
  }), { researchMode: "all" });
  assert.equal(researched, false);
  assert.deepEqual(events, ["recognizing", "done"]);
  assert.equal(a.market, null);
  assert.match(a.verdict.note, /見つかりません/);
});

test("相場調査が失敗しても速報で返す", async () => {
  const a = await appraise(photo, undefined, deps({
    recognize: async () => rec({ shop_price: 2000, quick_estimate: 6000 }),
    research: async () => { throw new AppraisalError("x", "相場をまとめられませんでした"); },
  }), { researchMode: "all" });
  assert.equal(a.market, null);
  assert.equal(a.marketSource, "failed");
  assert.equal(a.error, "相場をまとめられませんでした");
  assert.equal(a.deal.preliminary, true);
  assert.equal(a.recognition.title, "Solid State Survivor");
});

test("Discogs の失敗は無視して続ける", async () => {
  let gotDiscogs: unknown = "unset";
  await appraise(photo, undefined, deps({
    discogs: async () => { throw new Error("HTTP 500"); },
    research: async (_r, d) => { gotDiscogs = d; return { report: market(), searches: 1 }; },
  }), { researchMode: "all" });
  assert.equal(gotDiscogs, null);
});

test("読み取りの失敗は例外", async () => {
  await assert.rejects(
    appraise(photo, undefined, deps({ recognize: async () => { throw new Error("boom"); } })),
    /boom/,
  );
});

test("速報の途中で止める（ディグ中の重複）と相場調査はしない", async () => {
  let researched = false;
  await assert.rejects(
    appraise(photo, (e) => { if (e.stage === "quick") throw new Error("dup"); }, deps({
      research: async () => { researched = true; return { report: market(), searches: 1 }; },
    }), { researchMode: "all" }),
    /dup/,
  );
  assert.equal(researched, false);
});

test("「詳しく調べる」で速報だけの盤を調べ直す", async () => {
  const skipped = await appraise(photo, undefined, deps({
    recognize: async () => rec({ shop_price: 9000, quick_estimate: 3000 }),
  }), { researchMode: "promising" });
  const cache = new PriceCache(new KeyValue(null), 14);
  const a = await reResearch(skipped, {
    cache,
    research: async () => ({ report: market({ typical: 20000 }), searches: 2 }),
  });
  assert.equal(a.id, skipped.id);
  assert.equal(a.marketSource, "research");
  assert.equal(a.deal.decision, "buy");
  assert.ok(await cache.get(a.recognition));
});
