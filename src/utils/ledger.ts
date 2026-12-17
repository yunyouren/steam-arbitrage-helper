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
  let spent = 0;
  let net = 0;
  for (const item of items) {
    if (isSteamWalletCost(item) || item.status !== "sold" || !item.sold_at || !item.sold_net_received) continue;
    spent += Math.round(item.buy_price * 100) * item.quantity;
    net += Math.round(item.sold_net_received * 100) * item.quantity;
  }
  return { totalRealizedNet: net / 100, overallRatio: net ? spent / net : 0, saved: (net - spent) / 100 };
}
