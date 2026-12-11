import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateDeal } from "../src/deal.js";
import type { NewListing } from "../src/discogs.js";
import { Inventory, InventoryError } from "../src/inventory.js";
import { Collection } from "../src/store.js";
import type { InventoryItem, ListingKit } from "../src/types.js";
import { appraisal, market, rec } from "./fixtures.js";

const kit: ListingKit = {
  recommended_channel: "ebay",
  reason: "帯付き日本盤は海外で高い",
  prices: [
    { channel: "ebay", list_price: 9800, start_price: null, note: "" },
    { channel: "discogs", list_price: 8800, start_price: null, note: "" },
  ],
  yahoo_title: "YMO",
  mercari_title: "YMO",
  ja_description: "説明",
  hashtags: [],
  en_title: "YMO",
  en_description: "desc",
  discogs_comments: "OBI, Japan press",
  photo_checklist: [],
  shipping_note: "",
};

function setup() {
  const posted: NewListing[] = [];
  const inv = new Inventory(new Collection<InventoryItem>(null), {
    generateListing: async () => kit,
    createDiscogsListing: async (l) => { posted.push(l); return { listingId: 123 }; },
  });
  return { inv, posted };
}

test("仕入れ: 税抜き値札は税込にし、同じスキャンは二重登録しない", async () => {
  const { inv } = setup();
  const r = rec({ shop_price: 3000, tax_included: "no" });
  const a = appraisal({ recognition: r, market: market({ typical: 8000 }), discogs: null });
  a.deal = evaluateDeal(r, a.market);
  const item = await inv.buy("u", a);
  assert.equal(item.purchasePrice, 3300);
  assert.equal(item.status, "stock");
  assert.equal(item.shop, "テスト店");
  assert.equal(item.condition.extras, "帯付き");
  assert.equal(item.expected?.profit, 8000 - 800 - 150 - 3300);
  assert.equal((await inv.buy("u", a)).id, item.id);
  assert.equal((await inv.list("u")).length, 1);
});

test("値札が読めなければ金額が必要", async () => {
  const { inv } = setup();
  await assert.rejects(inv.buy("u", appraisal({ recognition: rec({ shop_price: null }) })), InventoryError);
  const item = await inv.buy("u", appraisal({ id: "a2", recognition: rec({ shop_price: null }) }), { price: 1500 });
  assert.equal(item.purchasePrice, 1500);
});

test("仕入れ値・状態の修正で見込み利益を計算し直す", async () => {
  const { inv } = setup();
  const item = await inv.buy("u", appraisal({ recognition: rec({ shop_price: 3000 }) }));
  const before = item.expected!.profit;
  const updated = await inv.update("u", item.id, {
    purchasePrice: 2000,
    condition: { media: "Near Mint (NM or M-)", notes: "試聴済み" },
  });
  assert.equal(updated.expected!.profit, before + 1000);
  assert.equal(updated.condition.media, "Near Mint (NM or M-)");
  assert.equal(updated.condition.sleeve, "Very Good Plus (VG+)");
  await assert.rejects(inv.update("u", item.id, { condition: { media: "ピカピカ" } }), /盤の状態/);
  await assert.rejects(inv.update("other", item.id, {}), (e: InventoryError) => e.status === 404);
});

test("出品データを作って Discogs に下書き出品", async () => {
  const { inv, posted } = setup();
  const a = appraisal();
  a.discogs = {
    releaseId: 4242, title: "", url: "", country: "Japan", year: "1979", catno: "ALR-6022",
    have: null, want: null, lowestPrice: null, lowestPriceCurrency: null, numForSale: null, suggestions: [],
  };
  const item = await inv.buy("u", a);
  await inv.makeListing("u", item.id);
  const listed = await inv.listOnDiscogs("u", item.id);
  assert.equal(posted.length, 1);
  assert.deepEqual(
    { ...posted[0] },
    {
      releaseId: 4242,
      condition: "Very Good Plus (VG+)",
      sleeveCondition: "Very Good Plus (VG+)",
      price: 8800,
      status: "Draft",
      comments: "OBI, Japan press",
      allowOffers: true,
      externalId: item.id,
    },
  );
  assert.equal(listed.status, "listed");
  assert.equal(listed.listed?.channel, "discogs");
  assert.equal(listed.listed?.discogsListingId, 123);
});

test("Discogs のリリース ID が無ければ出品できない", async () => {
  const { inv, posted } = setup();
  const item = await inv.buy("u", appraisal());
  await assert.rejects(inv.listOnDiscogs("u", item.id, { price: 5000 }), /リリース ID/);
  assert.equal(posted.length, 0);
});

test("売れたら手数料・送料を引いて利益を確定し、収支に出る", async () => {
  const { inv } = setup();
  const a1 = await inv.buy("u", appraisal({ id: "s1", recognition: rec({ shop_price: 3000 }) }));
  const a2 = await inv.buy("u", appraisal({ id: "s2", recognition: rec({ shop_price: 1000 }) }));
  await inv.markListed("u", a1.id, { channel: "yahoo", price: 6000 });
  const sold = await inv.markSold("u", a1.id, { channel: "yahoo", price: 7000, fixedCost: 210 });
  assert.deepEqual(
    { ...sold.sale, soldAt: "" },
    { channel: "yahoo", price: 7000, fee: 700, fixedCost: 210, profit: 7000 - 700 - 210 - 3000, soldAt: "" },
  );
  await assert.rejects(inv.markListed("u", a1.id, { channel: "yahoo", price: 1 }), /売却済み/);

  const s = await inv.stats("u");
  assert.deepEqual(s.counts, { stock: 1, listed: 0, sold: 1 });
  assert.equal(s.invested, 4000);
  assert.equal(s.stockCost, 1000);
  assert.equal(s.revenue, 7000);
  assert.equal(s.realizedProfit, 3090);
  assert.equal(s.realizedRoi, 1.03);
  assert.equal(s.expectedProfit, a2.expected!.profit);
  assert.deepEqual(s.byChannel, [{ channel: "yahoo", sold: 1, revenue: 7000, profit: 3090 }]);
});

test("CSV: BOM 付き、数式は無効化、カンマや改行は引用", async () => {
  const { inv } = setup();
  await inv.buy("u", appraisal({ recognition: rec({ title: "=HYPERLINK(\"x\")", artist: "A, B" }) }), { shop: "@shop" });
  const csv = await inv.csv("u");
  assert.ok(csv.startsWith("﻿仕入日,仕入先"));
  const row = csv.split("\r\n")[1];
  assert.match(row, /,'@shop,"A, B","'=HYPERLINK\(""x""\)",ALR-6022,3800,在庫,/);
});

test("削除", async () => {
  const { inv } = setup();
  const item = await inv.buy("u", appraisal());
  await inv.remove("u", item.id);
  await assert.rejects(inv.remove("u", item.id), (e: InventoryError) => e.status === 404);
});
