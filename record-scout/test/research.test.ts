import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { buildResearchPrompt, buildTools, REPORT_TOOL, researchMarket } from "../src/research.js";
import { market, rec } from "./fixtures.js";

type Resp = Partial<Anthropic.Beta.BetaMessage>;

/** client.beta.messages.create だけを持つ偽クライアント */
function fakeClient(responses: Resp[]) {
  const calls: any[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: any) => {
          calls.push(structuredClone(params));
          const r = responses.shift();
          if (!r) throw new Error("no more responses");
          return { container: null, stop_details: null, ...r };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

const search = { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "x" } };
const report = (input: unknown) => ({ type: "tool_use", id: "t1", name: REPORT_TOOL, input });

test("report_market_price の入力をそのまま結果にする", async () => {
  const { client, calls } = fakeClient([
    { stop_reason: "tool_use", content: [search, search, report(market())] as any },
  ]);
  const out = await researchMarket(rec(), null, { client, currency: "JPY" });
  assert.equal(out.report.typical, 5200);
  assert.equal(out.searches, 2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].output_config.effort, "medium");
});

test("pause_turn は続きを依頼し、コンテナ ID を引き継ぐ。ツール未呼び出しなら 1 回だけ促す", async () => {
  const { client, calls } = fakeClient([
    { stop_reason: "pause_turn", content: [search] as any, container: { id: "c1" } as any },
    { stop_reason: "end_turn", content: [{ type: "text", text: "調べました" }] as any },
    { stop_reason: "tool_use", content: [report(market({ typical: 4800 }))] as any },
  ]);
  const out = await researchMarket(rec(), null, { client });
  assert.equal(out.report.typical, 4800);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].container, "c1");
  assert.equal(calls[1].messages.at(-1).role, "assistant");
  assert.match(calls[2].messages.at(-1).content, new RegExp(REPORT_TOOL));
});

test("スキーマに合わない報告はエラーで返して直してもらう", async () => {
  const { client, calls } = fakeClient([
    { stop_reason: "tool_use", content: [report({ typical: "高い" })] as any },
    { stop_reason: "tool_use", content: [report(market())] as any },
  ]);
  const out = await researchMarket(rec(), null, { client });
  assert.equal(out.report.typical, 5200);
  const last = calls[1].messages.at(-1);
  assert.equal(last.content[0].type, "tool_result");
  assert.equal(last.content[0].is_error, true);
});

test("拒否されたら AppraisalError", async () => {
  const { client } = fakeClient([{ stop_reason: "refusal", content: [] }]);
  await assert.rejects(researchMarket(rec(), null, { client }), /refused/);
});

test("ツールを呼ばないまま終わり続けたら諦める", async () => {
  const { client, calls } = fakeClient([
    { stop_reason: "end_turn", content: [{ type: "text", text: "a" }] as any },
    { stop_reason: "end_turn", content: [{ type: "text", text: "b" }] as any },
  ]);
  await assert.rejects(researchMarket(rec(), null, { client }), /without a report/);
  assert.equal(calls.length, 2);
});

test("strict ツールのスキーマに API が受け付けない制約が残っていない", () => {
  const [web, tool] = buildTools() as any[];
  assert.equal(web.type, "web_search_20260318");
  assert.equal(tool.strict, true);
  const json = JSON.stringify(tool.input_schema);
  for (const kw of ['"minimum"', '"maximum"', '"minLength"', '"maxLength"', '"$schema"', '"oneOf"']) {
    assert.ok(!json.includes(kw), `${kw} が残っている`);
  }
  // 全プロパティ必須・追加プロパティなし
  assert.equal(tool.input_schema.additionalProperties, false);
  assert.deepEqual(
    [...tool.input_schema.required].sort(),
    Object.keys(tool.input_schema.properties).sort(),
  );
});

test("プロンプトに盤の情報と Discogs の候補が入る", () => {
  const p = buildResearchPrompt(rec(), { releaseId: 1, title: "YMO - SSS", url: "u", country: "Japan", year: "1979", catno: "ALR-6022", have: 1, want: 2, lowestPrice: 3000, lowestPriceCurrency: "JPY", numForSale: 5, suggestions: [] }, "JPY");
  assert.match(p, /ALR-6022/);
  assert.match(p, /Discogs API/);
  assert.match(p, /JPY/);
});
