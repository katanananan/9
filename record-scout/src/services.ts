import path from "node:path";
import { appraise, reResearch, type AppraiseDeps } from "./appraise.js";
import { config } from "./config.js";
import { Inventory, InventoryError, type InventoryDeps } from "./inventory.js";
import { PriceCache, type CachedPrice } from "./priceCache.js";
import { Collection, KeyValue } from "./store.js";
import type { Appraisal, InventoryItem, ProgressEvent } from "./types.js";

export type ScanEntry = Appraisal & { userId: string };

export interface UserSettings {
  /** 今いる店（スキャンと仕入れに記録する） */
  shop: string;
}

/** ユーザーごとに残すスキャン履歴の数 */
const MAX_SCANS_PER_USER = 500;

/** グラスとスマホ画面が共通で使う、保存庫つきの査定・在庫サービス */
export class Services {
  readonly scans: Collection<ScanEntry>;
  readonly inventory: Inventory;
  readonly priceCache: PriceCache;
  readonly settings: KeyValue<UserSettings>;

  constructor(
    /** 保存先フォルダ。null ならメモリだけ（テスト用） */
    dataDir: string | null,
    private readonly deps: {
      appraise?: Partial<AppraiseDeps>;
      inventory?: Partial<InventoryDeps>;
    } = {},
  ) {
    const file = (name: string) => (dataDir ? path.join(dataDir, name) : null);
    this.scans = new Collection<ScanEntry>(file("scans.json"), MAX_SCANS_PER_USER);
    this.inventory = new Inventory(
      new Collection<InventoryItem>(file("inventory.json")),
      deps.inventory,
    );
    this.priceCache = new PriceCache(
      new KeyValue<CachedPrice>(file("price-cache.json")),
      config.priceCacheDays,
    );
    this.settings = new KeyValue<UserSettings>(file("settings.json"));
  }

  async getSettings(userId: string): Promise<UserSettings> {
    return (await this.settings.get(userId)) ?? { shop: "" };
  }

  async setShop(userId: string, shop: string): Promise<UserSettings> {
    const next = { ...(await this.getSettings(userId)), shop: shop.trim().slice(0, 60) };
    await this.settings.set(userId, next);
    return next;
  }

  /** 写真を査定し、レコードが写っていれば履歴に残す */
  async scan(
    userId: string,
    photo: Buffer,
    onProgress: (e: ProgressEvent) => void = () => {},
  ): Promise<Appraisal> {
    const { shop } = await this.getSettings(userId);
    const appraisal = await appraise(
      photo,
      onProgress,
      { cache: this.priceCache, ...this.deps.appraise },
      { shop },
    );
    if (appraisal.recognition.found) await this.scans.insert({ ...appraisal, userId });
    return appraisal;
  }

  /** 速報だけで終わった盤を、Web で詳しく調べ直す */
  async research(userId: string, scanId: string): Promise<Appraisal> {
    const scan = await this.scans.get(userId, scanId);
    if (!scan) throw new InventoryError("スキャンが見つかりません", 404);
    const updated = await reResearch(scan, { cache: this.priceCache, ...this.deps.appraise });
    return (await this.scans.update(userId, scanId, () => ({ ...updated, userId })))!;
  }

  async listScans(userId: string, limit = 100): Promise<ScanEntry[]> {
    return (await this.scans.list(userId)).slice(0, limit);
  }

  async latestScan(
    userId: string,
    filter: (s: ScanEntry) => boolean = () => true,
  ): Promise<ScanEntry | undefined> {
    return (await this.scans.list(userId, filter))[0];
  }

  /** スキャンした盤を仕入れとして登録する */
  async buyScan(
    userId: string,
    scanId: string,
    opts: { price?: number; shop?: string } = {},
  ): Promise<InventoryItem> {
    const scan = await this.scans.get(userId, scanId);
    if (!scan) throw new InventoryError("スキャンが見つかりません", 404);
    return this.inventory.buy(userId, scan, opts);
  }

  async boughtScanIds(userId: string): Promise<Set<string>> {
    return new Set((await this.inventory.list(userId)).map((x) => x.appraisalId));
  }
}
