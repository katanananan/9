import assert from "node:assert/strict";
import { test } from "node:test";
import { PriceCache, priceKey } from "../src/priceCache.js";
import { KeyValue } from "../src/store.js";
import { market, rec } from "./fixtures.js";

test("品番は全角・記号・大文字小文字の違いを無視", () => {
  assert.equal(priceKey(rec({ catalog_number: "ＡＬＲ－６０２２" })), priceKey(rec({ catalog_number: "alr 6022" })));
});

test("帯の有無は別の盤として扱う", () => {
  assert.notEqual(priceKey(rec({ obi: "yes" })), priceKey(rec({ obi: "no" })));
});

test("品番が無ければアーティスト＋タイトル、どちらも無ければ保存しない", () => {
  assert.match(priceKey(rec({ catalog_number: "" })) ?? "", /^name:yellowmagicorchestra\|solidstatesurvivor\|LP/);
  assert.equal(priceKey(rec({ catalog_number: "", title: "" })), null);
});

test("保存期間を過ぎたら使わない", async () => {
  const cache = new PriceCache(new KeyValue(null), 14);
  await cache.set(rec(), market(), null);
  const now = Date.now();
  assert.ok(await cache.get(rec(), now + 13 * 86_400_000));
  assert.equal(await cache.get(rec(), now + 15 * 86_400_000), undefined);
  await cache.forget(rec());
  assert.equal(await cache.get(rec()), undefined);
});

test("PRICE_CACHE_DAYS=0 ならキャッシュしない", async () => {
  const cache = new PriceCache(new KeyValue(null), 0);
  await cache.set(rec(), market(), null);
  assert.equal(await cache.get(rec()), undefined);
});
