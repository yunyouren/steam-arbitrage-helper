import { reconcileInventory, liquidity } from "./portfolio";
import { expect, it } from "vitest";
import { STEAM_WALLET_PLATFORM, normalizeLedger, timedStatus, recordSale, groupSales, reviewSales, salesInPeriod, realizedTotals, salesByItem, saleKey } from "./ledger";
import { buyerPaysFromReceivedCents, sellerReceivesFromBuyerCents } from "./steamFee";

const legacy = {
  id: "a", name: "Example", market_hash_name: "Example", platform: "manual",
  appid: 730, game_label: "CS2", quantity: 3, notes: "", status: "locked",
  bought_at: "2024-01-01T00:00:00Z", buy_price: 78, expected_sell_price: 115,
  current_market_price: 115, cooldown_days: 7, sold_price: null, sold_net_received: null,
};
const [item] = normalizeLedger([legacy], "CNY");
const at = "2024-01-09T00:00:00Z";

it("totals confirmed sales of the same item without mixing currencies, games or unverified estimates", () => {
  const [rest, first] = recordSale(item, 1, 7.9, 6.88, at);
  const [second] = recordSale(rest, 2, 8.01, 6.98, at);
  const totals = salesByItem([first, second, {...first, sold_at:null}, rest,
    {...second, currency:"USD"}, {...first, appid:440}]);
  expect(totals.size).toBe(3);
  expect(totals.get(saleKey(first))).toEqual({count:2, units:3, grossCents:2392, netCents:2084});
});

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
    .toMatchObject({ realizedCost: 156, gross: 230, totalRealizedNet: 200, overallRatio: 0.78, saved: 44, units: 2 });
  expect(recordSale(remaining, 1, 100, 70, at)).toHaveLength(1);
});
it("separates open and unverified costs from realized proceeds and excludes wallet purchases", () => {
  const [remaining, sold] = recordSale(item, 2, 115, 100, at);
  const totals = realizedTotals([remaining, sold, {...sold,sold_at:null}, {...sold,buy_price:0},
    {...sold,platform:STEAM_WALLET_PLATFORM}]);
  expect(totals).toMatchObject({totalCost:390,realizedCost:156,gross:460,totalRealizedNet:400,units:4,overallRatio:0.78});
});
it("rejects overselling and impossible net proceeds", () => {
  expect(() => recordSale(item, 4, 100, 90, at)).toThrow();
  expect(() => recordSale(item, 1, 100, 101, at)).toThrow();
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

it("reconciles both currencies and protected stacks without sold or listed items",()=>{
  const inv=[{name:"Example",quantity:2,marketable:true},{name:"Example",quantity:4,marketable:false,trade_protected:true}];
  expect(reconcileInventory(inv,[item,{...item,currency:"USD"},{...item,status:"sold"},{...item,status:"listed"}])).toEqual([]);
  expect(reconcileInventory(inv,[item])[0]).toMatchObject({actual:6,expected:3});
});

it("omits incomplete days and never fills gaps with zero",()=>{
  const now=Date.parse("2026-01-31T00:00:00Z");
  const points=Array.from({length:31},(_,i)=>({at:now-i*86400000,value:i||999,quantity:null}));
  expect(liquidity(points,points,now)).toEqual({week:4,month:15.5,range:6});
  expect(liquidity(points.slice(2),points.slice(2),now)).toEqual({week:null,month:null,range:null});
});

it("compares matching cash sales and weights holding durations by quantity", () => {
  const [sold] = recordSale(item, 3, 115, 100, at);
  const other = {...sold, quantity:1, bought_at:"2024-01-05T00:00:00Z", expected_sell_price:0, sold_net_received:90};
  const result = reviewSales([sold,other,item,{...sold,sold_at:null},{...sold,platform:STEAM_WALLET_PLATFORM}]);
  expect(result).toMatchObject({units:4,days:7,realizedCost:312,totalRealizedNet:390,
    comparison:{units:3,expected:0.78,actual:0.78}});
  expect(result.overallRatio).toBeCloseTo(0.8);
  expect(reviewSales([{...sold,buy_price:0}]).comparison).toBeNull();
  expect(reviewSales([{...sold,bought_at:"2024-02-01"}]).days).toBeNull();
});

it("uses local sale days including today for time ranges", () => {
  const [sold] = recordSale(item,3,115,100,at);
  const now = new Date(2025,0,2,12).getTime();
  const rows = [new Date(2024,11,3,23,59),new Date(2024,11,4),new Date(2025,0,1),new Date(now+1)]
    .map(d=>({...sold,sold_at:d.toISOString()}));
  expect(salesInPeriod(rows,"近 30 天",now)).toEqual(rows.slice(1,3));
  expect(salesInPeriod(rows,"本月",now)).toEqual([rows[2]]);
  expect(salesInPeriod([...rows,item,{...sold,sold_at:null}],"全部时间",now)).toEqual(rows.slice(0,3));
});

it("groups confirmed sales by purchase platform or market identity, excluding wallet purchases", () => {
  const [sold] = recordSale(item,3,115,100,at);
  const rows = [{...sold,platform:"BUFF"},{...sold,quantity:1,platform:"网易 BUFF"},
    {...sold,platform:"悠悠有品",buy_price:65},{...sold,platform:STEAM_WALLET_PLATFORM}];
  expect(groupSales(rows,"按平台").map(group=>[group.label,group.units])).toEqual([["悠悠有品",3],["BUFF",4]]);
  expect(groupSales(rows,"按饰品")).toMatchObject([{units:7,totalRealizedNet:700}]);
});
