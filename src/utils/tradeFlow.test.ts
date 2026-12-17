import { expect, it } from "vitest";
import { asTradeTrial, type Pair } from "./market";
import { createTradeLedgerEntry, tradeMoney } from "./tradeFlow";
import { normalizeLedger } from "./ledger";

const at = Date.parse("2026-12-15T10:30:00.000Z");
const stamp = new Date(at).toISOString();
const name = "Revolution Case";
const pair: Pair = {
  offer: { price: 0.84, quantity: 3, fetched: stamp },
  steam: { appid: 730, market_hash_name: name, currency: 23, lowest_price: 1.32,
    lowest_price_raw: null, median_price: null, median_price_raw: null,
    volume: 20, from_cache: false, fetched_at: stamp },
};

it("carries name, platform, both prices, timestamps and currency without copying", () => {
  expect(asTradeTrial(name, "变革", pair, "CNY", at)).toMatchObject({
    name, label: "变革", platform: "Skinport", currency: "CNY", buyPrice: 0.84,
    sellPrice: 1.32, buyFetched: stamp, sellFetched: stamp, volume: 20,
  });
  expect(() => asTradeTrial(name, "变革", pair, "USD", at)).toThrow();
  expect(() => asTradeTrial("Different", "变革", pair, "CNY", at)).toThrow();
  expect(() => asTradeTrial(name, "变革", {...pair, offer: {...pair.offer!, quantity:0}}, "CNY", at)).toThrow();
  expect(() => asTradeTrial(name, "变革", pair, "CNY", at+600000)).toThrow();
});

const trial = asTradeTrial(name, "变革", pair, "CNY", at);
const draft = { id: "same-on-retry", name, appid: trial.appid, rate: trial.rate,
  platform: trial.platform, currency: trial.currency, actualBuy: trial.buyPrice,
  expectedSell: trial.sellPrice, quantity: 2, boughtAt: at, now: at,
  confirmed: true, sellFetched: trial.sellFetched };

it("won't create a holding before the user confirms an actual purchase", () => {
  expect(() => createTradeLedgerEntry({...draft, confirmed: false})).toThrow();
  expect(() => createTradeLedgerEntry({...draft, actualBuy: 0})).toThrow();
  expect(() => createTradeLedgerEntry({...draft, quantity: 1.5})).toThrow();
});

it("stores actual cost as cost, estimate as estimate, and the correct quantity and currency", () => {
  const item = createTradeLedgerEntry({...draft, actualBuy: 0.9});
  expect(normalizeLedger([item], "USD")[0]).toMatchObject({ currency: "CNY", buy_price: 0.9, quantity: 2,
    expected_sell_price: 1.32, sold_price: null, sold_net_received: null, platform: "Skinport" });
  expect(createTradeLedgerEntry({...draft, actualBuy: 0.9, now:at+1}).id).toBe(item.id);
});

it("rejects stale Steam quotes but allows a clearly manual estimate", () => {
  expect(() => createTradeLedgerEntry({...draft, now:at+600000})).toThrow("过期");
  const manual = createTradeLedgerEntry({...draft, sellFetched:null, now:at+600000});
  expect(manual.current_market_price).toBeNull();
  expect(manual.notes).toContain("手填");
});

it("only accepts positive prices with at most two decimals", () => {
  expect(tradeMoney("0.99")).toBe(0.99);
  for (const value of ["", "-1", "12abc", "1e2", "1.999", "Infinity"]) expect(tradeMoney(value)).toBe(0);
});
