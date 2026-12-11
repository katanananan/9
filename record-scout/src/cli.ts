import { readFile } from "node:fs/promises";
import { describeError } from "./claude.js";
import { config } from "./config.js";
import { CHANNEL_JA } from "./deal.js";
import { glassesText, money, signedMoney, speechText } from "./format.js";
import { Services } from "./services.js";

// 写真ファイルを査定する: npm run appraise -- photo1.jpg [photo2.jpg ...] [--json]
const args = process.argv.slice(2);
const files = args.filter((a) => !a.startsWith("--"));
if (files.length === 0) {
  console.error("使い方: npm run appraise -- <写真ファイル> [写真ファイル...] [--json]");
  process.exit(1);
}

const services = new Services(config.dataDir);

for (const [i, file] of files.entries()) {
  const n = i + 1;
  try {
    const a = await services.scan("cli", await readFile(file), (e) => {
      if (e.stage === "recognizing") console.error(`#${n} … 読み取り中 (${file})`);
      if (e.stage === "quick") console.error(glassesText.quick(e.recognition, e.quick, false, n).replace(/\n/g, " | "));
      if (e.stage === "researching") console.error(`#${n} … 相場を調査中`);
    });
    if (args.includes("--json")) {
      const { thumbnail: _t, ...rest } = a;
      console.log(JSON.stringify(rest, null, 2));
      continue;
    }
    if (!a.recognition.found) {
      console.log(glassesText.notFound());
      continue;
    }
    const cur = a.recognition.shop_currency;
    console.log("\n── グラス表示 ──────────────");
    console.log(glassesText.result(a, n));
    console.log("\n── 読み上げ ────────────────");
    console.log(speechText.result(a));
    if (a.deal.options.length) {
      console.log("\n── 販路ごとの利益 ──────────");
      for (const o of a.deal.options) {
        console.log(
          `${CHANNEL_JA[o.channel].padEnd(6)} 売値 ${money(o.price, cur)} − 手数料 ${money(o.fee, cur)} − 固定費 ${money(o.fixedCost, cur)} → 利益 ${signedMoney(o.profit, cur)}（${Math.round(o.roi * 100)}%）`,
        );
      }
    }
    if (a.deal.reasons.length) console.log(`理由: ${a.deal.reasons.join(" / ")}`);
    if (a.market) {
      console.log("\n── 根拠 ────────────────────");
      console.log(a.market.summary);
      if (a.market.caution) console.log(`注意: ${a.market.caution}`);
      for (const s of a.market.sources) console.log(`- ${s.site} ${s.price ?? ""} ${s.kind} ${s.note} ${s.url}`);
    }
    if (a.error) console.log(`\n相場調査エラー: ${a.error}`);
    console.log(`\n(相場: ${a.marketSource} / ${a.timings.recognizeMs}ms + ${a.timings.researchMs}ms)`);
  } catch (err) {
    console.error(`#${n} ${describeError(err)}`);
    console.error(err);
    process.exitCode = 1;
  }
}
