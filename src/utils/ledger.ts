import { calcFromBuyerPrice } from "./steamFee";
import type { CurrencyCode, LedgerItem } from "../types";

export const STEAM_WALLET_PLATFORM="Steam 社区市场（钱包）";
export const isSteamWalletCost=(item:LedgerItem)=>item.platform===STEAM_WALLET_PLATFORM;

export function normalizeLedger(input: unknown, fallback: CurrencyCode): LedgerItem[] {
  if (!Array.isArray(input)) throw new Error("台账必须为数组");
  const ids = new Set<string>();
  const money = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1e12;
  const date = (s: unknown) => typeof s === "string" && Number.isFinite(Date.parse(s));
  return input.map((row, index) => {
    const item = { ...row, currency: row?.currency ?? fallback, publisher_rate: row?.publisher_rate ?? 0.1 };
    if (!["id","name","market_hash_name","platform","game_label","notes"].every(k => typeof item[k] === "string")
      || !item.id || ids.has(item.id) || !item.name.trim()
      || !["CNY","USD"].includes(item.currency) || ![0,0.05,0.1].includes(item.publisher_rate)
      || !["locked","ready","listed","sold"].includes(item.status)
      || ![item.appid,item.quantity].every(n => Number.isInteger(n) && n > 0 && n <= 4294967295)
      || !Number.isInteger(item.cooldown_days) || item.cooldown_days < 0 || item.cooldown_days > 36500
      || (item.unlock_unverified != null && typeof item.unlock_unverified !== "boolean")
      || !date(item.bought_at) || !money(item.buy_price) || !money(item.expected_sell_price)
      || ![item.current_market_price,item.sold_price,item.sold_net_received].every(n => n === null || money(n))
      || (item.sold_at != null && (!date(item.sold_at) || item.status !== "sold" ||
        !(item.sold_price > 0 && item.sold_net_received > 0 && item.sold_net_received <= item.sold_price)))) {
      throw new Error("第 " + (index + 1) + " 条记录无效或 ID 重复");
    }
    ids.add(item.id);
    if (item.status !== "sold") { item.sold_price = null; item.sold_net_received = null; }
    return item;
  });
}

export function timedStatus(item: LedgerItem, now: number): LedgerItem {
  if (item.status === "sold" || item.status === "listed" || item.unlock_unverified) return item;
  const locked = Date.parse(item.bought_at) + item.cooldown_days * 86400000 > now;
  return { ...item, status: locked ? "locked" : "ready" };
}

export function recordSale(item: LedgerItem, quantity: number, price: number, net: number, at: string): LedgerItem[] {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > item.quantity ||
      !Number.isFinite(price) || !(net > 0 && net <= price) ||
      !Number.isFinite(Date.parse(at)) || Date.parse(at) < Date.parse(item.bought_at) || Date.parse(at) > Date.now()) {
    throw new Error("请检查成交数量、单价、单件到账和成交时间");
  }
  const sold: LedgerItem = { ...item, status: "sold", unlock_unverified:false, quantity, sold_price: price, sold_net_received: net, sold_at: at };
  if (item.status === "sold" && quantity !== item.quantity) throw new Error("核对成交时请保留原成交数量");
  if (quantity === item.quantity) return [sold];
  return [{ ...item, quantity: item.quantity - quantity }, { ...sold, id: crypto.randomUUID() }];
}

export function realizedTotals(items: LedgerItem[]) {
  let spent = 0, gross = 0, net = 0, coveredNet = 0, units = 0, totalCost = 0;
  for (const item of items) {
    if (isSteamWalletCost(item)) continue;
    const cost = Math.round(item.buy_price * 100) * item.quantity;
    totalCost += cost;
    if (item.status !== "sold" || !item.sold_at || !item.sold_price || !item.sold_net_received) continue;
    const proceeds = Math.round(item.sold_net_received * 100) * item.quantity;
    units += item.quantity;
    gross += Math.round(item.sold_price * 100) * item.quantity;
    net += proceeds;
    if (cost > 0) {
      spent += cost;
      coveredNet += proceeds;
    }
  }
  return { totalCost: totalCost / 100, realizedCost: spent / 100, gross: gross / 100,
    totalRealizedNet: net / 100, overallRatio: coveredNet ? spent / coveredNet : 0, saved: (coveredNet - spent) / 100, units };
}

export function saleKey(item: LedgerItem) {
  return item.currency + ":" + item.appid + ":" + (item.market_hash_name.trim() || item.name.trim());
}

// Old "sold" rows without a transaction date can contain estimates instead of sale prices.
export function salesByItem(items: LedgerItem[]) {
  const groups = new Map<string, { count: number; units: number; grossCents: number; netCents: number }>();
  for (const item of items) {
    if (item.status !== "sold" || !item.sold_at || !item.sold_price || !item.sold_net_received) continue;
    const key = saleKey(item);
    const group = groups.get(key) ?? { count: 0, units: 0, grossCents: 0, netCents: 0 };
    group.count++;
    group.units += item.quantity;
    group.grossCents += Math.round(item.sold_price * 100) * item.quantity;
    group.netCents += Math.round(item.sold_net_received * 100) * item.quantity;
    groups.set(key, group);
  }
  return groups;
}

export type SalePeriod = "全部时间" | "本月" | "近 30 天";

export function salesInPeriod(rows: LedgerItem[], period: SalePeriod, now: number) {
  const today = new Date(now);
  const start = period === "全部时间" ? -Infinity : new Date(today.getFullYear(), today.getMonth(),
    period === "本月" ? 1 : today.getDate() - 29).getTime();
  return rows.filter(row => {
    if (row.status !== "sold" || !row.sold_at) return false;
    const sold = Date.parse(row.sold_at);
    return sold >= start && sold <= now;
  });
}

export function reviewSales(rows: LedgerItem[]) {
  const totals = realizedTotals(rows);
  let duration = 0, timedUnits = 0, comparable = 0, cost = 0, expected = 0, actual = 0;
  for (const row of rows) {
    if (isSteamWalletCost(row) || row.status !== "sold" || !row.sold_at || !row.sold_price || !row.sold_net_received) continue;
    const ms = Date.parse(row.sold_at) - Date.parse(row.bought_at);
    if (ms >= 0) {
      duration += ms * row.quantity;
      timedUnits += row.quantity;
    }
    if (!row.expected_sell_price || !row.buy_price) continue;
    const net = calcFromBuyerPrice(row.expected_sell_price, row.publisher_rate).sellerReceives;
    if (!net) continue;
    cost += Math.round(row.buy_price * 100) * row.quantity;
    expected += Math.round(net * 100) * row.quantity;
    actual += Math.round(row.sold_net_received * 100) * row.quantity;
    comparable += row.quantity;
  }
  return { ...totals, days: timedUnits ? duration / timedUnits / 86400000 : null,
    comparison: expected && actual && cost ? { units: comparable, expected: cost / expected, actual: cost / actual } : null };
}

export function groupSales(rows: LedgerItem[], by: "按平台" | "按饰品") {
  const groups = new Map<string, LedgerItem[]>();
  for (const row of rows) {
    const key = by === "按平台" ? (row.platform === "网易 BUFF" ? "BUFF" : row.platform) : saleKey(row);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return Array.from(groups, ([key, sales]) => ({
    key, hash: by === "按饰品" ? sales[0].market_hash_name : "",
    label: by === "按平台" ? key : sales[0].name || sales[0].market_hash_name,
    ...reviewSales(sales),
  })).filter(group => group.units > 0)
    .sort((a,b) => (a.overallRatio || Infinity) - (b.overallRatio || Infinity) || b.units - a.units);
}
