import { config, SELL_CHANNELS, type ChannelCost, type SellChannel } from "./config.js";
import type {
  ChannelOption,
  Deal,
  DiscogsSummary,
  MarketReport,
  Recognition,
} from "./types.js";
import { effectiveShopPrice } from "./verdict.js";

export interface DealSettings {
  minProfit: number;
  minRoi: number;
  channelCosts: Record<SellChannel, ChannelCost>;
}

export const defaultDealSettings = (): DealSettings => ({
  minProfit: config.minProfit,
  minRoi: config.minRoi,
  channelCosts: config.channelCosts,
});

export const CHANNEL_JA: Record<string, string> = {
  yahoo: "ヤフオク",
  mercari: "メルカリ",
  discogs: "Discogs",
  ebay: "eBay",
  shop: "中古店",
  other: "その他",
};

const isSellChannel = (c: string): c is SellChannel => (SELL_CHANNELS as readonly string[]).includes(c);

/** その販路で price で売れたときの手取りと利益 */
export function channelOption(
  channel: SellChannel,
  price: number,
  cost: number,
  costs: Record<SellChannel, ChannelCost>,
): ChannelOption {
  const { feeRate, fixedCost } = costs[channel];
  const fee = Math.round(price * feeRate);
  const net = Math.round(price - fee - fixedCost);
  const profit = net - cost;
  return {
    channel,
    price: Math.round(price),
    fee,
    fixedCost,
    net,
    profit,
    roi: cost > 0 ? Math.round((profit / cost) * 100) / 100 : 0,
  };
}

const yen = (n: number) => `¥${Math.round(n).toLocaleString("ja-JP")}`;

function unknownDeal(cost: number | null, preliminary: boolean, reason: string): Deal {
  return {
    decision: "unknown",
    label: preliminary ? "速報なし" : "判定なし",
    preliminary,
    cost,
    best: null,
    options: [],
    worstProfit: null,
    reasons: [reason],
  };
}

/**
 * 相場から「仕入れて転売すると儲かるか」を判定する。
 * 販路ごとに 売値 − 手数料 − 固定費 − 仕入れ値 を出し、一番儲かる販路で判断する。
 */
export function evaluateDeal(
  rec: Recognition,
  market: MarketReport | null,
  settings: DealSettings = defaultDealSettings(),
): Deal {
  const cost = effectiveShopPrice(rec);
  if (cost == null) return unknownDeal(null, false, "値札が読めませんでした");
  if (!market) return unknownDeal(cost, false, "相場が取れませんでした");
  if (rec.shop_currency.toUpperCase() !== market.currency.toUpperCase()) {
    return unknownDeal(cost, false, `通貨が違います（店頭 ${rec.shop_currency} / 相場 ${market.currency}）`);
  }

  // 販路ごとの相場があればそれを、無ければ全体の中央値をヤフオク想定で使う
  const options: ChannelOption[] = [];
  for (const c of market.channels) {
    if (isSellChannel(c.channel) && c.typical != null && c.typical > 0) {
      options.push(channelOption(c.channel, c.typical, cost, settings.channelCosts));
    }
  }
  if (options.length === 0 && market.typical != null && market.typical > 0) {
    options.push(channelOption("yahoo", market.typical, cost, settings.channelCosts));
  }
  if (options.length === 0) return unknownDeal(cost, false, "相場データが足りません");

  options.sort((a, b) => b.profit - a.profit);
  const best = options[0];
  const worstProfit =
    market.low != null
      ? channelOption(best.channel, market.low, cost, settings.channelCosts).profit
      : null;

  const reasons: string[] = [];
  const profitable = best.profit >= settings.minProfit && best.roi >= settings.minRoi;
  if (best.profit < settings.minProfit) reasons.push(`利益 ${yen(best.profit)} が目標 ${yen(settings.minProfit)} 未満`);
  if (best.roi < settings.minRoi) reasons.push(`利益率 ${Math.round(best.roi * 100)}% が目標 ${Math.round(settings.minRoi * 100)}% 未満`);
  if (market.confidence === "low") reasons.push("相場の確度が低い");
  if (market.sell_speed === "slow") reasons.push("売れ行きが遅い");
  if (worstProfit != null && worstProfit < 0) reasons.push(`安く売れた場合は ${yen(worstProfit)}（赤字）`);

  let decision: Deal["decision"];
  if (profitable && market.confidence !== "low" && market.sell_speed !== "slow") decision = "buy";
  else if (best.profit >= settings.minProfit / 2) decision = "maybe";
  else decision = "pass";

  const label = { buy: "買い ◎", maybe: "要確認 △", pass: "見送り ×", unknown: "判定なし" }[decision];
  return { decision, label, preliminary: false, cost, best, options, worstProfit, reasons };
}

/**
 * 速報: 読み取りと同時に、知識による見積もりと Discogs の出品最安値だけで判定する。
 * データが粗いので「買い」とは言わず、「買い候補」か「見送り」まで。
 */
export function evaluateQuick(
  rec: Recognition,
  discogs: DiscogsSummary | null,
  settings: DealSettings = defaultDealSettings(),
): Deal {
  const cost = effectiveShopPrice(rec);
  if (cost == null) return unknownDeal(null, true, "値札が読めませんでした");

  const estimates: { channel: SellChannel; price: number }[] = [];
  // quick_estimate は値札と同じ通貨で出してもらっている
  if (rec.quick_estimate != null && rec.quick_estimate > 0) {
    estimates.push({ channel: "yahoo", price: rec.quick_estimate });
  }
  if (
    discogs?.lowestPrice != null &&
    discogs.lowestPriceCurrency?.toUpperCase() === rec.shop_currency.toUpperCase()
  ) {
    // 出品最安値は「少なくともこの値段では売られている」目安
    estimates.push({ channel: "discogs", price: discogs.lowestPrice });
  }
  if (estimates.length === 0) return unknownDeal(cost, true, "速報の相場が出ませんでした");

  const options = estimates
    .map((e) => channelOption(e.channel, e.price, cost, settings.channelCosts))
    .sort((a, b) => b.profit - a.profit);
  const best = options[0];
  const decision: Deal["decision"] = best.profit >= 0 ? "maybe" : "pass";
  const label = best.profit >= settings.minProfit ? "買い候補？" : best.profit >= 0 ? "微妙" : "見送り？";
  return {
    decision,
    label,
    preliminary: true,
    cost,
    best,
    options,
    worstProfit: null,
    reasons: ["知識と Discogs の出品価格による速報"],
  };
}

/**
 * 深い相場調査（Web 検索）をする価値があるか。
 * 速報の見積もりを 1.5 倍に甘く見ても利益が出ないなら、調べずに見送る。
 */
export function worthResearching(
  quick: Deal,
  settings: DealSettings = defaultDealSettings(),
): boolean {
  if (quick.cost == null || quick.best == null) return true;
  const optimistic = channelOption(
    quick.best.channel,
    quick.best.price * 1.5,
    quick.cost,
    settings.channelCosts,
  );
  return optimistic.profit >= settings.minProfit;
}
