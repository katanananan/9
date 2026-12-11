import { config } from "./config.js";
import type { DiscogsSummary, Recognition } from "./types.js";

const API = "https://api.discogs.com";
// Discogs は User-Agent 必須
const USER_AGENT = "RecordScout/0.1";

interface SearchResult {
  id: number;
  title: string;
  country?: string;
  year?: string;
  catno?: string;
  uri?: string;
  community?: { have?: number; want?: number };
}

async function discogsRequest<T>(
  method: "GET" | "POST",
  path: string,
  params: Record<string, string> = {},
  body?: unknown,
): Promise<T> {
  const url = new URL(path, API);
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Discogs token=${config.discogsToken}`,
      "User-Agent": USER_AGENT,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(method === "GET" ? 8000 : 15000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new DiscogsError(res.status, `Discogs ${method} ${path}: HTTP ${res.status} ${detail.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

const discogsGet = <T>(path: string, params: Record<string, string> = {}) =>
  discogsRequest<T>("GET", path, params);

export class DiscogsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "DiscogsError";
  }
}

/** 認識結果から Discogs の検索条件を作る（バーコード → 品番 → 名前の順に確かな手がかりを使う） */
export function buildSearchQueries(rec: Recognition): Record<string, string>[] {
  const queries: Record<string, string>[] = [];
  const barcode = rec.barcode.replace(/[^0-9]/g, "");
  if (barcode.length >= 8) queries.push({ barcode });
  if (rec.catalog_number) {
    queries.push({ catno: rec.catalog_number, artist: rec.artist });
    queries.push({ catno: rec.catalog_number });
  }
  if (rec.artist || rec.title) {
    queries.push({ artist: rec.artist, release_title: rec.title });
  }
  return queries;
}

/** 日本盤と読めたときは Japan の盤を優先する */
export function pickResult(results: SearchResult[], rec: Recognition): SearchResult | undefined {
  if (results.length === 0) return undefined;
  const wantsJapan = /日本|japan|帯/i.test(`${rec.pressing} ${rec.obi === "yes" ? "帯" : ""}`);
  if (wantsJapan) {
    const jp = results.find((r) => r.country === "Japan");
    if (jp) return jp;
  }
  return results[0];
}

/**
 * Discogs で盤を探し、マーケットの最安値・出品数・コレクター数を集める。
 * DISCOGS_TOKEN が無いとき・見つからないときは null（相場調査は Web 検索だけで続ける）。
 */
export async function lookupDiscogs(rec: Recognition): Promise<DiscogsSummary | null> {
  if (!config.discogsToken) return null;

  let hit: SearchResult | undefined;
  for (const q of buildSearchQueries(rec)) {
    const data = await discogsGet<{ results: SearchResult[] }>("/database/search", {
      ...q,
      type: "release",
      per_page: "10",
    });
    hit = pickResult(data.results ?? [], rec);
    if (hit) break;
  }
  if (!hit) return null;

  const [stats, suggestions] = await Promise.allSettled([
    discogsGet<{
      lowest_price: { value: number; currency: string } | null;
      num_for_sale: number | null;
    }>(`/marketplace/stats/${hit.id}`, { curr_abbr: config.currency }),
    // 推奨価格はトークンの持ち主が出品者設定を済ませているときだけ返る
    discogsGet<Record<string, { value: number; currency: string }>>(
      `/marketplace/price_suggestions/${hit.id}`,
    ),
  ]);

  return {
    releaseId: hit.id,
    title: hit.title,
    url: `https://www.discogs.com${hit.uri ?? `/release/${hit.id}`}`,
    country: hit.country ?? "",
    year: hit.year ?? "",
    catno: hit.catno ?? "",
    have: hit.community?.have ?? null,
    want: hit.community?.want ?? null,
    lowestPrice: stats.status === "fulfilled" ? (stats.value.lowest_price?.value ?? null) : null,
    lowestPriceCurrency:
      stats.status === "fulfilled" ? (stats.value.lowest_price?.currency ?? null) : null,
    numForSale: stats.status === "fulfilled" ? (stats.value.num_for_sale ?? null) : null,
    suggestions:
      suggestions.status === "fulfilled"
        ? Object.entries(suggestions.value).map(([condition, p]) => ({
            condition,
            value: Math.round(p.value),
            currency: p.currency,
          }))
        : [],
  };
}

export interface NewListing {
  releaseId: number;
  /** 盤の状態（"Very Good Plus (VG+)" など Discogs の表記そのまま） */
  condition: string;
  /** ジャケットの状態（Discogs 表記、または Generic / Not Graded / No Cover） */
  sleeveCondition?: string;
  /** 価格（Discogs アカウントで設定した販売通貨） */
  price: number;
  comments?: string;
  status: "For Sale" | "Draft";
  allowOffers?: boolean;
  /** 自分の在庫 ID（Discogs 側の external_id に入れて照合に使う） */
  externalId?: string;
}

/** Discogs のマーケットプレイスに出品する（個人アクセストークンの持ち主の出品として登録） */
export async function createDiscogsListing(listing: NewListing): Promise<{ listingId: number | null }> {
  if (!config.discogsToken) throw new Error("DISCOGS_TOKEN が設定されていません");
  const res = await discogsRequest<{ listing_id?: number; id?: number }>(
    "POST",
    "/marketplace/listings",
    {},
    {
      release_id: listing.releaseId,
      condition: listing.condition,
      ...(listing.sleeveCondition ? { sleeve_condition: listing.sleeveCondition } : {}),
      price: listing.price,
      status: listing.status,
      ...(listing.comments ? { comments: listing.comments } : {}),
      ...(listing.allowOffers != null ? { allow_offers: listing.allowOffers } : {}),
      ...(listing.externalId ? { external_id: listing.externalId } : {}),
    },
  );
  return { listingId: res.listing_id ?? res.id ?? null };
}
