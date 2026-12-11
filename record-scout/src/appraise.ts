import { randomUUID } from "node:crypto";
import { describeError } from "./claude.js";
import { config } from "./config.js";
import { evaluateDeal, evaluateQuick, worthResearching } from "./deal.js";
import { lookupDiscogs } from "./discogs.js";
import { makeThumbnail, prepareImage, type PreparedImage } from "./image.js";
import type { PriceCache } from "./priceCache.js";
import { recognizeRecord } from "./recognize.js";
import { researchMarket, type ResearchResult } from "./research.js";
import type {
  Appraisal,
  DiscogsSummary,
  MarketReport,
  MarketSource,
  ProgressEvent,
  Recognition,
} from "./types.js";
import { judge } from "./verdict.js";

export interface AppraiseDeps {
  prepare: (photo: Buffer) => Promise<PreparedImage>;
  thumbnail: (photo: Buffer) => Promise<string>;
  recognize: (image: PreparedImage) => Promise<Recognition>;
  discogs: (rec: Recognition) => Promise<DiscogsSummary | null>;
  research: (rec: Recognition, discogs: DiscogsSummary | null) => Promise<ResearchResult>;
  cache: PriceCache | null;
}

const defaultDeps: AppraiseDeps = {
  prepare: (photo) => prepareImage(photo),
  thumbnail: (photo) => makeThumbnail(photo),
  recognize: (image) => recognizeRecord(image),
  discogs: lookupDiscogs,
  research: (rec, discogs) => researchMarket(rec, discogs),
  cache: null,
};

export interface AppraiseOptions {
  /** 今いる店（在庫の仕入れ先になる） */
  shop?: string;
  /** all: 速報で見込みが無くても必ず Web で調べる / promising: 見込みがあるときだけ */
  researchMode?: "all" | "promising";
}

/**
 * 写真 1 枚から査定する。
 *   1. 読み取り（タイトル・値札・知識による見当）＋ Discogs → すぐ「速報」を出す
 *   2. 同じ盤を最近調べていればその相場を使う（一瞬で確定）
 *   3. 無ければ Web で相場調査（速報で明らかに儲からない盤は promising モードでは省く）
 *   4. 販路ごとの利益を出して「買い / 要確認 / 見送り」を判定
 * 読み取りに失敗したら例外。相場調査だけ失敗したときは、速報と error 付きで返す。
 */
export async function appraise(
  photo: Buffer,
  onProgress: (e: ProgressEvent) => void = () => {},
  deps: Partial<AppraiseDeps> = {},
  options: AppraiseOptions = {},
): Promise<Appraisal> {
  const d = { ...defaultDeps, ...deps };
  const researchMode = options.researchMode ?? config.researchMode;
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const shop = options.shop ?? "";

  onProgress({ stage: "recognizing" });
  const t0 = Date.now();
  const image = await d.prepare(photo);
  const thumbnailP = d.thumbnail(photo).catch(() => undefined);
  const recognition = await d.recognize(image);

  if (!recognition.found) {
    const quick = evaluateQuick(recognition, null);
    const appraisal: Appraisal = {
      id,
      createdAt,
      shop,
      recognition,
      discogs: null,
      quick,
      market: null,
      marketSource: "skipped",
      verdict: { ...judge(recognition, null), note: "レコードが見つかりませんでした" },
      deal: { ...evaluateDeal(recognition, null), reasons: ["レコードが見つかりませんでした"] },
      thumbnail: await thumbnailP,
      timings: { recognizeMs: Date.now() - t0, researchMs: 0 },
    };
    onProgress({ stage: "done", appraisal });
    return appraisal;
  }

  const cachedP = d.cache?.get(recognition).catch(() => undefined) ?? Promise.resolve(undefined);
  const discogs = await d.discogs(recognition).catch((err) => {
    console.warn("[discogs] lookup failed:", err instanceof Error ? err.message : err);
    return null;
  });
  const quick = evaluateQuick(recognition, discogs);
  const recognizeMs = Date.now() - t0;
  onProgress({ stage: "quick", recognition, discogs, quick });

  const t1 = Date.now();
  let market: MarketReport | null = null;
  let marketSource: MarketSource;
  let cachedAt: string | undefined;
  let finalDiscogs = discogs;
  let error: string | undefined;

  const cached = await cachedP;
  if (cached) {
    market = cached.report;
    marketSource = "cache";
    cachedAt = cached.savedAt;
    finalDiscogs = discogs ?? cached.discogs;
  } else if (researchMode === "promising" && !worthResearching(quick)) {
    marketSource = "skipped";
  } else {
    onProgress({ stage: "researching", recognition });
    try {
      market = (await d.research(recognition, discogs)).report;
      marketSource = "research";
      await d.cache?.set(recognition, market, discogs).catch(() => undefined);
    } catch (err) {
      console.error("[research] failed:", err);
      marketSource = "failed";
      error = describeError(err);
    }
  }

  // 相場調査をしなかった・失敗したときは速報の判定をそのまま使う
  const deal = market ? evaluateDeal(recognition, market) : quick;
  const appraisal: Appraisal = {
    id,
    createdAt,
    shop,
    recognition,
    discogs: finalDiscogs,
    quick,
    market,
    marketSource,
    ...(cachedAt ? { cachedAt } : {}),
    verdict: judge(recognition, market),
    deal,
    thumbnail: await thumbnailP,
    timings: { recognizeMs, researchMs: Date.now() - t1 },
    ...(error ? { error } : {}),
  };
  onProgress({ stage: "done", appraisal });
  return appraisal;
}

/** 保存済みのスキャンについて、Web で相場を調べ直す（速報で省いた盤を「詳しく調べる」とき） */
export async function reResearch(
  appraisal: Appraisal,
  deps: Partial<Pick<AppraiseDeps, "research" | "cache">> = {},
): Promise<Appraisal> {
  const d = { ...defaultDeps, ...deps };
  const t1 = Date.now();
  const { report } = await d.research(appraisal.recognition, appraisal.discogs);
  await d.cache?.set(appraisal.recognition, report, appraisal.discogs).catch(() => undefined);
  const { cachedAt: _dropped, error: _err, ...rest } = appraisal;
  return {
    ...rest,
    market: report,
    marketSource: "research",
    verdict: judge(appraisal.recognition, report),
    deal: evaluateDeal(appraisal.recognition, report),
    timings: { ...appraisal.timings, researchMs: Date.now() - t1 },
  };
}
