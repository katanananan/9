import type Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AppraisalError, baseParams, getClient } from "./claude.js";
import { config } from "./config.js";
import { ListingKitSchema, type InventoryItem, type ListingKit } from "./types.js";

const SYSTEM = `あなたは中古レコードの販売のプロです。仕入れたレコードを、ヤフオク・メルカリ・Discogs・eBay で
早く・高く売るための出品データを作ります。

- 値付けは調べてある相場と販路ごとの手数料を踏まえる。早く売りたいので相場の中央値付近から、
  状態が良い・帯付きなど強みがあれば上めに。ヤフオクとeBayはオークションの開始価格も提案する。
- 日本語の説明文は、盤・ジャケット・帯・付属品の状態、品番、プレス国、再生確認の有無を正直に書く。
  わからないことは書かない（「再生確認済み」など、メモに無いことを事実として書かない）。
- 英語の説明は海外の買い手向けに、日本盤であること・帯（OBI）・インサートの有無をはっきり書く。
- Discogs の盤質表記（Mint / NM / VG+ / VG / G+ ...）は与えられたものをそのまま使う。
- タイトルには 品番・帯付・国内盤／オリジナル など検索される語を入れる。`;

export function buildListingPrompt(item: InventoryItem, currency: string): string {
  const costs = Object.entries(config.channelCosts).map(
    ([ch, c]) => `${ch}: 手数料 ${Math.round(c.feeRate * 100)}% + 固定費 ${c.fixedCost}`,
  );
  return [
    "出品するレコード:",
    JSON.stringify(
      {
        record: item.record,
        condition: item.condition,
        purchase_price: item.purchasePrice,
        currency,
        expected_best_channel: item.expected,
        market: item.market,
      },
      null,
      2,
    ),
    "",
    `販路ごとのコスト（${currency}）: ${costs.join(" / ")}`,
    `価格は ${currency} で出してください。`,
  ].join("\n");
}

const truncate = (s: string, max: number) => Array.from(s.trim()).slice(0, max).join("").trimEnd();

/** タイトルの文字数上限を守る（モデルが超えても切る） */
export function enforceLimits(kit: ListingKit): ListingKit {
  return {
    ...kit,
    yahoo_title: truncate(kit.yahoo_title, 65),
    mercari_title: truncate(kit.mercari_title, 40),
    en_title: truncate(kit.en_title, 80),
    hashtags: kit.hashtags.map((h) => h.replace(/^#/, "")).slice(0, 5),
  };
}

/** 在庫 1 枚分の出品データ（タイトル・説明文・値付け）を作る */
export async function generateListing(
  item: InventoryItem,
  opts: { client?: Anthropic } = {},
): Promise<ListingKit> {
  const client = opts.client ?? getClient();
  const response = await client.beta.messages.parse({
    ...baseParams(),
    max_tokens: 16000,
    output_config: { effort: "medium", format: betaZodOutputFormat(ListingKitSchema) },
    system: SYSTEM,
    messages: [{ role: "user", content: buildListingPrompt(item, item.currency) }],
  });
  if (response.stop_reason === "refusal") {
    throw new AppraisalError("listing refused", "出品データを作れませんでした");
  }
  if (!response.parsed_output) {
    throw new AppraisalError(
      `listing returned no structured output (stop_reason=${response.stop_reason})`,
      "出品データを作れませんでした。もう一度",
    );
  }
  return enforceLimits(response.parsed_output);
}
