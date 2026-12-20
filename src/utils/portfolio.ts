import type { CurrencyCode, LedgerItem } from "../types";
import type { RankedWatch, WatchBasis } from "./watch";
import { isSteamWalletCost } from "./ledger";
import { calcFromBuyerPrice } from "./steamFee";
import type { InventoryGroup } from "./steamImport";
import type { ChartPoint } from "./csqaqHistory";
import { beijingDay, DAY_MS } from "./weekForecast";

function batchNetCents(price: number, item: LedgerItem) {
  return Math.round(calcFromBuyerPrice(price, item.publisher_rate).sellerReceives * 100) * item.quantity;
}

// A top bid with insufficient or unknown depth cannot value the whole position.
export function holdingSaleTotals(rows: LedgerItem[], quote: RankedWatch, basis: WatchBasis) {
  const price = basis === "bid" ? quote.bid?.price : quote.listingFresh ? quote.last.price : null;
  if (!price || !rows.length) return null;
  const units = rows.reduce((sum, i) => sum + i.quantity, 0);
  if (basis === "bid" && (quote.bid?.quantity ?? 0) < units) return null;
  const gross = Math.round(price * 100) * units;
  const net = rows.reduce((sum, i) => sum + batchNetCents(price, i), 0);
  return { gross: gross / 100, net: net / 100 };
}

// Only the next verified batch determines progress. Later purchases must not reset it.
export function nextUnlock(items: LedgerItem[], now: number) {
  let next: { at: number; quantity: number; progress: number } | null = null;
  for (const item of items) {
    if (item.status !== "locked" || item.unlock_unverified || !item.cooldown_days) continue;
    const start = Date.parse(item.bought_at);
    const duration = item.cooldown_days * DAY_MS;
    const at = start + duration;
    if (!(at > now)) continue;
    if (!next || at < next.at) {
      next = { at, quantity: item.quantity, progress: Math.max(0, (now-start)/duration) };
    } else if (at === next.at) next.quantity += item.quantity;
  }
  return next;
}

export function nextLocalMidnight(now: number) {
  const midnight = new Date(now);
  return midnight.setHours(24, 0, 0, 0);
}

export function unlocksToday(item: LedgerItem, now: number, midnight: number) {
  if (item.status !== "locked" || item.unlock_unverified) return false;
  const unlock = Date.parse(item.bought_at) + item.cooldown_days * DAY_MS;
  return unlock > now && unlock < midnight;
}

// Restrict batches before grouping so a single item can belong to several tabs.
export function batchesForScope(ledger: LedgerItem[], scope: string, now: number) {
  if (scope === "今日解冻") {
    const midnight = nextLocalMidnight(now);
    return ledger.filter(row => unlocksToday(row, now, midnight));
  }
  if (scope === "可出售" || scope === "保护期中") {
    const status = scope === "可出售" ? "ready" : "locked";
    return ledger.filter(row => row.status === status && !row.unlock_unverified);
  }
  return ledger;
}

// Cash cost and listing coverage are independent of the selected ranking basis.
export function portfolioSnapshot(items: LedgerItem[], ranked: RankedWatch[], currency: CurrencyCode, now: number) {
  const quotes = new Map(ranked.filter(r => r.item.currency === currency)
    .map(r => [r.item.appid + ":" + r.item.name, r]));
  let readyNet = 0, readyCovered = 0;
  let cost = 0, coveredCost = 0, net = 0, covered = 0, knownUnits = 0, units = 0, ready = 0, today = 0;
  const midnight = nextLocalMidnight(now);
  const dueItems = new Set<string>();
  const missingQuotes = new Set<string>();
  const open = items.filter(i => i.currency === currency && i.status !== "sold");
  for (const i of open) {
    const key = i.appid + ":" + i.market_hash_name.trim();
    const quote = quotes.get(key);
    const price = quote?.listingFresh ? quote.last.price : null;
    const known = !isSteamWalletCost(i) && i.buy_price > 0;
    const basis = known ? Math.round(i.buy_price * 100) * i.quantity : 0;
    const amount = price ? batchNetCents(price, i) : 0;
    if (!price) missingQuotes.add(key);
    if (unlocksToday(i, now, midnight)) {
      today += i.quantity;
      dueItems.add(key);
    }
    if (i.status === "ready" && !i.unlock_unverified) {
      ready += i.quantity;
      if (amount) { readyNet += amount; readyCovered += i.quantity; }
    }
    units += i.quantity;
    cost += basis;
    if (known) knownUnits += i.quantity;
    if (amount && known) {
      coveredCost += basis;
      net += amount;
      covered += i.quantity;
    }
  }
  return { dueItems, missingQuotes, cost, knownUnits, net, covered, ratio: net ? coveredCost / net : null,
    units, ready, readyNet, readyCovered, today, next: nextUnlock(open, now) };
}

export function reconcileInventory(groups:InventoryGroup[], ledger:LedgerItem[]) {
  const rows=new Map<string,{name:string;zh?:string|null;actual:number;expected:number}>();
  function get(name:string) {
    const row=rows.get(name) ?? {name,actual:0,expected:0,zh:null};
    rows.set(name,row);
    return row;
  }
  for(const group of groups){
    const row=get(group.name);
    row.actual+=group.quantity;
    row.zh ||= group.zh_name;
  }
  for(const item of ledger){
    if(item.appid!==730 || item.status==="sold" || item.status==="listed") continue;
    const name=item.market_hash_name.trim()||item.name.trim();
    get(name).expected+=item.quantity;
  }
  return [...rows.values()].filter(r=>r.actual!==r.expected)
    .sort((a,b)=>Math.abs(b.actual-b.expected)-Math.abs(a.actual-a.expected));
}

export function liquidity(prices:ChartPoint[],volumes:ChartPoint[],now:number){
  const day=beijingDay(now);
  const daily=new Map<number,number>();
  for(const p of volumes) if(p.value!==null && Number.isFinite(p.value) && p.value>=0) daily.set(beijingDay(p.at),p.value);
  function average(days:number){
    let total=0;
    for(let d=day-days;d<day;d++){
      const v=daily.get(d);
      if(v===undefined)return null;
      total+=v;
    }
    return total/days;
  }
  const closes=new Map<number,number>();
  for(const p of [...prices].sort((a,b)=>a.at-b.at)){
    const d=beijingDay(p.at);
    if(d>=day-7 && d<day && p.value!==null && Number.isFinite(p.value) && p.value>0) closes.set(d,p.value);
  }
  const values=[...closes.values()];
  const high=Math.max(...values), low=Math.min(...values);
  return {week:average(7),month:average(30),range:values.length===7?(high-low)/low:null};
}
