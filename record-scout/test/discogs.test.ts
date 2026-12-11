import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { config } from "../src/config.js";
import { buildSearchQueries, lookupDiscogs, pickResult } from "../src/discogs.js";
import { rec } from "./fixtures.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  config.discogsToken = "";
});

test("バーコード → 品番 → 名前の順で探す", () => {
  const q = buildSearchQueries(rec({ barcode: "4 988006 123456" }));
  assert.deepEqual(q[0], { barcode: "4988006123456" });
  assert.deepEqual(q[1], { catno: "ALR-6022", artist: "Yellow Magic Orchestra" });
  assert.deepEqual(q.at(-1), { artist: "Yellow Magic Orchestra", release_title: "Solid State Survivor" });
});

test("日本盤なら Japan の盤を優先", () => {
  const results = [{ id: 1, title: "US", country: "US" }, { id: 2, title: "JP", country: "Japan" }];
  assert.equal(pickResult(results, rec())?.id, 2);
  assert.equal(pickResult(results, rec({ pressing: "US盤", obi: "no" }))?.id, 1);
});

test("トークンが無ければ何もしない", async () => {
  globalThis.fetch = (() => { throw new Error("呼ばれてはいけない"); }) as typeof fetch;
  assert.equal(await lookupDiscogs(rec()), null);
});

test("検索・マーケット情報をまとめる（推奨価格が取れなくても続ける）", async () => {
  config.discogsToken = "tok";
  const seen: string[] = [];
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push(url.pathname);
    assert.equal((init?.headers as Record<string, string>).Authorization, "Discogs token=tok");
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname === "/database/search") {
      return json({ results: [{ id: 42, title: "YMO - SSS", country: "Japan", year: "1979", catno: "ALR-6022", uri: "/release/42-x", community: { have: 900, want: 150 } }] });
    }
    if (url.pathname === "/marketplace/stats/42") {
      assert.equal(url.searchParams.get("curr_abbr"), "JPY");
      return json({ lowest_price: { value: 3500, currency: "JPY" }, num_for_sale: 7 });
    }
    return json({ message: "seller settings required" }, 401);
  }) as typeof fetch;

  const d = await lookupDiscogs(rec());
  assert.ok(d);
  assert.equal(d.releaseId, 42);
  assert.equal(d.url, "https://www.discogs.com/release/42-x");
  assert.equal(d.lowestPrice, 3500);
  assert.equal(d.numForSale, 7);
  assert.equal(d.want, 150);
  assert.deepEqual(d.suggestions, []);
  assert.ok(seen.includes("/marketplace/price_suggestions/42"));
});
