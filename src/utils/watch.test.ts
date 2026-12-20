import { expect, it } from "vitest";
import { refreshWatchBid, weeklyTrend, watchResults } from "./watch";
import { batchesForScope, holdingSaleTotals, nextUnlock, portfolioSnapshot } from "./portfolio";
import { STEAM_WALLET_PLATFORM } from "./ledger";
import { watchPositions, inWatchScope, needsQuoteRetry, syncHoldings, applyDomesticBook, checkWatchRoutes, domesticTracking, listingFromBook, trackDomestic, applySkinportCost, scheduleRefresh, fromHoldings, quoteFile, checkTarget, applyQuote, mergeWatch, rankWatch, refreshBatch } from "./watch";
import type { WatchBook } from "./csqaq";
import { alertSummary, selectVisibleInventory, checkWatchPrices } from "./watch";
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
  expect(box).toMatchObject({ name: "Revolution Case", cost: 0, cost_source: "Steam 盯盘" });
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
  expect(added[0]).toMatchObject({ cost: 70, cost_source: "台账同步", rate: 0.1 });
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

it("preserves hidden inventory selections and excludes watched items", () => {
  const rows = [{ name:"A", trade_protected:true }, { name:"B", trade_protected:false },
    { name:"C", trade_protected:true }];
  const watched = new Set(["C"]);
  const all = selectVisibleInventory(new Set(["hidden"]), rows, watched, "all");
  expect([...all]).toEqual(["hidden","A","B"]);
  expect([...selectVisibleInventory(all, rows, watched, "protected")]).toEqual(["hidden","A"]);
  expect([...selectVisibleInventory(all, rows, watched, "none")]).toEqual(["hidden"]);
});
it("switches back to Steam without reusing a domestic price", () => {
  const next = trackDomestic({...trackDomestic(quoted[0],"BUFF"),cost:50,error:"offline"},null);
  expect(next).toMatchObject({cost:0,cost_source:"Steam 盯盘",error:null,watch_bid:null});
  expect(domesticTracking(next)).toBeNull();
  expect(rankWatch([next], now)[0].ratio).toBe(Infinity);
});
it("summarizes simultaneous alerts in a single desktop message", () => {
  expect(alertSummary(["A"])).toBe("A");
  expect(alertSummary(["A","B","C"])).toContain("3 条提醒");
});

it("keeps native Steam bids separate from listing prices and rejects foreign or stale bids", () => {
  const item = rows[0];
  const book = { currency:23, bid_cents:11000, ask_cents:11500, quantity:4,
    buy_total:45, sell_total:70, fetched_at:new Date(now).toISOString() };
  const live = applyQuote(item,{...response(item),book});
  const row = rankWatch([live],now,"bid")[0];
  expect(row.bid?.price).toBe(110);
  expect(row.bid?.quantity).toBe(4);
  expect(row.bidNet).toBeLessThan(row.net);
  expect(row.ratio).toBeCloseTo(item.cost / row.bidNet);
  expect(rankWatch([live],now+600000)[0].bid).toBeNull();
  for (const changes of [{currency:29},{quantity:0},{bid_cents:0},{buy_total:0}]) {
    const invalid = applyQuote(live,{...response(item),book:{...book,...changes}});
    expect(rankWatch([invalid],now)[0].bid).toBeNull();
    expect(rankWatch([invalid],now)[0].listingFresh).toBe(true);
  }
  const failed = applyQuote(live,{...response(item),book:null,book_error:"429"});
  expect(rankWatch([failed],now)[0].bid).toBeNull();
  expect(failed.book_error).toBe("429");
  expect(needsQuoteRetry(failed)).toBe(true);
  expect(needsQuoteRetry(live)).toBe(false);
});

function bidFixture(currency = 29) {
  const at = Date.now();
  const calls: string[] = [];
  const book = { currency, bid_cents: 933, ask_cents: 937, quantity: 3, buy_total: 90, sell_total: 60,
    fetched_at: ts(at) };
  const bid = { price: 8, quantity: 21, fetched_at: ts(at), source_at: ts(at - 60000) };
  const sources = {
    steam: async () => { calls.push("Steam"); return book; },
    enabled: async () => { calls.push("status"); return true; },
    csqaq: async (name: string) => { calls.push(name); return bid; },
  };
  return { at, calls, book, bid, sources };
}

it("uses the raw CNY bid for all costs without querying CSQAQ for a bid", async () => {
  const { at, calls, book, bid, sources } = bidFixture(23);
  for (const base of [rows[0], domestic, {...rows[0], cost_source:"台账同步"}]) {
    const next = await refreshWatchBid({...base,watch_bid:bid}, sources, () => false);
    expect(next.watch_bid).toBeNull();
    expect(rankWatch([{...next,watch_bid:bid}],at)[0].bid).toMatchObject({price:9.33,directCurrency:"CNY",quantity:3});
    expect(next.steam_book).toEqual(book);
  }
  expect(calls).toEqual(["Steam","Steam","Steam"]);
});

it("uses the CSQAQ bid alone for a foreign, empty, expired or failed Steam book", async () => {
  const { at, calls, book, bid, sources } = bidFixture();
  const base = applyQuote({...rows[0],cost:4.43,cost_source:"台账同步"},response(rows[0],at));
  for (const steam of [sources.steam, async () => ({...book,currency:23,bid_cents:0}),
    async () => ({...book,currency:23,fetched_at:ts(at-600000)}), async () => {throw new Error("offline");}]) {
    const next = await refreshWatchBid(base, {...sources,steam}, () => false);
    const [ranked] = rankWatch([next],at,"bid");
    expect(ranked.bid).toEqual(bid);
    expect(ranked.bidExpired).toBe(false);
    expect(ranked.ratio).toBeCloseTo(4.43 / ranked.bidNet);
    expect(next).toMatchObject({cost:4.43,cost_source:"台账同步",history:base.history,book_error:null});
    expect(holdingSaleTotals([holding],ranked,"bid")?.gross).toBe(16);
    expect(checkWatchRoutes(next,at,1,0,new Set()).some(s => s.includes("最高求购") && s.includes("CSQAQ"))).toBe(true);
    expect(rankWatch([next],at+600000)[0].bid).toBeNull();
  }
  expect(calls.filter(call => call===base.name)).toHaveLength(4);
});

it("does not borrow CSQAQ prices across games, currencies, disabled credentials or refreshes", async () => {
  const { at, calls, bid, sources } = bidFixture();
  const base = {...rows[0],watch_bid:bid};
  for (const item of [{...base,appid:570},{...base,currency:"USD" as const}]) {
    expect(rankWatch([item],at)[0].bid).toBeNull();
    const next = await refreshWatchBid(item,sources,()=>false);
    expect(next.watch_bid).toBeNull();
  }
  const disabled = await refreshWatchBid(base,{...sources,enabled:async()=>false},()=>false);
  expect(disabled.watch_bid).toBeNull();
  expect(calls).toEqual(["Steam","Steam","Steam"]);
  for (const invalid of [null, {...bid,quantity:0}, {...bid,quantity:-1}, {...bid,price:NaN}, {...bid,source_at:null},
    {...bid,source_at:ts(at-900000)}, {...bid,fetched_at:ts(at-600000)}, {...bid,source_at:ts(at+60000)}]) {
    const next = await refreshWatchBid(base,{...sources,csqaq:async()=>invalid},()=>false);
    expect(next.watch_bid).toBeNull();
    expect(rankWatch([next],at,"bid")[0].ratio).toBe(Infinity);
    expect(checkWatchRoutes(next,at,1,0,new Set())).toEqual([]);
  }
});

it("reuses the verified domestic detail and preserves the bid on a failed listing", async () => {
  const { at, calls, bid, sources } = bidFixture();
  const updates: WatchItem[] = [];
  await refreshBatch([domestic],async()=>{throw new Error("No listing");},row=>updates.push(row),
    ()=>false,async item=>({...item,watch_bid:bid}),sources);
  expect(calls).toEqual(["Steam"]);
  expect(rankWatch(updates,at)[0]).toMatchObject({listingFresh:false,bid});
});

it("stops on Steam rate limiting even when the fallback works, and ignores cancelled lookups", async () => {
  const { calls, bid, sources } = bidFixture();
  const updates: WatchItem[] = [];
  const result = await refreshBatch(rows, async row=>response(row), row=>updates.push(row), ()=>false, undefined,
    {...sources,steam:async()=>{throw new Error("Steam (429)");}});
  expect(result.done).toBe(1);
  expect(updates[0]).toMatchObject({book_error:"Error: Steam (429)",watch_bid:bid});
  let stop=false;
  await refreshBatch(rows, async row=>response(row), row=>updates.push(row), ()=>stop, undefined,
    {...sources,enabled:async()=>{stop=true;return true;}});
  expect(calls).toEqual(["status",rows[0].name,"Steam"]);
  expect(updates).toHaveLength(1);
});

it("syncs open positions and preserves manual costs",()=>{
  const linked = fromHoldings([], [holding], "CNY").added[0];
  const extra = {...holding,buy_price:90,quantity:1};
  const locked = {...linked,cost_source:"手填",cost:32};
  const [updated,manual] = syncHoldings([linked,locked],[holding,extra]);
  expect(updated.cost).toBe(70);
  expect(manual).toBe(locked);
  expect(syncHoldings([updated],[extra])[0].cost).toBe(90);
  expect(syncHoldings([updated],[])[0].cost).toBe(0);
  expect(syncHoldings([updated],[extra,{...holding,publisher_rate:0}])[0].cost_error).toBeTruthy();
});

it("only values a holding covered by the highest bid, independently of the acquisition quote",()=>{
  const item:WatchItem = {...rows[0],cost:1.5,steam_book:{currency:23,bid_cents:210,ask_cents:215,
    buy_total:35,sell_total:30,quantity:10,fetched_at:new Date(now).toISOString()}};
  const stale={...item,cost_source:"Skinport",cost_fetched_at:new Date(now-600001).toISOString()};
  const [row] = rankWatch([stale], now, "bid");
  expect(row.ratio).toBe(Infinity);
  const lots = [{...holding,quantity:10}];
  expect(holdingSaleTotals(lots,row,"bid")?.gross).toBe(21);
  expect(holdingSaleTotals([{...holding,quantity:11}],row,"bid")).toBeNull();
  const unknown = {...item,steam_book:{...item.steam_book!,quantity:null}};
  expect(holdingSaleTotals(lots,rankWatch([unknown],now)[0],"bid")).toBeNull();
  expect(holdingSaleTotals(lots,rankWatch([item],now+600000)[0],"bid")).toBeNull();
});

it("groups mixed batches without counting sold, foreign or unverified units as ready", () => {
  const base = {appid:730, market_hash_name:" Case ", currency:"CNY", quantity:2, status:"ready"} as LedgerItem;
  const grouped = watchPositions([base, {...base,status:"locked"}, {...base,status:"listed"},
    {...base,unlock_unverified:true}, {...base,status:"sold"}, {...base,currency:"USD"}], "CNY");
  const pos = grouped.get("730:Case")!;
  expect(pos.units).toBe(8);
  expect(pos.ready).toBe(2);
  expect(inWatchScope("仅关注",pos.rows)).toBe(false);
  expect(inWatchScope("仅关注",[])).toBe(true);
  expect(inWatchScope("保护期中",pos.rows)).toBe(true);
  expect(inWatchScope("可出售",pos.rows)).toBe(true);
  expect(inWatchScope("可出售",[{...base,unlock_unverified:true}])).toBe(false);
});

it("uses ledger cash costs and fresh per-batch listing proceeds independently of watch filters and bids", () => {
  const locked: LedgerItem = {...holding, status:"locked", cooldown_days:7, bought_at:new Date(now-86400000).toISOString()};
  const ledger = [
    locked, {...holding,quantity:1,buy_price:80}, {...holding,quantity:1,market_hash_name:"Other Case"},
    {...holding,platform:STEAM_WALLET_PLATFORM}, {...holding,buy_price:0,unlock_unverified:true},
    {...holding,status:"sold" as const}, {...holding,currency:"USD" as const},
  ];
  const live = rankWatch([quoted[0], {...quoted[1], error:"failure"}],now,"bid");
  const summary = portfolioSnapshot(ledger,live,"CNY",now);
  expect(summary).toMatchObject({units:8, knownUnits:4, ready:4, readyCovered:3, readyNet:30000, cost:26000, net:30000, covered:3});
  expect(summary.ratio).toBeCloseTo(2/3);
  expect(summary.next).toMatchObject({quantity:2,at:now+6*86400000});
  expect(portfolioSnapshot(ledger,rankWatch(quoted,now+600000),"CNY",now+600000))
    .toMatchObject({net:0, readyNet:0, readyCovered:0, covered:0, ratio:null, cost:26000});
});

it("counts units due before local midnight once per batch and shows each item once", () => {
  const noon = new Date(2026, 5, 8, 12).getTime();
  const batch = (hour: number): LedgerItem => ({
    ...holding, status:"locked", cooldown_days:7, bought_at:new Date(2026,5,1,hour).toISOString(),
  });
  const summary = portfolioSnapshot([batch(12), batch(13), batch(21), batch(24),
    {...batch(22), unlock_unverified:true}, {...batch(20),status:"listed"}, {...batch(19),currency:"USD"}],
    [],"CNY",noon);
  expect(summary.today).toBe(4);
  expect([...summary.dueItems]).toEqual(["730:Example Case"]);
});

it("flags missing, failed and expired listings independently of the bid and cost", () => {
  const inventory: LedgerItem[] = [{...holding,buy_price:0}, {...holding,market_hash_name:"Other Case"},
    {...holding,market_hash_name:"New Case"}, {...holding,market_hash_name:"Sold", status:"sold"}];
  const valid = rankWatch([quoted[0],{...quoted[1],error:"network"}],now,"bid");
  expect([...portfolioSnapshot(inventory,valid,"CNY",now).missingQuotes]).toEqual(["730:Other Case","730:New Case"]);
  const later = now + 600000;
  expect(portfolioSnapshot(inventory,rankWatch(quoted,later),"CNY",later).missingQuotes.size).toBe(3);
});

it("derives the nearest verified unlock progress and combines simultaneous batches only", () => {
  const batch: LedgerItem = {...holding,status:"locked",cooldown_days:7,bought_at:new Date(now-2*86400000).toISOString()};
  const earlier = {...batch, bought_at:new Date(now-3*86400000).toISOString()};
  const next = nextUnlock([batch, {...batch,quantity:5}, {...earlier,status:"listed"},
    {...earlier,unlock_unverified:true}, {...batch,bought_at:new Date(now).toISOString()}],now);
  expect(next?.progress).toBeCloseTo(2/7);
  expect(next?.quantity).toBe(7);
  expect(nextUnlock([batch],now+5*86400000)).toBeNull();
});

it("values a full holding only at a fresh price and deducts fees before multiplying", () => {
  const lots = [{...holding,quantity:16}];
  const item = applyQuote(rows[0],{...response(rows[0]),lowest_price:7.90,book:{
    bid_cents:700,ask_cents:790,buy_total:60,sell_total:52,currency:23,quantity:15,fetched_at:new Date(now).toISOString(),
  }});
  const [row] = rankWatch([item],now);
  expect(holdingSaleTotals(lots,row,"listing")).toEqual({gross:126.4,net:110.08});
  expect(holdingSaleTotals(lots,row,"bid")).toBeNull();
  expect(holdingSaleTotals([holding],row,"bid")?.gross).toBe(14);
  expect(holdingSaleTotals(lots,rankWatch([item],now+600000)[0],"listing")).toBeNull();
  expect(holdingSaleTotals([],row,"listing")).toBeNull();
  const split = holdingSaleTotals([holding, {...holding,publisher_rate:0}],row,"listing")!;
  expect(split.gross).toBe(31.6);
  expect(split.net).toBeGreaterThan(6.88*4);
});

it("counts stale, missing and failed data separately from valid non-matches, even in qualified-only mode", () => {
  const items = [quoted[0], {...quoted[1], cost:105}, rows[0],
    {...quoted[0],error:"failed"}, {...quoted[0],cost:0}];
  expect(watchResults(rankWatch(items,now),"listing",0.78,0,true))
    .toMatchObject({comparable:2,hits:1,failed:1,missingCost:1,pending:1});
  const expired = watchResults(rankWatch(quoted,now+600000),"listing",0.78,10,true);
  expect(expired).toMatchObject({hits:0,comparable:0,expired:2,visible:[]});
  expect(watchResults(rankWatch(quoted,now),"listing",0.78,35,true))
    .toMatchObject({hits:0,comparable:2,visible:[]});
  expect(watchResults(rankWatch(quoted,now,"bid"),"bid",0.78,0,false))
    .toMatchObject({hits:0,comparable:0,noBid:2});
});

it("plots only valid local samples in the last seven days from the selected provider", () => {
  const point = (age:number,price:number) => ({time:new Date(now-age).toISOString(), price, volume:null});
  const item = {...rows[0],history:[point(8*86400000,18),point(0,12),point(10000,10),
    point(5000,11),point(-1,33),point(3000,0),{...point(100,55),provider:"CSQAQ" as const}]};
  const trend = weeklyTrend(item,now)!;
  expect(trend.coords).toEqual([{x:0,y:1},{x:.5,y:.5},{x:1,y:0}]);
  expect(trend.change).toBeCloseTo(20);
  expect(weeklyTrend(trackDomestic(item,"BUFF"),now)).toBeNull();
  expect(weeklyTrend({...item,history:[point(0,10),point(0,20)]},now)).toBeNull();
  expect(weeklyTrend({...item,history:[point(1,10),point(0,10)]},now)?.coords[0].y).toBe(.5);
});

it("values only selected lots, with verified quantities and bid depth", () => {
  const time = new Date(2026, 0, 1, 12).getTime();
  const ready = {...holding, quantity:3};
  const locked: LedgerItem = {...holding, quantity:16, status:"locked", cooldown_days:7,
    bought_at:new Date(time - 7*86400000 + 60000).toISOString()};
  const lots: LedgerItem[] = [ready, locked, {...holding,status:"listed"}, {...ready,unlock_unverified:true},
    {...locked,unlock_unverified:true}, {...holding,status:"sold"}];
  const scoped = batchesForScope(lots, "可出售", time);
  expect(scoped).toEqual([ready]);
  expect(batchesForScope(lots,"今日解冻",time)).toEqual([locked]);
  expect(batchesForScope(lots,"保护期中",time)).toEqual([locked]);
  expect(batchesForScope(lots,"全部",time)).toBe(lots);
  const quote = rankWatch([applyQuote(rows[0], {...response(rows[0]),lowest_price:8.01})],now)[0];
  expect(holdingSaleTotals(scoped,quote,"listing")).toEqual({gross:24.03,net:20.94});
  const book = {...quote,bid:{price:7.92,quantity:3,fetched_at:new Date(now).toISOString(),source_at:new Date(now).toISOString()}};
  expect(holdingSaleTotals(scoped,book,"bid")?.gross).toBe(23.76);
  expect(holdingSaleTotals([ready,locked],book,"bid")).toBeNull();
});

it("can show low volume rows without letting them qualify for alerts", () => {
  const ranked=rankWatch(quoted,now);
  expect(watchResults(ranked,"listing",0.9,35,false,false)).toMatchObject({hits:0,visible:ranked});
  expect(watchResults(ranked,"listing",0.9,35,true,false).visible).toEqual([]);
  expect(checkWatchRoutes(quoted[0],now,0.9,35,new Set())).toEqual([]);
});
