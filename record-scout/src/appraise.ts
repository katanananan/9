import { randomUUID } from "node:crypto";
import { describeError } from "./claude.js";
import { lookupDiscogs } from "./discogs.js";
import { makeThumbnail, prepareImage, type PreparedImage } from "./image.js";
import { recognizeRecord } from "./recognize.js";
import { researchMarket, type ResearchResult } from "./research.js";
import type { Appraisal, DiscogsSummary, ProgressEvent, Recognition } from "./types.js";
import { judge } from "./verdict.js";

export interface AppraiseDeps {
  prepare: (photo: Buffer) => Promise<PreparedImage>;
  thumbnail: (photo: Buffer) => Promise<string>;
  recognize: (image: PreparedImage) => Promise<Recognition>;
  discogs: (rec: Recognition) => Promise<DiscogsSummary | null>;
  research: (rec: Recognition, discogs: DiscogsSummary | null) => Promise<ResearchResult>;
}

const defaultDeps: AppraiseDeps = {
  prepare: (photo) => prepareImage(photo),
  thumbnail: (photo) => makeThumbnail(photo),
  recognize: recognizeRecord,
  discogs: lookupDiscogs,
  research: (rec, discogs) => researchMarket(rec, discogs),
};

/**
 * 写真 1 枚から査定する: 読み取り → (Discogs) → Web で相場調査 → 判定。
 * 読み取りに失敗したら例外。相場調査だけ失敗したときは、読み取り結果と error 付きで返す。
 */
export async function appraise(
  photo: Buffer,
  onProgress: (e: ProgressEvent) => void = () => {},
  deps: Partial<AppraiseDeps> = {},
): Promise<Appraisal> {
  const d = { ...defaultDeps, ...deps };
  const id = randomUUID();
  const createdAt = new Date().toISOString();

  onProgress({ stage: "recognizing" });
  const t0 = Date.now();
  const image = await d.prepare(photo);
  const thumbnailP = d.thumbnail(photo).catch(() => undefined);
  const recognition = await d.recognize(image);
  const recognizeMs = Date.now() - t0;

  const base = { id, createdAt, recognition, discogs: null, timings: { recognizeMs, researchMs: 0 } };

  if (!recognition.found) {
    const appraisal: Appraisal = {
      ...base,
      market: null,
      verdict: judge(recognition, null),
      thumbnail: await thumbnailP,
    };
    appraisal.verdict.note = "レコードが見つかりませんでした";
    onProgress({ stage: "done", appraisal });
    return appraisal;
  }

  onProgress({ stage: "recognized", recognition });
  const t1 = Date.now();

  const discogs = await d.discogs(recognition).catch((err) => {
    console.warn("[discogs] lookup failed:", err instanceof Error ? err.message : err);
    return null;
  });

  onProgress({ stage: "researching", recognition });
  let market: Appraisal["market"] = null;
  let error: string | undefined;
  try {
    market = (await d.research(recognition, discogs)).report;
  } catch (err) {
    console.error("[research] failed:", err);
    error = describeError(err);
  }

  const appraisal: Appraisal = {
    ...base,
    discogs,
    market,
    verdict: judge(recognition, market),
    thumbnail: await thumbnailP,
    timings: { recognizeMs, researchMs: Date.now() - t1 },
    ...(error ? { error } : {}),
  };
  onProgress({ stage: "done", appraisal });
  return appraisal;
}
