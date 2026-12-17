import { MarketPriceResult, WatchItem, CurrencyCode } from "../types";
import { calcFromBuyerPrice } from "./steamFee";
import { buyFreshness, listingFreshness } from "./quoteFreshness";
import { currentBid, type SteamBid } from "./csqaq";

export const cases = [
  ["Revolution Case","变革"], ["Fracture Case","裂空"], ["Kilowatt Case","千瓦"],
  ["Dreams & Nightmares Case","梦魇"], ["Recoil Case","反冲"], ["Fever Case","狂热"],
  ["Prisma Case","棱彩"], ["Prisma 2 Case","棱彩 2"], ["Danger Zone Case","头号特训"],
  ["Glove Case","手套"], ["Spectrum 2 Case","光谱 2"], ["Horizon Case","地平线"],
] as const;

export type BuyPlatform = "BUFF" | "悠悠有品" | "Skinport";
export interface Offer {
  price: number; quantity: number | null; fetched: string;
  platform?: BuyPlatform;
  manual?: boolean;
  provider?: "CSQAQ";
  sourceAt?: string | null;
}
export interface Pair { steam?: MarketPriceResult; offer?: Offer; error?: string; skinportError?: string; bid?: SteamBid|null; steamProvider?: "CSQAQ"; steamSourceAt?: string|null }

export interface TradeTrial {
  name: string;
  label: string;
  currency: CurrencyCode;
  appid: number;
  rate: number;
  platform: BuyPlatform;
  manualBuy: boolean;
  quoteProvider?: "CSQAQ";
  bid?: SteamBid;
  buyPrice: number;
  sellPrice: number;
  buyFetched: string;
  buySourceAt?: string;
  sellFetched: string;
  sellSourceAt?: string;
  volume: number | null;
}

export type TrialStart = TradeTrial | Pick<TradeTrial, "name" | "label" | "currency" | "appid" | "rate" | "platform">;

export function asTradeTrial(name: string, label: string, pair: Pair, currency: CurrencyCode, now = Date.now()): TradeTrial {
  const { steam, offer } = pair;
  if (!steam || !offer || !steam.lowest_price || !Number.isFinite(compare(pair, now).ratio) ||
      steam.currency !== (currency === "CNY" ? 23 : 1) || steam.market_hash_name !== name || steam.appid !== 730)
    throw new Error("请先刷新对应饰品和币种的双平台报价");
  return { name, label, currency, appid: steam.appid, rate: 0.1, platform: offer.platform ?? "Skinport", manualBuy: !!offer.manual, quoteProvider: offer.provider,
    bid: currentBid(pair.bid,currency,now)??undefined,
    buyPrice: offer.price, sellPrice: steam.lowest_price, buyFetched: offer.fetched, buySourceAt: offer.provider==="CSQAQ" ? offer.sourceAt??undefined : undefined,
    sellFetched: steam.fetched_at, sellSourceAt: pair.steamProvider==="CSQAQ" ? pair.steamSourceAt??undefined : undefined, volume: steam.volume };
}

export function compare(pair: Pair, now: number) {
  const { steam, offer } = pair;
  const net = steam?.lowest_price && Number.isFinite(steam.lowest_price) ? calcFromBuyerPrice(steam.lowest_price, 0.1).sellerReceives : 0;
  const usable = !pair.error && !pair.skinportError && net > 0 && steam && offer && Number.isFinite(offer.price) && offer.price > 0 && (offer.manual || offer.provider==="CSQAQ" ? offer.quantity === null || offer.quantity > 0 : (offer.quantity ?? 0) > 0) &&
    listingFreshness(pair,now)==="fresh" && buyFreshness(offer,now)==="fresh";
  return { net, ratio: usable ? offer.price / net : Infinity };
}

export function asWatch(name: string, pair: Pair, currency: CurrencyCode, now = Date.now()): WatchItem {
  const { steam, offer } = pair;
  if (!offer || !steam?.lowest_price || !Number.isFinite(compare(pair, now).ratio) ||
      steam.currency !== (currency === "CNY" ? 23 : 1) || steam.market_hash_name !== name || steam.appid !== 730)
    throw new Error("请先刷新对应币种的双平台报价");
  return {
    name, id: crypto.randomUUID(), currency, appid: 730, rate: 0.1,
    cost: offer.price, cost_source: offer.manual ? (offer.platform ?? "Skinport") + " 手录快照" :
      offer.provider==="CSQAQ" ? offer.platform+" CSQAQ 快照" : "Skinport", cost_fetched_at: offer.sourceAt ?? offer.fetched,
    history: pair.steamProvider === "CSQAQ" ? [] : [{price: steam.lowest_price, time: steam.fetched_at, volume: steam.volume}], error: null,
  };
}

export interface SalesWindow { median: number | null; volume: number | null }
export interface SalesSummary {
  last_24_hours: SalesWindow | null;
  last_7_days: SalesWindow | null;
  last_30_days: SalesWindow | null;
}
export interface SalesHistory { entries: Record<string, SalesSummary>; fetched_at: string }

export type MarketSort = "discount" | "volume" | "buy";
export interface MarketRow {
  name: string; label: string; imageUrl?: string|null; pair: Pair; net: number; ratio: number;
}
export function browseMarket(rows: readonly MarketRow[], options: {
  query: string; onlyTarget: boolean; target: number; onlyFresh: boolean;
  maxBuy: number | null; minVolume: number | null; sort: MarketSort; now: number;
}): MarketRow[] {
  const { query, onlyTarget, target, onlyFresh, maxBuy, minVolume, sort, now } = options;
  const search = query.trim().toLowerCase();
  const offer = (r: MarketRow) => buyFreshness(r.pair.offer,now)==="fresh" ? r.pair.offer?.price ?? null : null;
  const volume = (r: MarketRow) => listingFreshness(r.pair,now)==="fresh" ? r.pair.steam?.volume ?? null : null;
  return rows.filter(row => {
    const buy = offer(row), sold = volume(row);
    return (row.name + " " + row.label).toLowerCase().includes(search) &&
      (!onlyFresh || Number.isFinite(row.ratio)) && (!onlyTarget || (Number.isFinite(row.ratio) && row.ratio <= target)) &&
      (maxBuy === null || (buy !== null && buy <= maxBuy)) &&
      (minVolume === null || (sold !== null && sold >= minVolume));
  }).sort((a,b) => {
    const value = (r: MarketRow) => sort === "volume" ? -(volume(r) ?? -Infinity) :
      sort === "buy" ? offer(r) ?? Infinity : r.ratio;
    return value(a) - value(b) || a.name.localeCompare(b.name);
  });
}

export function weekScenarios(buyCost: number, baseSale: number, swingPercent: number) {
  if (!Number.isFinite(buyCost) || !Number.isFinite(baseSale) || buyCost <= 0 || baseSale <= 0 ||
      buyCost >= 1e12 || baseSale >= 1e12 || !Number.isFinite(swingPercent) || swingPercent < 0 || swingPercent > 100)
    return [];
  return [
    { key: "down", name: "下行情景", factor: 1 - swingPercent / 100 },
    { key: "base", name: "基准情景", factor: 1 },
    { key: "up", name: "上行情景", factor: 1 + swingPercent / 100 },
  ].map(({key, name, factor}) => {
    const sale = Math.round(baseSale * factor * 100) / 100;
    const net = calcFromBuyerPrice(sale, 0.1).sellerReceives;
    return { key, name, sale, net, ratio: net > 0 ? buyCost / net : null };
  });
}
