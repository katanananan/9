import type { KeyValue } from "./store.js";
import type { DiscogsSummary, MarketReport, Recognition } from "./types.js";

export interface CachedPrice {
  report: MarketReport;
  discogs: DiscogsSummary | null;
  savedAt: string;
}

const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\-‐―ー_/.,・'"!?()（）［］\[\]]+/g, "");

/**
 * 同じ盤かどうかのキー。帯の有無で相場が大きく変わるので帯もキーに入れる。
 * 品番があれば品番、無ければ アーティスト＋タイトル＋形態＋国。読めていなければ null（キャッシュしない）
 */
export function priceKey(rec: Recognition): string | null {
  const obi = rec.obi === "yes" ? "obi" : "noobi";
  const catno = norm(rec.catalog_number);
  if (catno.length >= 3) return `cat:${catno}|${obi}`;
  const artist = norm(rec.artist);
  const title = norm(rec.title);
  if (!artist || !title) return null;
  return `name:${artist}|${title}|${rec.media}|${norm(rec.pressing)}|${obi}`;
}

export class PriceCache {
  constructor(
    private readonly store: KeyValue<CachedPrice>,
    private readonly ttlDays: number,
  ) {}

  async get(rec: Recognition, now = Date.now()): Promise<CachedPrice | undefined> {
    const key = priceKey(rec);
    if (!key || this.ttlDays <= 0) return undefined;
    const hit = await this.store.get(key);
    if (!hit) return undefined;
    const ageDays = (now - Date.parse(hit.savedAt)) / 86_400_000;
    return ageDays <= this.ttlDays ? hit : undefined;
  }

  async set(rec: Recognition, report: MarketReport, discogs: DiscogsSummary | null): Promise<void> {
    const key = priceKey(rec);
    if (!key) return;
    await this.store.set(key, { report, discogs, savedAt: new Date().toISOString() });
  }

  async forget(rec: Recognition): Promise<void> {
    const key = priceKey(rec);
    if (key) await this.store.delete(key);
  }
}
