import { expect, it } from "vitest";
import { applyDomesticBook, checkWatchRoutes, domesticTracking, listingFromBook, trackDomestic, applySkinportCost, scheduleRefresh, fromHoldings, quoteFile, checkTarget, applyQuote, mergeWatch, rankWatch, refreshBatch } from "./watch";
import type { WatchBook } from "./csqaq";
import { checkWatchPrices } from "./watch";
import { LedgerItem, MarketPriceResult, WatchItem } from "../types";

const rows = mergeWatch([], "Example Case\t78\nOther Case 75", "CNY", 730, 0.1);
const now = Date.parse("2026-01-01T00:00:00Z");
function response(item: WatchItem, time = now): MarketPriceResult {
  return { appid: item.appid, market_hash_name: item.name, currency: 23,
    lowest_price: 115, volume: 34, from_cache: false, lowest_price_raw: null,
    median_price: null, median_price_raw: null, fetched_at: new Date(time).toISOString() };
}
const quoted = rows.map(item => applyQuote(item, response(item)));

it("merges a Steam link by app and currency, preserving history", () => {
  const line = "https://steamcommunity.com/market/listings/730/Example%20Case 80.01";
  const next = mergeWatch(quoted, line, "CNY", 440, 0);
  expect(next).toHaveLength(2);
  expect(next[0]).toMatchObject({ cost: 80.01, rate: 0, history: quoted[0].history });
  expect(mergeWatch(next, line, "USD", 440, 0)).toHaveLength(3);
});
it("rejects an entire invalid paste without mutating stored items", () => {
  expect(() => mergeWatch(rows,"Example Case 12\nOther Case -1","CNY",730,0.1)).toThrow("第 2 行");
  expect(rows[0].cost).toBe(78);
});

it("opts into price-free names and links without changing existing costs or weakening strict entry", () => {
  const link = "https://steamcommunity.com/market/listings/440/Key%20Name";
  expect(() => mergeWatch([], "Revolution Case", "CNY", 730, 0.1)).toThrow();
  const [existing, , box, key] = mergeWatch(quoted,
    "Example Case\nRevolution Case\n" + link, "CNY", 730, 0.1, "手填", true);
  expect(existing).toBe(quoted[0]);
  expect(box).toMatchObject({ name: "Revolution Case", cost: 0, cost_source: "BUFF CSQAQ 跟踪" });
  expect(key).toMatchObject({ name: "Key Name", appid: 440, cost: 0, cost_source: "Steam 盯盘" });
  expect(() => mergeWatch([], "Revolution Case -1", "CNY", 730, 0.1, "手填", true)).toThrow();
});

it("preserves saved alerts and thumbnails when a manual price changes", () => {
  const row = { ...quoted[0], target_sell_price: 120, stop_loss_price: 90, icon_url: "example-icon" };
  expect(mergeWatch([row], "Example Case 80", "CNY", 730, 0.1)[0]).toMatchObject({
    cost: 80, target_sell_price: 120, stop_loss_price: 90, icon_url: "example-icon", history: row.history,
  });
});

it("fires inclusive Steam price alerts independently of costs, volume, and ratio alerts", () => {
  const row = { ...quoted[0], cost: 0, cost_error: "No buy quote", target_sell_price: 115, stop_loss_price: 100 };
  const matched = new Set<string>();
  expect(checkWatchPrices(row, now + 600000, matched)).toEqual([]);
  expect(checkWatchPrices({ ...row, error: "offline" }, now, matched)).toEqual([]);
  expect(checkWatchPrices(row, now, matched)).toEqual([expect.stringContaining("已达目标出货价")]);
  expect(matched.has(row.id + ":target_sell")).toBe(true);
  expect(checkWatchPrices(row, now, matched)).toEqual([]);
  const lower = applyQuote(row, { ...response(row, now + 1), lowest_price: 100, volume: null });
  expect(checkWatchPrices(lower, now + 1, matched)).toEqual([expect.stringContaining("跌破预警价")]);
  expect(matched.has(row.id + ":stop_loss")).toBe(true);
  expect(checkWatchPrices(lower, now + 1, matched)).toEqual([]);
  const higher = applyQuote(lower, response(row, now + 2));
  expect(checkWatchPrices(higher, now + 2, matched)).toEqual([expect.stringContaining("已达目标出货价")]);
  expect(checkWatchPrices({ ...higher, target_sell_price: null }, now + 2, matched)).toEqual([]);
  expect(matched.size).toBe(0);
});
it("orders by fee-adjusted ratios and excludes stale and failed quotes", () => {
  expect(rankWatch(quoted, now).map(r => r.ratio)).toEqual([0.75,0.78]);
  expect(rankWatch(quoted, now+600000)[0].ratio).toBe(Infinity);
  expect(rankWatch([{ ...quoted[0], error: "offline" }], now)[0].ratio).toBe(Infinity);
});
it("checks quote identity and caps history without duplicate timestamps", () => {
  expect(() => applyQuote(rows[0],response(rows[1]))).toThrow();
  expect(() => applyQuote(rows[0],{ ...response(rows[0]), currency: 1 })).toThrow();
  let row = quoted[0];
  for (let i = 0; i <= 120; i++) row = applyQuote(row, response(row,now+i));
  expect(row.history).toHaveLength(120);
  expect(Date.parse(row.history[0].time)).toBe(now+1);
  expect(applyQuote(row,response(row))).toBe(row);
});
it("halts on rate limiting while retaining previous history", async () => {
  const updates: WatchItem[] = [];
  const result = await refreshBatch(quoted, async () => { throw new Error("429"); },
    row => updates.push(row), () => false);
  expect(result).toEqual({ done: 1, failures: 1 });
  expect(updates[0].history).toEqual(quoted[0].history);
  expect(updates[0].error).toContain("429");
});
it("continues after an ordinary error and ignores cancelled responses", async () => {
  const updates: WatchItem[] = [];
  await refreshBatch(rows, async row => {
    if (row === rows[0]) throw new Error("offline");
    return response(row);
  }, row => updates.push(row), () => false);
  expect(updates[1].history).toHaveLength(1);
  let stop = false;
  await refreshBatch(rows, async row => { stop = true; return response(row); },
    row => updates.push(row), () => stop);
  expect(updates).toHaveLength(2);
});

const holding: LedgerItem = {
  id: "a", currency: "CNY", appid: 730, name: "Case", market_hash_name: "Example Case",
  quantity: 2, publisher_rate: 0.1, buy_price: 60, status: "ready", bought_at: "2025-01-01T00:00:00Z",
  cooldown_days: 0, platform: "manual", game_label: "CS2", expected_sell_price: 100,
  sold_price: null, sold_net_received: null, current_market_price: null, notes: "",
};

it("imports weighted cost only for current open positions", () => {
  const { added } = fromHoldings([], [holding, { ...holding, quantity: 1, buy_price: 90 },
    { ...holding, currency: "USD" }, { ...holding, status: "sold" }], "CNY");
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({ cost: 70, cost_source: "持仓均价快照", rate: 0.1 });
  expect(fromHoldings(rows, [holding], "CNY").added).toHaveLength(0);
});
it("skips conflicting rates", () => {
  const result = fromHoldings([], [holding, { ...holding, publisher_rate: 0 }], "CNY");
  expect(result).toEqual({ added: [], conflicts: 1 });
});
it("previews standard two-column CSV and TSV and rejects invalid rows", () => {
  expect(quoteFile('\uFEFFname,price\r\n"Item, X",15.50')).toBe("Item, X\t15.50");
  expect(quoteFile("饰品名称\t买入价\nBox\t3")).toBe("Box\t3");
  expect(() => quoteFile("Box,1,2")).toThrow();
  expect(() => quoteFile("Box,0")).toThrow();
});
it("alerts only on first or renewed hits, ignoring failures and stale prices", () => {
  const seen = new Set<string>();
  const hit = (row: WatchItem) => checkTarget(row, now, 0.78, 30, seen);
  expect(checkTarget(quoted[0], now+600000, 0.78, 30, seen)).toBeNull();
  expect(hit(quoted[0])).toContain("0.780");
  expect(hit({ ...quoted[0], error: "offline" })).toBeNull();
  expect(hit(quoted[0])).toBeNull();
  expect(hit({ ...quoted[0], cost: 80 })).toBeNull();
  expect(hit(quoted[0])).toContain("Example Case");
});
it("never ranks or alerts on an expired or unverified Skinport price even with fresh Steam", () => {
  const legacy = { ...quoted[0], cost_source: "Skinport 快照 2025/12/31" };
  const expired = { ...legacy, cost_fetched_at: new Date(now - 600000).toISOString() };
  for (const row of [legacy, expired, { ...legacy, cost_fetched_at: "invalid" }]) {
    expect(rankWatch([row], now)[0]).toMatchObject({ ratio: Infinity, costStale: true });
    expect(checkTarget(row, now, 0.8, 0, new Set())).toBeNull();
  }
  const fresh = applySkinportCost(legacy, { price: 75, quantity: 2, fetched: new Date(now).toISOString() }, now);
  expect(rankWatch([fresh], now)[0].ratio).toBe(0.75);
  expect(checkTarget(fresh, now, 0.8, 0, new Set())).toContain("0.750");
  expect(rankWatch([applySkinportCost(fresh, undefined, now)], now)[0].ratio).toBe(Infinity);
});

it("keeps manual and file costs separate from expiring automatic quotes", () => {
  const old = { ...quoted[0], cost_source: "Skinport", cost_fetched_at: "invalid" };
  const [updated] = mergeWatch([old], "Example Case 70", "CNY", 730, 0.1, "文件报价");
  expect(updated.cost_fetched_at).toBeNull();
  expect(applySkinportCost(updated, undefined, now)).toBe(updated);
  expect(rankWatch([updated], now)[0].ratio).toBe(0.7);
});

it("requires a known volume for volume-limited alerts", () => {
  const row = applyQuote(rows[0], { ...response(rows[0]), volume: null });
  expect(checkTarget(row, now, 0.8, 1, new Set())).toBeNull();
  expect(checkTarget(row, now, 0.8, 0, new Set())).toContain("Example Case");
});
it("cancels the previous timer and schedules exactly one overdue refresh", async () => {
  let count = 0;
  const cancel = scheduleRefresh(Date.now(), () => count++);
  cancel();
  await new Promise<void>(resolve => scheduleRefresh(Date.now()-1, () => { count++; resolve(); }));
  expect(count).toBe(1);
});

const ts = (ms: number) => new Date(ms).toISOString();
const watchBook = (source = now): WatchBook => ({
  name: rows[0].name, source_at: ts(source),
  quotes: {id: 42, fetched_at:ts(now),buff_price:70,buff_quantity:5,yy_price:64,yy_quantity:3},
  steam_listing:115, steam_volume:27,
  bid:{price:100,quantity:55,fetched_at:ts(now),source_at:ts(source)},
});
const domestic = trackDomestic(quoted[0], "BUFF");
const withBook = (base:WatchItem, book:WatchBook) => {
  const cost = applyDomesticBook(base, book, now);
  const listing = listingFromBook(cost, book, now);
  return listing ? applyQuote(cost, listing) : cost;
};

it("migrates only CSQAQ snapshot sources and ranks tracked listings separately from Steam direct history", () => {
  const snapshot = {...quoted[0],cost_source:"BUFF CSQAQ 快照",cost_fetched_at:ts(now)};
  expect(domesticTracking(snapshot)).toBe("BUFF");
  expect(rankWatch([snapshot],now)[0].ratio).toBe(Infinity);
  expect(domesticTracking({...snapshot,cost_source:"BUFF 手录快照"})).toBe(null);
  expect(domesticTracking({...snapshot,currency:"USD"})).toBe(null);
  const next = withBook(snapshot, watchBook(now - 14 * 60000));
  const result = rankWatch([next],now)[0];
  expect(result.last?.time).toBe(ts(now - 14 * 60000));
  expect(result.last?.provider).toBe("CSQAQ");
  expect(result.listingRatio).toBe(0.7);
  expect(result.bidRatio).toBeGreaterThan(result.listingRatio);
  expect(rankWatch([next],now+60001)[0].ratio).toBe(Infinity);
  expect(mergeWatch([next], "Example Case 76", "CNY", 730, .1)[0].watch_bid).toBeNull();
});

it("never uses the other buyer platform or local arrival time as fallback", () => {
  const old = withBook(domestic,watchBook());
  const book = watchBook();
  for (const [input, error] of [
    [{...book, source_at: null}, "未提供数据时间"],
    [watchBook(now-16*60000), "已过期"],
    [{...book, name:"wrong"},"暂无匹配"],
    [{...book,quotes:{...book.quotes,buff_quantity:0}},"BUFF 暂无有效"],
    [{...book,quotes:{...book.quotes,buff_price:null}},"BUFF 暂无有效"],
  ] as [WatchBook,string][]) {
    const next = withBook(old,input);
    expect(next.cost).toBe(70);
    expect(next.cost_error).toContain(error);
    expect(checkWatchRoutes(next,now,1,0,new Set())).toEqual([]);
  }
  const yy = trackDomestic(old,"悠悠有品");
  expect(yy.cost).toBe(0);
  expect(withBook(yy,book).cost).toBe(64);
  const failed = applyDomesticBook(old,null,now,"CSQAQ 限流");
  expect(failed.cost_error).toBe("CSQAQ 限流");
  expect(rankWatch([failed],now,"bid")[0].ratio).toBe(Infinity);
});

it("uses separate edges for listing and bid and never treats bid quantity as Steam daily volume", () => {
  const row = withBook(domestic,watchBook());
  const seen = new Set<string>();
  expect(checkWatchRoutes(row,now,0.75,0,seen)).toEqual([expect.stringContaining("Steam 挂牌")]);
  expect(checkWatchRoutes(row,now,0.90,0,seen)).toEqual([expect.stringContaining("Steam 最高求购")]);
  expect(checkWatchRoutes(row,now,0.90,0,seen)).toEqual([]);
  expect(checkWatchRoutes(row,now,0.90,30,new Set())).toEqual([]);
  const noListing = withBook(domestic,{...watchBook(),steam_listing:null});
  expect(checkWatchRoutes(noListing,now,0.90,1,new Set())).toEqual([]);
  expect(checkWatchRoutes(noListing,now,0.90,0,new Set())).toEqual([expect.stringContaining("Steam 最高求购")]);
  const noBid = withBook(domestic,{...watchBook(),bid:null});
  expect(rankWatch([noBid],now,"bid")[0].ratio).toBe(Infinity);
});

it("stops before fetching or publishing Steam quotes if domestic detail is cancelled", async () => {
  let stop=false, steamCalls=0, updates=0;
  const result = await refreshBatch([domestic], async item => { steamCalls++; return response(item); },
    () => updates++, () => stop, async item => { stop=true; return withBook(item,watchBook()); });
  expect([result.done,steamCalls,updates]).toEqual([0,0,0]);
});
