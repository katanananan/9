import { readFile } from "node:fs/promises";
import { appraise } from "./appraise.js";
import { describeError } from "./claude.js";
import { glassesText, speechText } from "./format.js";

// 写真ファイルを 1 枚査定する: npm run appraise -- photo.jpg [--json]
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("使い方: npm run appraise -- <写真ファイル> [--json]");
  process.exit(1);
}

try {
  const appraisal = await appraise(await readFile(file), (e) => {
    if (e.stage === "recognizing") console.error("… 読み取り中");
    if (e.stage === "recognized") console.error(`… ${glassesText.recognized(e.recognition).replace(/\n/g, " | ")}`);
  });
  if (args.includes("--json")) {
    const { thumbnail: _t, ...rest } = appraisal;
    console.log(JSON.stringify(rest, null, 2));
  } else if (!appraisal.recognition.found) {
    console.log(glassesText.notFound());
  } else {
    console.log("\n── グラス表示 ──────────────");
    console.log(glassesText.result(appraisal));
    console.log("\n── 読み上げ ────────────────");
    console.log(speechText.result(appraisal));
    if (appraisal.market) {
      console.log("\n── 根拠 ────────────────────");
      console.log(appraisal.market.summary);
      if (appraisal.market.caution) console.log(`注意: ${appraisal.market.caution}`);
      for (const s of appraisal.market.sources) {
        console.log(`- ${s.site} ${s.price ?? ""} ${s.kind} ${s.note} ${s.url}`);
      }
    }
    if (appraisal.error) console.log(`\n相場調査エラー: ${appraisal.error}`);
    console.log(`\n(${appraisal.timings.recognizeMs}ms + ${appraisal.timings.researchMs}ms)`);
  }
} catch (err) {
  console.error(describeError(err));
  console.error(err);
  process.exit(1);
}
