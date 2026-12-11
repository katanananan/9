import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AppraisalError, baseParams, getClient } from "./claude.js";
import type { PreparedImage } from "./image.js";
import { RecognitionSchema, type Recognition } from "./types.js";

const SYSTEM = `あなたは中古レコード店のベテラン査定員です。
スマートグラスのカメラで撮った写真から、客が見ているレコードを特定し、値札を読み取ります。

- 写真に複数の盤があるときは、中央にある・一番大きく写っている 1 枚を対象にする。
- ジャケット、背、帯、盤のラベル、値札シール、袋のシールなど、見える文字はすべて手がかりにする。
- 品番・レーベル・帯の有無・国（日本盤か輸入盤か）・オリジナルか再発かは相場を大きく左右するので、読めた範囲で正確に。推測で埋めない。
- 値札は今の売値を読む（取り消し線や「○%OFF」があれば割引後の価格）。値札がなければ shop_price は null。
- 日本の中古店の値札にある盤質表記（盤A/B/C、ジャケA/B、VG+/EX など）は shop_condition に入れる。
- 文字が読めない項目は空文字にし、notes に何が見えにくかったかを書く。
- search_query は、ヤフオクや Discogs で同じ盤の価格を探すときにそのまま使える検索語にする。`;

/** 写真からレコードと値札を読み取る（速さ優先で effort: low） */
export async function recognizeRecord(image: PreparedImage): Promise<Recognition> {
  const response = await getClient().beta.messages.parse({
    ...baseParams(),
    max_tokens: 16000,
    output_config: { effort: "low", format: betaZodOutputFormat(RecognitionSchema) },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: image.mediaType, data: image.data },
          },
          { type: "text", text: "このレコードを特定し、値札を読み取ってください。" },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal") {
    throw new AppraisalError(
      `recognition refused: ${response.stop_details?.category ?? "unknown"}`,
      "この画像は査定できませんでした",
    );
  }
  if (!response.parsed_output) {
    throw new AppraisalError(
      `recognition returned no structured output (stop_reason=${response.stop_reason})`,
      "読み取りに失敗しました。もう一度",
    );
  }
  return response.parsed_output;
}
