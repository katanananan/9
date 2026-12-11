import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { AppraisalError } from "../src/claude.js";
import { Inventory } from "../src/inventory.js";
import { buildListingPrompt, enforceLimits, generateListing } from "../src/listing.js";
import { Collection } from "../src/store.js";
import type { InventoryItem, ListingKit } from "../src/types.js";
import { appraisal } from "./fixtures.js";

const kit = (o: Partial<ListingKit> = {}): ListingKit => ({
  recommended_channel: "yahoo",
  reason: "",
  prices: [],
  yahoo_title: "あ".repeat(70),
  mercari_title: "い".repeat(50),
  ja_description: "",
  hashtags: ["#YMO", "テクノポップ", "#a", "b", "c", "d"],
  en_title: "x".repeat(90),
  en_description: "",
  discogs_comments: "",
  photo_checklist: [],
  shipping_note: "",
  ...o,
});

test("タイトルの文字数上限とハッシュタグを整える", () => {
  const k = enforceLimits(kit());
  assert.equal(Array.from(k.yahoo_title).length, 65);
  assert.equal(Array.from(k.mercari_title).length, 40);
  assert.equal(k.en_title.length, 80);
  assert.deepEqual(k.hashtags, ["YMO", "テクノポップ", "a", "b", "c"]);
});

async function item(): Promise<InventoryItem> {
  const inv = new Inventory(new Collection<InventoryItem>(null));
  return inv.buy("u", appraisal());
}

test("プロンプトに盤の情報・状態・相場・手数料が入る", async () => {
  const p = buildListingPrompt(await item(), "JPY");
  for (const s of ["Solid State Survivor", "ALR-6022", "帯付き", "Very Good Plus (VG+)", "5200", "purchase_price", "手数料"]) {
    assert.ok(p.includes(s), `missing ${s}\n${p}`);
  }
});

function fakeClient(response: object) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: { messages: { parse: async (params: Record<string, unknown>) => { calls.push(params); return response; } } },
  } as unknown as Anthropic;
  return { client, calls };
}

test("出品データの生成", async () => {
  const { client, calls } = fakeClient({ stop_reason: "end_turn", parsed_output: kit() });
  const k = await generateListing(await item(), { client });
  assert.equal(Array.from(k.mercari_title).length, 40);
  assert.equal(calls[0].model, "claude-opus-5-5");
  assert.ok(calls[0].output_config);
});

test("拒否・構造化出力なしは AppraisalError", async () => {
  const it = await item();
  await assert.rejects(generateListing(it, { client: fakeClient({ stop_reason: "refusal", parsed_output: null }).client }), AppraisalError);
  await assert.rejects(generateListing(it, { client: fakeClient({ stop_reason: "max_tokens", parsed_output: null }).client }), AppraisalError);
});
