import { randomUUID } from "node:crypto";
import { config, SELL_CHANNELS, type SellChannel } from "./config.js";
import { channelOption } from "./deal.js";
import { createDiscogsListing, type NewListing } from "./discogs.js";
import { generateListing } from "./listing.js";
import type { Collection } from "./store.js";
import {
  DISCOGS_CONDITIONS,
  DISCOGS_SLEEVE_EXTRA,
  type Appraisal,
  type InventoryItem,
  type ItemCondition,
  type ItemStatus,
  type ListingKit,
} from "./types.js";
import { effectiveShopPrice } from "./verdict.js";

export class InventoryError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "InventoryError";
  }
}

export interface InventoryDeps {
  generateListing: (item: InventoryItem) => Promise<ListingKit>;
  createDiscogsListing: (listing: NewListing) => Promise<{ listingId: number | null }>;
}

export const isSellChannel = (c: unknown): c is SellChannel =>
  typeof c === "string" && (SELL_CHANNELS as readonly string[]).includes(c);

/** 値札の盤質メモから初期値を作る（あとでスマホで直す前提） */
function defaultCondition(appraisal: Appraisal): ItemCondition {
  const rec = appraisal.recognition;
  return {
    media: "Very Good Plus (VG+)",
    sleeve: "Very Good Plus (VG+)",
    extras: rec.obi === "yes" ? "帯付き" : "",
    notes: rec.shop_condition ? `店の表記: ${rec.shop_condition}` : "",
  };
}

export interface InventoryStats {
  currency: string;
  counts: Record<ItemStatus, number>;
  /** 仕入れ総額 */
  invested: number;
  /** 売れていない在庫の仕入れ額 */
  stockCost: number;
  /** 売れていない在庫の見込み利益 */
  expectedProfit: number;
  /** 売上 */
  revenue: number;
  /** 確定した利益 */
  realizedProfit: number;
  /** 売れた盤の 利益 ÷ 仕入れ額 */
  realizedRoi: number | null;
  /** 仕入れから売れるまでの平均日数 */
  avgDaysToSell: number | null;
  byChannel: { channel: SellChannel; sold: number; revenue: number; profit: number }[];
}

/** 仕入れ → 出品 → 売却 までの在庫管理 */
export class Inventory {
  private readonly deps: InventoryDeps;

  constructor(
    private readonly items: Collection<InventoryItem>,
    deps: Partial<InventoryDeps> = {},
  ) {
    this.deps = { generateListing, createDiscogsListing, ...deps };
  }

  list(userId: string, status?: ItemStatus): Promise<InventoryItem[]> {
    return this.items.list(userId, (x) => !status || x.status === status);
  }

  async get(userId: string, id: string): Promise<InventoryItem> {
    const item = await this.items.get(userId, id);
    if (!item) throw new InventoryError("在庫が見つかりません", 404);
    return item;
  }

  /** スキャンした盤を仕入れとして登録する */
  async buy(
    userId: string,
    appraisal: Appraisal,
    opts: { price?: number; shop?: string } = {},
  ): Promise<InventoryItem> {
    const already = await this.items.list(userId, (x) => x.appraisalId === appraisal.id);
    if (already[0]) return already[0];

    const price = opts.price ?? effectiveShopPrice(appraisal.recognition);
    if (price == null || !(price >= 0)) {
      throw new InventoryError("仕入れ値がわかりません。金額を入れてください");
    }
    const r = appraisal.recognition;
    const best = appraisal.deal.best;
    const item: InventoryItem = {
      id: randomUUID(),
      userId,
      status: "stock",
      boughtAt: new Date().toISOString(),
      shop: opts.shop ?? appraisal.shop,
      purchasePrice: Math.round(price),
      currency: r.shop_currency || config.currency,
      appraisalId: appraisal.id,
      record: {
        artist: r.artist,
        title: r.title,
        label: r.label,
        catalog_number: r.catalog_number,
        media: r.media,
        pressing: r.pressing,
        year: r.year,
        obi: r.obi,
      },
      ...(appraisal.thumbnail ? { thumbnail: appraisal.thumbnail } : {}),
      discogsReleaseId: appraisal.discogs?.releaseId ?? null,
      market: appraisal.market,
      // 仕入れ値が値札と違うときは見込みを計算し直す
      expected: best
        ? channelOption(best.channel, best.price, Math.round(price), config.channelCosts)
        : null,
      condition: defaultCondition(appraisal),
      listing: null,
    };
    return this.items.insert(item);
  }

  async update(
    userId: string,
    id: string,
    patch: {
      condition?: Partial<ItemCondition>;
      purchasePrice?: number;
      shop?: string;
      discogsReleaseId?: number | null;
    },
  ): Promise<InventoryItem> {
    await this.get(userId, id);
    const { media, sleeve } = patch.condition ?? {};
    if (media !== undefined && !(DISCOGS_CONDITIONS as readonly string[]).includes(media)) {
      throw new InventoryError("盤の状態が正しくありません");
    }
    if (
      sleeve !== undefined &&
      ![...DISCOGS_CONDITIONS, ...DISCOGS_SLEEVE_EXTRA].includes(sleeve as never)
    ) {
      throw new InventoryError("ジャケットの状態が正しくありません");
    }
    return (await this.items.update(userId, id, (item) => {
      const purchasePrice =
        patch.purchasePrice != null && patch.purchasePrice >= 0
          ? Math.round(patch.purchasePrice)
          : item.purchasePrice;
      return {
        ...item,
        condition: { ...item.condition, ...patch.condition },
        purchasePrice,
        shop: patch.shop ?? item.shop,
        discogsReleaseId:
          patch.discogsReleaseId !== undefined ? patch.discogsReleaseId : item.discogsReleaseId,
        expected: item.expected
          ? channelOption(item.expected.channel, item.expected.price, purchasePrice, config.channelCosts)
          : null,
      };
    }))!;
  }

  /** 出品データ（タイトル・説明文・値付け）を Claude で作って保存する */
  async makeListing(userId: string, id: string): Promise<InventoryItem> {
    const item = await this.get(userId, id);
    const listing = await this.deps.generateListing(item);
    return (await this.items.update(userId, id, (x) => ({ ...x, listing })))!;
  }

  /** Discogs に出品する（既定は下書き。DISCOGS_LISTING_STATUS=For Sale ですぐ公開） */
  async listOnDiscogs(
    userId: string,
    id: string,
    opts: { price?: number; status?: "Draft" | "For Sale" } = {},
  ): Promise<InventoryItem> {
    const item = await this.get(userId, id);
    if (item.status === "sold") throw new InventoryError("売却済みです");
    if (!item.discogsReleaseId) {
      throw new InventoryError("Discogs のリリース ID がありません。在庫の詳細で入れてください");
    }
    const kitPrice = item.listing?.prices.find((p) => p.channel === "discogs")?.list_price;
    const price = opts.price ?? kitPrice ?? item.market?.channels.find((c) => c.channel === "discogs")?.typical;
    if (price == null || !(price > 0)) throw new InventoryError("Discogs の出品価格を入れてください");

    const { listingId } = await this.deps.createDiscogsListing({
      releaseId: item.discogsReleaseId,
      condition: item.condition.media,
      sleeveCondition: item.condition.sleeve,
      price,
      status: opts.status ?? config.discogsListingStatus,
      comments: item.listing?.discogs_comments ?? "",
      allowOffers: true,
      externalId: item.id,
    });
    return (await this.items.update(userId, id, (x) => ({
      ...x,
      status: "listed",
      listed: {
        channel: "discogs",
        price,
        listedAt: new Date().toISOString(),
        ...(listingId ? { discogsListingId: listingId } : {}),
      },
    })))!;
  }

  /** ヤフオク・メルカリなどに自分で出品したことを記録する */
  async markListed(
    userId: string,
    id: string,
    opts: { channel: SellChannel; price: number },
  ): Promise<InventoryItem> {
    const item = await this.get(userId, id);
    if (item.status === "sold") throw new InventoryError("売却済みです");
    if (!isSellChannel(opts.channel)) throw new InventoryError("販路が正しくありません");
    if (!(opts.price > 0)) throw new InventoryError("出品価格を入れてください");
    return (await this.items.update(userId, id, (x) => ({
      ...x,
      status: "listed",
      listed: { channel: opts.channel, price: Math.round(opts.price), listedAt: new Date().toISOString() },
    })))!;
  }

  /** 売れたことを記録し、手数料・固定費を引いた利益を確定する */
  async markSold(
    userId: string,
    id: string,
    opts: { channel: SellChannel; price: number; fixedCost?: number },
  ): Promise<InventoryItem> {
    const item = await this.get(userId, id);
    if (!isSellChannel(opts.channel)) throw new InventoryError("販路が正しくありません");
    if (!(opts.price > 0)) throw new InventoryError("売値を入れてください");
    const costs = {
      ...config.channelCosts,
      ...(opts.fixedCost != null && opts.fixedCost >= 0
        ? { [opts.channel]: { ...config.channelCosts[opts.channel], fixedCost: opts.fixedCost } }
        : {}),
    };
    const o = channelOption(opts.channel, opts.price, item.purchasePrice, costs);
    return (await this.items.update(userId, id, (x) => ({
      ...x,
      status: "sold",
      sale: {
        channel: opts.channel,
        price: o.price,
        fee: o.fee,
        fixedCost: o.fixedCost,
        profit: o.profit,
        soldAt: new Date().toISOString(),
      },
    })))!;
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.items.remove(userId, id))) throw new InventoryError("在庫が見つかりません", 404);
  }

  async stats(userId: string): Promise<InventoryStats> {
    const all = await this.items.list(userId);
    const counts: Record<ItemStatus, number> = { stock: 0, listed: 0, sold: 0 };
    let invested = 0;
    let stockCost = 0;
    let expectedProfit = 0;
    let revenue = 0;
    let realizedProfit = 0;
    let soldCost = 0;
    let days = 0;
    const byChannel = new Map<SellChannel, { sold: number; revenue: number; profit: number }>();

    for (const x of all) {
      counts[x.status]++;
      invested += x.purchasePrice;
      if (x.status === "sold" && x.sale) {
        revenue += x.sale.price;
        realizedProfit += x.sale.profit;
        soldCost += x.purchasePrice;
        days += (Date.parse(x.sale.soldAt) - Date.parse(x.boughtAt)) / 86_400_000;
        const c = byChannel.get(x.sale.channel) ?? { sold: 0, revenue: 0, profit: 0 };
        c.sold++;
        c.revenue += x.sale.price;
        c.profit += x.sale.profit;
        byChannel.set(x.sale.channel, c);
      } else {
        stockCost += x.purchasePrice;
        expectedProfit += x.expected?.profit ?? 0;
      }
    }
    return {
      currency: all[0]?.currency ?? config.currency,
      counts,
      invested,
      stockCost,
      expectedProfit,
      revenue,
      realizedProfit,
      realizedRoi: soldCost > 0 ? Math.round((realizedProfit / soldCost) * 100) / 100 : null,
      avgDaysToSell: counts.sold > 0 ? Math.round((days / counts.sold) * 10) / 10 : null,
      byChannel: [...byChannel.entries()].map(([channel, c]) => ({ channel, ...c })),
    };
  }

  /** 帳簿用の CSV（Excel で文字化けしないよう BOM 付き） */
  async csv(userId: string): Promise<string> {
    const all = (await this.items.list(userId)).slice().reverse();
    const header = [
      "仕入日", "仕入先", "アーティスト", "タイトル", "品番", "仕入値", "状態",
      "販路", "出品価格", "売値", "手数料", "固定費", "利益", "売却日",
    ];
    const rows = all.map((x) => [
      x.boughtAt.slice(0, 10),
      x.shop,
      x.record.artist,
      x.record.title,
      x.record.catalog_number,
      x.purchasePrice,
      { stock: "在庫", listed: "出品中", sold: "売却済" }[x.status],
      x.sale?.channel ?? x.listed?.channel ?? "",
      x.listed?.price ?? "",
      x.sale?.price ?? "",
      x.sale?.fee ?? "",
      x.sale?.fixedCost ?? "",
      x.sale?.profit ?? "",
      x.sale?.soldAt.slice(0, 10) ?? "",
    ]);
    const cell = (v: unknown) => {
      let s = String(v ?? "");
      // 表計算ソフトで数式として解釈されないように（数値の負号はそのまま）
      if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return `﻿${[header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
  }
}
