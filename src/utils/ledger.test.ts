import { expect, it } from "vitest";
import { normalizeLedger, timedStatus, recordSale, realizedTotals } from "./ledger";
import { analyzeSevenDayRisk } from "./stats";
import { buyerPaysFromReceivedCents, sellerReceivesFromBuyerCents } from "./steamFee";

const legacy = {
  id: "a", name: "Example", market_hash_name: "Example", platform: "manual",
  appid: 730, game_label: "CS2", quantity: 3, notes: "", status: "locked",
  bought_at: "2024-01-01T00:00:00Z", buy_price: 78, expected_sell_price: 115,
  current_market_price: 115, cooldown_days: 7, sold_price: null, sold_net_received: null,
};
const [item] = normalizeLedger([legacy], "CNY");
const at = "2024-01-09T00:00:00Z";

it("migrates old currency once and preserves explicit fields", () => {
  expect(item).toMatchObject({ currency: "CNY", publisher_rate: 0.1 });
  expect(normalizeLedger([{ ...item, publisher_rate: 0 }], "USD")[0])
    .toMatchObject({ currency: "CNY", publisher_rate: 0 });
});
it("rejects invalid records before replacement", () => {
  for (const rows of [[legacy, legacy], [null], [{ ...item, quantity: -1 }],
    [{ ...item, bought_at: "unknown" }], [{ ...item, currency: "EUR" }]]) {
    expect(() => normalizeLedger(rows, "CNY")).toThrow();
  }
});
it("unlocks at the exact deadline without reopening listed items", () => {
  const deadline = Date.parse(item.bought_at) + 7 * 86400000;
  expect(timedStatus(item, deadline - 1).status).toBe("locked");
  expect(timedStatus(item, deadline).status).toBe("ready");
  expect(timedStatus({ ...item, status: "listed" }, deadline).status).toBe("listed");
});
it("preserves inventory and counts only confirmed sales", () => {
  const [remaining, sold] = recordSale(item, 2, 115, 100, at);
  expect(remaining.quantity).toBe(1);
  expect(sold.id).not.toBe(remaining.id);
  expect(realizedTotals([remaining, sold, { ...sold, sold_at: null }]))
    .toEqual({ totalRealizedNet: 200, overallRatio: 0.78, saved: 44 });
  expect(recordSale(remaining, 1, 100, 70, at)).toHaveLength(1);
});
it("rejects overselling and impossible net proceeds", () => {
  expect(() => recordSale(item, 4, 100, 90, at)).toThrow();
  expect(() => recordSale(item, 1, 100, 101, at)).toThrow();
});
it("does not rate a single price as stable", () => {
  expect(analyzeSevenDayRisk({ buyPrice: 78, currentSellPrice: 115,
    dailyVolume: 300, recentPrices: [115] }).riskLevel).toBe("insufficient");
});
it("round trips all supported rates from 1 to 10000 cents", () => {
  for (const rate of [0, 0.05, 0.1]) {
    for (let n = 1; n <= 10000; n++) {
      const price = buyerPaysFromReceivedCents(n, rate).buyerCents;
      const net = sellerReceivesFromBuyerCents(price, rate).receivedCents;
      if (net !== n) throw new Error(`rate=${rate} net=${net} expected=${n}`);
    }
  }
});
