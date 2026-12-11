import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AppraisalError, baseParams, getClient } from "./claude.js";
import { config } from "./config.js";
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
- search_query は、ヤフオクや Discogs で同じ盤の価格を探すときにそのまま使える検索語にする。
- quick_estimate は、検索せずに自分の知識だけで出す「この盤が中古で実際に売れる値段」の見当。
  帯の有無・国・オリジナルか再発かで大きく変わるので、それを踏まえる。客はこの数字を見て数秒で次の盤に進むので、
  見当がつかない盤や自信のない盤は無理に数字を出さず null にする。`;

/** 写真からレコードと値札を読み取る（速さ優先で effort: low） */
export async function recognizeRecord(
  image: PreparedImage,
  currency: string = config.currency,
): Promise<Recognition> {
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
          {
            type: "text",
            text: `このレコードを特定し、値札を読み取ってください。値札が無いときの通貨は ${currency} です。`,
          },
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
