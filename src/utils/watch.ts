import { LedgerItem, CurrencyCode, MarketPriceResult, WatchItem } from "../types";
import { calcFromBuyerPrice, formatMoney, parseSteamMarketUrl } from "./steamFee";
import type { WatchBook } from "./csqaq";
import type { Offer } from "./market";
import { isSteamWalletCost } from "./ledger";

export const QUOTE_TTL_MS = 10 * 60 * 1000;
const CSQAQ_TTL_MS = 15 * 60 * 1000;

export function isFreshQuote(stamp: string | null | undefined, now: number, ttl = QUOTE_TTL_MS) {
  const age = stamp ? now - Date.parse(stamp) : Infinity;
  return age >= 0 && age < ttl;
}

export function isSkinportCost(item: WatchItem) {
  // Older versions stored the source and local timestamp as a display string.
  return item.appid === 730 && /^Skinport(?:\s|$)/.test(item.cost_source ?? "");
}

export function applySkinportCost(item: WatchItem, offer: Offer | undefined, now: number): WatchItem {
  if (!isSkinportCost(item)) return item;
  if (!offer || !Number.isFinite(offer.price) || offer.price <= 0 ||
      (offer.quantity ?? 0) <= 0 || !isFreshQuote(offer.fetched, now)) {
    return { ...item, cost_fetched_at: null };
  }
  return { ...item, cost: offer.price, cost_source: "Skinport", cost_fetched_at: offer.fetched };
}

export type DomesticPlatform = "BUFF" | "悠悠有品";
export type WatchBasis = "listing" | "bid";

export function domesticTracking(item: WatchItem): DomesticPlatform | null {
  if (item.appid !== 730 || item.currency !== "CNY") return null;
  const source = /^(BUFF|悠悠有品) CSQAQ (?:快照|跟踪)$/.exec(item.cost_source ?? "");
  return (source?.[1] as DomesticPlatform | undefined) ?? null;
}

export function trackDomestic(item: WatchItem, platform: DomesticPlatform): WatchItem {
  if (item.appid !== 730 || item.currency !== "CNY" || domesticTracking(item) === platform) return item;
  return { ...item, cost_source: platform + " CSQAQ 跟踪", cost: 0,
    cost_fetched_at: null, cost_error: null, watch_bid: null };
}

export function applyDomesticBook(item: WatchItem, book: WatchBook | null, now: number, error?: string): WatchItem {
  const platform = domesticTracking(item);
  if (!platform) return item;
  const failure = (message: string): WatchItem => ({ ...item, cost_error: message, watch_bid: null });
  if (error) return failure(error);
  if (!book || book.name !== item.name) return failure("CSQAQ 暂无匹配饰品");
  if (!book.source_at) return failure("CSQAQ 未提供数据时间");
  if (!isFreshQuote(book.source_at, now, CSQAQ_TTL_MS) || !isFreshQuote(book.quotes.fetched_at, now)) {
    return failure("CSQAQ 数据已过期或时间异常");
  }
  const [price, quantity] = platform === "BUFF"
    ? [book.quotes.buff_price, book.quotes.buff_quantity]
    : [book.quotes.yy_price, book.quotes.yy_quantity];
  if (price === null || !Number.isFinite(price) || price <= 0 || quantity === 0) {
    return { ...failure(platform + " 暂无有效在售报价"), watch_bid: book.bid };
  }
  return { ...item, cost_source: platform + " CSQAQ 跟踪", cost: price, cost_fetched_at: book.source_at,
    cost_error: null, watch_bid: book.bid };
}

export function listingFromBook(item: WatchItem, book: WatchBook, now: number): MarketPriceResult | null {
  if (book.name !== item.name || !book.source_at || !isFreshQuote(book.source_at, now, CSQAQ_TTL_MS)
      || !isFreshQuote(book.quotes.fetched_at, now) || !Number.isFinite(book.steam_listing)
      || (book.steam_listing ?? 0) <= 0) return null;
  return { appid: item.appid, market_hash_name: item.name, currency: 23,
    lowest_price: book.steam_listing, lowest_price_raw: null, median_price: null, median_price_raw: null,
    volume: book.steam_volume, fetched_at: book.source_at, from_cache: false };
}

export function createWatchItem(name: string, currency: CurrencyCode, appid: number, rate: number): WatchItem {
  return { id: crypto.randomUUID(), name, currency, appid, rate, cost: 0,
    cost_source: appid === 730 && currency === "CNY" ? "BUFF CSQAQ 跟踪" : "Steam 盯盘",
    history: [], error: null };
}

export function mergeWatch(items: WatchItem[], input: string, currency: CurrencyCode, appid: number, rate: number,
  source = "手填", allowPriceless = false) {
  const result = [...items];
  const lines = input.trim().split(/\r?\n/);
  if (lines.length > 100) throw new Error("每次最多录入 100 行");
  lines.forEach((raw, i) => {
    const line = raw.trim();
    const match = line.match(/^(.+?)[\s，;；]+(\d+(?:\.\d{1,2})?)$/);
    const priceless = allowPriceless && !match && !/[\s，;；]+[+-]?(?:\d|\.\d)[\d.eE+-]*$/.test(line);
    const name = match?.[1].trim() ?? (priceless ? line : "");
    const parsed = parseSteamMarketUrl(name);
    const game = parsed?.appid ?? appid;
    const cost = priceless ? 0 : Number(match?.[2]);
    if (!name || (!parsed && name.includes("://")) || !Number.isInteger(game) || game < 1 ||
        game > 4294967295 || (!priceless && !(cost > 0 && cost < 1e12))) {
      throw new Error("第 " + (i + 1) + " 行有误，请填写市场链接或英文全名，空格后填写正数单价");
    }
    const hash = parsed?.marketHashName ?? name;
    const idx = result.findIndex(w => w.currency === currency && w.appid === game && w.name === hash);
    if (idx >= 0) {
      if (!priceless) result[idx] = { ...result[idx], cost, rate, cost_source: source, cost_fetched_at: null, cost_error: null, watch_bid: null };
    } else {
      const item = createWatchItem(hash, currency, game, rate);
      result.push(priceless ? item : { ...item, cost, cost_source: source });
    }
  });
  return result;
}

export function listingHistory(item: WatchItem) {
  const csqaq = domesticTracking(item) !== null;
  return item.history.filter(point => (point.provider === "CSQAQ") === csqaq);
}

export function applyQuote(item: WatchItem, res: MarketPriceResult): WatchItem {
  if (res.appid !== item.appid || res.market_hash_name !== item.name ||
      res.currency !== (item.currency === "CNY" ? 23 : 1) || !res.lowest_price ||
      res.lowest_price <= 0 || !Number.isFinite(Date.parse(res.fetched_at))) throw new Error("缺少匹配的有效最低价");
  const points = listingHistory(item);
  const last = points[points.length - 1];
  const age = last ? Date.parse(res.fetched_at) - Date.parse(last.time) : Infinity;
  if (last && age < 0) return item;
  const quote = { time: res.fetched_at, price: res.lowest_price, volume: res.volume,
    provider: domesticTracking(item) ? "CSQAQ" as const : undefined };
  if (last && age === 0) {
    if (!item.error && last.price === quote.price && last.volume === quote.volume) return item;
    return { ...item, history: item.history.map(p => p === last ? quote : p), error: null };
  }
  return { ...item, history: [...item.history.slice(-119), quote], error: null };
}

export function rankWatch(items: WatchItem[], now: number, basis: WatchBasis = "listing") {
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  return items.map(item => {
    const points = listingHistory(item);
    const last = points[points.length - 1];
    const net = last ? calcFromBuyerPrice(last.price, item.rate).sellerReceives : 0;
    const domestic = domesticTracking(item);
    const ttl = domestic ? CSQAQ_TTL_MS : QUOTE_TTL_MS;
    const timedCost = isSkinportCost(item) || /^(BUFF|悠悠有品) (?:手录快照|CSQAQ (?:快照|跟踪))$/.test(item.cost_source ?? "");
    const costStale = !!item.cost_error || (timedCost && (!isFreshQuote(item.cost_fetched_at, now, ttl)
      || (domestic !== null && item.cost_source?.endsWith("快照"))));
    const listingFresh = !item.error && isFreshQuote(last?.time, now, ttl);
    const stockedCost = positive(item.cost) && !costStale;
    const listingRatio = listingFresh && stockedCost && positive(net) ? item.cost / net : Infinity;
    const candidate = item.watch_bid;
    const bid = domestic && candidate && positive(candidate.price) && candidate.quantity !== 0
      && isFreshQuote(candidate.fetched_at, now) && isFreshQuote(candidate.source_at, now, ttl) ? candidate : null;
    const bidNet = bid ? calcFromBuyerPrice(bid.price, item.rate).sellerReceives : 0;
    const bidRatio = stockedCost && positive(bidNet) ? item.cost / bidNet : Infinity;
    return { item, last, net, costStale, listingFresh, listingRatio, bid, bidNet, bidRatio,
      ratio: basis === "bid" ? bidRatio : listingRatio };
  }).sort((a,b) => a.ratio - b.ratio || a.item.name.localeCompare(b.item.name));
}

export async function refreshBatch(items: WatchItem[], fetch: (item: WatchItem) => Promise<MarketPriceResult>,
  update: (item: WatchItem) => void, stopped: () => boolean,
  prepare?: (item: WatchItem) => Promise<WatchItem>) {
  let failures = 0, done = 0;
  for (const original of items) {
    if (stopped()) break;
    const item = prepare ? await prepare(original) : original;
    if (stopped()) break;
    let next: WatchItem;
    try {
      next = applyQuote(item, await fetch(item));
    } catch (e) {
      next = { ...item, error: String(e) };
      failures++;
    }
    if (stopped()) break;
    update(next);
    done++;
    if (next.error?.includes("429")) break;
  }
  return { done, failures };
}

// One market quote per item. Keep existing watch costs and skip ambiguous fee rates.
export function fromHoldings(items: WatchItem[], ledger: LedgerItem[], currency: CurrencyCode) {
  const grouped = new Map<string, { row: LedgerItem; sum: number; units: number; conflict: boolean }>();
  for (const row of ledger) {
    if (isSteamWalletCost(row) || row.status === "sold" || row.currency !== currency || !row.market_hash_name.trim() || row.buy_price <= 0) continue;
    const key = row.appid + ":" + row.market_hash_name.trim();
    const group = grouped.get(key) ?? { row, sum: 0, units: 0, conflict: false };
    group.sum += Math.round(row.buy_price * 100) * row.quantity;
    group.units += row.quantity;
    group.conflict ||= row.publisher_rate !== group.row.publisher_rate;
    grouped.set(key, group);
  }
  const added: WatchItem[] = [];
  let conflicts = 0;
  for (const { row, sum, units, conflict } of grouped.values()) {
    const name = row.market_hash_name.trim();
    if (items.some(i => i.currency === currency && i.appid === row.appid && i.name === name)) continue;
    if (conflict || Math.round(sum / units) <= 0) { conflicts++; continue; }
    added.push({ id: crypto.randomUUID(), name, currency, appid: row.appid, rate: row.publisher_rate,
      cost: Math.round(sum / units) / 100, cost_source: "持仓均价快照", history: [], error: null });
  }
  return { added, conflicts };
}

export function quoteFile(text: string) {
  const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (lines.length > 101) throw new Error("每次最多 100 条报价");
  if (/^(market_hash_name|name|名称|饰品名称)[,\t](price|cost|单价|买入价)$/i.test(lines[0])) lines.shift();
  if (!lines.length) throw new Error("文件没有报价");
  return lines.map((line, i) => {
    const match = line.match(/^(?:"((?:[^"]|"")*)"|([^",\t]+))[,\t]\s*"?(\d+(?:\.\d{1,2})?)"?\s*$/);
    if (!match || !Number(match[3]) || !(match[1] ?? match[2])?.trim())
      throw new Error("报价第 " + (i + 1) + " 行有误，请使用名称、买入价两列");
    return (match[1] ?? match[2]).replace(/""/g, '"').trim() + "\t" + match[3];
  }).join("\n");
}

export function checkTarget(item: WatchItem, now: number, limit: number, minimum: number, matched: Set<string>) {
  const { last, ratio } = rankWatch([item], now)[0];
  if (!last || item.error || !isFreshQuote(last.time, now)) return null;
  const hit = Number.isFinite(ratio) && ratio <= limit && (!minimum || (last.volume ?? -1) >= minimum);
  if (!hit) { matched.delete(item.id); return null; }
  if (matched.has(item.id)) return null;
  matched.add(item.id);
  return item.name + "　" + ratio.toFixed(3) + "（" + item.cost.toFixed(2) + " " + item.currency + "，" + (item.cost_source ?? "手填") + "）";
}

export function checkWatchRoutes(item: WatchItem, now: number, limit: number, minimum: number, matched: Set<string>) {
  const row = rankWatch([item], now)[0];
  const evaluate = (basis: WatchBasis, ratio: number) => {
    const volume = row.listingFresh ? row.last?.volume : null;
    if (!Number.isFinite(ratio) || (minimum > 0 && volume == null)) return null;
    const id = item.id + ":" + basis;
    if (ratio > limit || (minimum > 0 && (volume ?? -1) < minimum)) {
      matched.delete(id);
      return null;
    }
    if (matched.has(id)) return null;
    matched.add(id);
    const route = basis === "listing" ? "Steam 挂牌" : "Steam 最高求购";
    return item.name + " · " + route + " · " + (ratio*10).toFixed(2) + " 折（" + (item.cost_source ?? "手填") + "）";
  };
  return [evaluate("listing", row.listingRatio), evaluate("bid", row.bidRatio)].filter((message): message is string => message !== null);
}

export const watchPriceAlerts = [
  { field: "target_sell_price", key: "target_sell", label: "目标出货价", message: "已达目标出货价" },
  { field: "stop_loss_price", key: "stop_loss", label: "止损预警价", message: "跌破预警价" },
] as const;

export function watchPriceHit(key: typeof watchPriceAlerts[number]["key"], price: number | undefined, threshold?: number | null) {
  return price != null && Number.isFinite(price) && price > 0 &&
    threshold != null && Number.isFinite(threshold) && threshold > 0 &&
    (key === "target_sell" ? price >= threshold : price <= threshold);
}

export function checkWatchPrices(item: WatchItem, now: number, matched: Set<string>) {
  const { last, listingFresh } = rankWatch([item], now)[0];
  if (!listingFresh || !last) return [];
  const alerts: string[] = [];
  for (const { field, key, message } of watchPriceAlerts) {
    const id = item.id + ":" + key;
    if (!watchPriceHit(key, last.price, item[field])) matched.delete(id);
    else if (!matched.has(id)) {
      matched.add(id);
      alerts.push(item.name + " · " + message + " · " + formatMoney(last.price, item.currency));
    }
  }
  return alerts;
}

export function scheduleRefresh(deadline: number, refresh: () => void) {
  const timer = setTimeout(refresh, Math.max(0, deadline - Date.now()));
  return () => clearTimeout(timer);
}
