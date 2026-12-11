import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express from "express";
import { DiscogsError } from "../src/discogs.js";
import { Services } from "../src/services.js";
import type { InventoryItem, ListingKit } from "../src/types.js";
import { mountWebRoutes, tokenAuthorizer } from "../src/web/routes.js";
import { market, rec } from "./fixtures.js";

let base = "";
let server: ReturnType<express.Express["listen"]>;
let discogsFails = false;
let recognizeFails = false;

const kit: ListingKit = {
  recommended_channel: "yahoo", reason: "", prices: [{ channel: "discogs", list_price: 7000, start_price: null, note: "" }],
  yahoo_title: "YMO ソリッド・ステイト・サヴァイヴァー 帯付", mercari_title: "YMO", ja_description: "", hashtags: [],
  en_title: "", en_description: "", discogs_comments: "", photo_checklist: [], shipping_note: "",
};

const services = new Services(null, {
  appraise: {
    prepare: async () => ({ data: "", mediaType: "image/jpeg", width: 1, height: 1 }),
    thumbnail: async () => "data:image/jpeg;base64,xx",
    recognize: async () => {
      if (recognizeFails) throw new Error("boom");
      return rec({ shop_price: 2000, quick_estimate: 5000 });
    },
    discogs: async () => ({
      releaseId: 99, title: "", url: "", country: "", year: "", catno: "", have: null, want: null,
      lowestPrice: null, lowestPriceCurrency: null, numForSale: null, suggestions: [],
    }),
    research: async () => ({ report: market({ typical: 6000 }), searches: 1 }),
  },
  inventory: {
    generateListing: async () => kit,
    createDiscogsListing: async () => {
      if (discogsFails) throw new DiscogsError(401, "You must authenticate");
      return { listingId: 555 };
    },
  },
});

before(async () => {
  const app = express();
  mountWebRoutes(app, { services, authorize: tokenAuthorizer("secret") });
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const H = { "X-Access-Token": "secret", "Content-Type": "application/json" };
async function api<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(`${base}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : null) as T };
}
async function scan(): Promise<string[]> {
  const res = await fetch(`${base}/api/appraise?token=secret`, {
    method: "POST",
    headers: { "Content-Type": "image/jpeg" },
    body: new Uint8Array(200_000), // express.json の既定上限(100KB)より大きい
  });
  assert.equal(res.status, 200);
  return (await res.text()).trim().split("\n");
}

test("画面が返る", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Record Scout/);
});

test("合言葉がないと 401", async () => {
  assert.equal((await fetch(`${base}/api/scans`)).status, 401);
  assert.equal((await fetch(`${base}/api/inventory`)).status, 401);
  const res = await fetch(`${base}/api/appraise`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: new Uint8Array([1]) });
  assert.equal(res.status, 401);
});

test("空のボディは 400", async () => {
  const res = await fetch(`${base}/api/appraise?token=secret`, { method: "POST", headers: { "Content-Type": "image/jpeg" } });
  assert.equal(res.status, 400);
});

test("店を設定 → 査定（NDJSON）→ 仕入れ → 出品 → 売却 → 収支・CSV", async () => {
  assert.equal((await api("PUT", "/api/settings", { shop: "  下北沢 A店  " })).data.shop, "下北沢 A店");
  const settings = (await api("GET", "/api/settings")).data;
  assert.deepEqual(settings.channels, ["yahoo", "mercari", "discogs", "ebay"]);
  assert.ok(settings.conditions.includes("Very Good Plus (VG+)"));

  const lines = (await scan()).map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((e) => e.stage), ["recognizing", "quick", "researching", "done"]);
  assert.equal(lines[1].quick.label, "買い候補？");
  const done = lines[3].appraisal;
  assert.equal(done.deal.decision, "buy");
  assert.equal(done.shop, "下北沢 A店");

  const scans = (await api("GET", "/api/scans")).data.items;
  assert.equal(scans.length, 1);
  assert.equal(scans[0].bought, false);

  const bought = await api<InventoryItem>("POST", `/api/scans/${done.id}/buy`, { price: 1800 });
  assert.equal(bought.status, 200);
  assert.equal(bought.data.purchasePrice, 1800);
  assert.equal(bought.data.shop, "下北沢 A店");
  assert.equal((await api("GET", "/api/scans")).data.items[0].bought, true);
  const id = bought.data.id;

  const patched = await api<InventoryItem>("PATCH", `/api/inventory/${id}`, {
    condition: { media: "Near Mint (NM or M-)", notes: "試聴済み" },
  });
  assert.equal(patched.data.condition.media, "Near Mint (NM or M-)");
  assert.equal((await api("PATCH", `/api/inventory/${id}`, { condition: { media: "最高" } })).status, 400);

  assert.equal((await api<InventoryItem>("POST", `/api/inventory/${id}/listing`)).data.listing?.yahoo_title, kit.yahoo_title);

  discogsFails = true;
  const failed = await api("POST", `/api/inventory/${id}/discogs`, {});
  assert.equal(failed.status, 502);
  assert.match(failed.data.error, /Discogs エラー \(HTTP 401\)/);
  discogsFails = false;

  const listed = await api<InventoryItem>("POST", `/api/inventory/${id}/discogs`, { status: "Draft" });
  assert.equal(listed.data.status, "listed");
  assert.equal(listed.data.listed?.price, 7000);
  assert.equal(listed.data.listed?.discogsListingId, 555);

  assert.equal((await api("POST", `/api/inventory/${id}/sold`, { channel: "fax", price: 1 })).status, 400);
  const sold = await api<InventoryItem>("POST", `/api/inventory/${id}/sold`, { channel: "discogs", price: "7000" });
  assert.equal(sold.data.status, "sold");
  assert.equal(sold.data.sale?.profit, 7000 - 840 - 150 - 1800);

  const stats = (await api("GET", "/api/stats")).data;
  assert.equal(stats.realizedProfit, 4210);
  assert.deepEqual((await api("GET", "/api/inventory?status=sold")).data.items.map((x: InventoryItem) => x.id), [id]);
  assert.deepEqual((await api("GET", "/api/inventory?status=stock")).data.items, []);

  const csv = await fetch(`${base}/api/export.csv?token=secret`);
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(await csv.text(), /下北沢 A店,Yellow Magic Orchestra,Solid State Survivor,ALR-6022,1800,売却済,discogs,7000,7000,840,150,4210,/);

  assert.equal((await api("DELETE", `/api/inventory/${id}`)).status, 200);
  assert.equal((await api("GET", `/api/inventory/${id}`)).status, 404);
});

test("同じ盤の 2 回目は保存済み相場で一瞬", async () => {
  const stages = (await scan()).map((l) => JSON.parse(l).stage);
  assert.deepEqual(stages, ["recognizing", "quick", "done"]);
});

test("査定の失敗は error 行で返す", async () => {
  recognizeFails = true;
  const lines = (await scan()).map((l) => JSON.parse(l));
  recognizeFails = false;
  assert.equal(lines.at(-1).stage, "error");
});

test("知らないスキャン・在庫は 404", async () => {
  assert.equal((await api("POST", "/api/scans/nope/buy", {})).status, 404);
  assert.equal((await api("POST", "/api/scans/nope/research")).status, 404);
  assert.equal((await api("POST", "/api/inventory/nope/listing")).status, 404);
});
