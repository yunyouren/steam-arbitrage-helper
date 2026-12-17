import { GAME_PRESETS, type CurrencyCode, type LedgerItem } from "../types";
import { isFreshQuote } from "./watch";

export function tradeMoney(value: string) {
  const text = value.trim();
  const amount = Number(text);
  return /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(text) && amount > 0 && amount < 1e12 ? amount : 0;
}

export function createTradeLedgerEntry(input: {
  id: string; name: string; appid: number; currency: CurrencyCode; platform: string;
  actualBuy: number; expectedSell: number; quantity: number; rate: number;
  boughtAt: number; now: number; confirmed: boolean; sellFetched: string | null;
}): LedgerItem {
  if (!input.confirmed) throw new Error("请确认已经购入，并核对实付单价和数量");
  if (input.sellFetched !== null && !isFreshQuote(input.sellFetched, input.now))
    throw new Error("Steam 报价已过期，请刷新或手填预计寄售价");
  if (![input.actualBuy, input.expectedSell].every(value => Number.isFinite(value) && value > 0 && value < 1e12) ||
      !Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > 4294967295)
    throw new Error("请检查实付单价、预计寄售价和数量");
  const preset = GAME_PRESETS.find(g => g.appid === input.appid) ?? GAME_PRESETS[0];
  const name = input.name.trim() || preset.label + " 饰品";
  return { id: input.id, currency: input.currency, appid: input.appid, name, market_hash_name: name,
    game_label: preset.label, publisher_rate: input.rate, platform: input.platform, buy_price: input.actualBuy,
    quantity: input.quantity, expected_sell_price: input.expectedSell,
    current_market_price: input.sellFetched ? input.expectedSell : null, sold_price: null, sold_net_received: null,
    bought_at: new Date(input.boughtAt).toISOString(), cooldown_days: preset.defaultCooldown,
    status: preset.defaultCooldown ? "locked" : "ready",
    notes: input.sellFetched ? "已确认实付；Steam 寄售价为录入时估算（" + input.sellFetched + "）" : "已确认实付；预计寄售价为手填估算" };
}
