import { expect, it } from "vitest";
import { asWatch, cases, compare, Pair } from "./market";

const now = Date.now();
const stamp = new Date(now).toISOString();
const name = cases[0][0];
const sample: Pair = {
  offer: { price: 78, fetched: stamp, quantity: 4 },
  steam: {
    appid: 730, currency: 23, market_hash_name: name, lowest_price: 115,
    median_price: null, volume: 100, lowest_price_raw: null, median_price_raw: null,
    fetched_at: stamp, from_cache: false,
  },
};

it("compares same-currency prices after fees", () => {
  expect(compare(sample, now)).toEqual({ net: 100, ratio: 0.78 });
  expect(new Set(cases.map(c => c[0])).size).toBe(12);
});
it("excludes stale, missing and unsuccessful prices", () => {
  expect(compare(sample, now + 600000).ratio).toBe(Infinity);
  expect(compare({ steam: sample.steam }, now).ratio).toBe(Infinity);
  expect(compare({ ...sample, error: "429" }, now).ratio).toBe(Infinity);
});
it("copies a snapshot and rejects a mismatched market or currency", () => {
  const watch = asWatch(name, sample, "CNY");
  expect(watch).toMatchObject({ cost: 78, cost_source: "Skinport", cost_fetched_at: stamp });
  expect(watch.history[0].price).toBe(115);
  expect(() => asWatch(name, sample, "USD")).toThrow();
  expect(() => asWatch("Other", sample, "CNY")).toThrow();
});
