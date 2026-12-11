import type Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { z } from "zod";
import { AppraisalError, baseParams, getClient } from "./claude.js";
import { config } from "./config.js";
import {
  MarketReportSchema,
  type DiscogsSummary,
  type MarketReport,
  type Recognition,
} from "./types.js";

type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
type BetaToolUnion = Anthropic.Beta.BetaToolUnion;

export const REPORT_TOOL = "report_market_price";
const MAX_TURNS = 5;

const SYSTEM = `あなたは中古レコードの相場調査員です。客は店頭でレコードを手に取っていて、買うかどうかをすぐ決めたい。
Web 検索で「この盤が実際にいくらで取引されているか」を調べ、最後に ${REPORT_TOOL} ツールで報告します。

調べ方:
1. 同じ盤（品番・国・帯の有無・オリジナル／再発）の価格を探す。違う盤の価格は混ぜない。
   どうしても同じ盤のデータが無いときだけ近い盤で推定し、confidence を low にして caution に書く。
2. 実際に売れた価格を最優先する: ヤフオクの落札相場（オークファン等）、メルカリの売り切れ、Discogs の販売履歴、eBay の sold、popsike。
3. 次に出品中・店頭の価格: ディスクユニオン、Discogs マーケットプレイス、HMV record shop、レコファン など。新品で買える再発があればその価格も参考にする。
4. 価格はすべて {CURRENCY} に換算する（外貨は今のおおよその為替で）。送料・セット売り・極端な外れ値は除く。
5. typical は「状態が良い（VG+/EX、盤B 以上）単品」の中央値。帯付き・帯なしで相場が大きく違うなら、写真の盤に合う方を使う。
6. 客は転売目的で仕入れるので、channels には販路ごと（ヤフオク・メルカリ・Discogs・eBay）の売れ値を分けて入れる。
   日本盤の帯付きは海外（eBay・Discogs）で高く売れることがあるので、データがあれば必ず分けて書く。
   中古店の販売価格は channel=shop として参考に入れる（中古店に売る値段ではない）。
7. sell_speed は落札件数の多さ、Discogs の want の多さなどから「すぐ売れるか」を判断する。

検索は必要な分だけにし、終わったら説明文は書かずに ${REPORT_TOOL} を 1 回だけ呼ぶ。`;

/**
 * strict ツール用の JSON Schema（zod から生成）。
 * zod が付ける minimum/maximum など strict で使えない制約は、SDK の変換で説明文に移す
 * （値の検査は受け取った後に zod で行う）。
 */
export function reportInputSchema(): Anthropic.Beta.BetaTool.InputSchema {
  return transformJSONSchema(
    z.toJSONSchema(MarketReportSchema) as Parameters<typeof transformJSONSchema>[0],
  ) as Anthropic.Beta.BetaTool.InputSchema;
}

export function buildTools(): BetaToolUnion[] {
  return [
    {
      type: "web_search_20260318",
      name: "web_search",
      max_uses: config.maxWebSearches,
      user_location: { type: "approximate", country: config.marketCountry },
    },
    {
      name: REPORT_TOOL,
      description:
        "相場調査の結果を報告する。調査が終わったら必ず 1 回だけ呼ぶ。価格はすべて同じ通貨で。",
      strict: true,
      input_schema: reportInputSchema(),
    },
  ];
}

export function buildResearchPrompt(
  rec: Recognition,
  discogs: DiscogsSummary | null,
  currency: string,
): string {
  const record = {
    artist: rec.artist,
    title: rec.title,
    media: rec.media,
    label: rec.label,
    catalog_number: rec.catalog_number,
    barcode: rec.barcode,
    pressing: rec.pressing,
    year: rec.year,
    obi: rec.obi,
    shop_condition: rec.shop_condition,
    search_query: rec.search_query,
    quick_estimate: rec.quick_estimate,
  };
  const lines = [
    "店頭で見ているレコード（写真から読み取った情報。quick_estimate は検索前の見当なので鵜呑みにしない）:",
    JSON.stringify(record, null, 2),
    "",
    `価格は ${currency} で報告してください。`,
  ];
  if (discogs) {
    lines.push(
      "",
      "Discogs API で見つかった候補（参考。盤が合っているかは自分で確かめること）:",
      JSON.stringify(discogs, null, 2),
    );
  }
  return lines.join("\n");
}

export interface ResearchResult {
  report: MarketReport;
  searches: number;
}

/**
 * Web 検索で相場を調べ、report_market_price ツールの入力として構造化された結果を受け取る。
 * - pause_turn（サーバー側ツールの途中停止）はそのまま続きを依頼する
 * - ツールを呼ばずに終わったら、呼ぶように一度だけ促す
 */
export async function researchMarket(
  rec: Recognition,
  discogs: DiscogsSummary | null,
  opts: { client?: Anthropic; currency?: string } = {},
): Promise<ResearchResult> {
  const client = opts.client ?? getClient();
  const currency = opts.currency ?? config.currency;
  const tools = buildTools();
  const system = SYSTEM.replace("{CURRENCY}", currency);
  const messages: BetaMessageParam[] = [
    { role: "user", content: buildResearchPrompt(rec, discogs, currency) },
  ];
  let searches = 0;
  let containerId: string | undefined;
  let nudged = false;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const response = await client.beta.messages.create({
      ...baseParams(),
      max_tokens: 16000,
      output_config: { effort: "medium" },
      system,
      tools,
      messages,
      ...(containerId ? { container: containerId } : {}),
    });
    containerId = response.container?.id ?? containerId;
    searches += response.content.filter(
      (b) => b.type === "server_tool_use" && b.name === "web_search",
    ).length;

    if (response.stop_reason === "refusal") {
      throw new AppraisalError(
        `research refused: ${response.stop_details?.category ?? "unknown"}`,
        "相場調査を断られました",
      );
    }

    const call = response.content.find(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use" && b.name === REPORT_TOOL,
    );
    if (call) {
      const parsed = MarketReportSchema.safeParse(call.input);
      if (parsed.success) return { report: parsed.data, searches };
      // strict ツールなので通常ここには来ないが、念のため直して再報告してもらう
      messages.push({ role: "assistant", content: response.content });
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: call.id,
            is_error: true,
            content: `入力がスキーマに合いません: ${parsed.error.message}`,
          },
        ],
      });
      continue;
    }

    if (response.stop_reason === "max_tokens") {
      throw new AppraisalError("research hit max_tokens", "相場調査が長すぎて中断しました");
    }

    messages.push({ role: "assistant", content: response.content });
    if (response.stop_reason === "pause_turn") continue;

    // ツールを呼ばずに終わった
    if (nudged) break;
    nudged = true;
    messages.push({
      role: "user",
      content: `ここまでの調査結果を ${REPORT_TOOL} ツールで報告してください。`,
    });
  }

  throw new AppraisalError("research ended without a report", "相場をまとめられませんでした");
}
