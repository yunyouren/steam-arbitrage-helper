import { matchesHistoryCurrency } from "./tauriBridge";
import { expect, it } from "vitest";
import { beijingDay, dailySeries, dayLabel, DAY_MS, fitAtOrigin, forecastWeek, type WeekHistory } from "./weekForecast";
import type { ChartPoint } from "./csqaqHistory";

const now = Date.parse("2026-12-16T02:00:00Z");
const today = beijingDay(now);
const point = (day: number, value: number|null, minute=0):ChartPoint =>
  ({at:day*DAY_MS+minute*60000,value,quantity:null});
const points = (f:(i:number)=>number|null) => Array.from({length:180},(_,i)=>point(today-180+i,f(i)));
const history:WeekHistory = {
  listing:points(i=>2*Math.exp(i*.007)),
  bid:points(i=>1.8*Math.exp(i*.006)),
  volume:points(i=>i%7===0 ? 10 : 40+i%5),
};

it("uses Beijing calendar days and ignores today, future data, or invalid prices", () => {
  const midnight = Date.parse("2026-12-15T16:00:00Z");
  expect(dayLabel(beijingDay(midnight-1))).toBe("2026-12-15");
  expect(dayLabel(beijingDay(midnight))).toBe("2026-12-16");
  const list = [point(today-3,1),point(today-3,1.5,2),point(today-1,0),point(today-2,null),point(today,100),point(today+1,200)];
  expect([...dailySeries(list,today)]).toEqual([[today-3,1.5]]);
  expect(dailySeries(list,today,true).get(today-1)).toBe(0);
  expect(forecastWeek({...history, listing:[...history.listing,point(today,1000),point(today+10,777)]},now,"listing"))
    .toEqual(forecastWeek(history,now,"listing"));
});

it("forecasts both prices independently using a 7 calendar day target and backward-only evaluation", () => {
  const listing=forecastWeek(history,now,"listing").forecast!;
  const bid=forecastWeek(history,now,"bid").forecast!;
  expect(listing).not.toBeNull(); expect(bid).not.toBeNull();
  expect(dayLabel(listing.targetDay)).toBe("2026-12-23");
  expect(dayLabel(listing.anchorDay)).toBe("2026-12-15");
  expect(listing.price).toBeGreaterThan(listing.anchorPrice);
  expect(listing.price).toBeGreaterThan(bid.price);
  expect(bid.price).toBeGreaterThan(bid.anchorPrice);
  expect(listing.testedMae).toBeLessThan(listing.baselineMae);
  expect(listing.holdoutCases).toBeGreaterThanOrEqual(3);
  expect(listing.low).toBeLessThan(listing.price);
  expect(listing.high).toBeGreaterThan(listing.price);
  expect(listing.covered).toBeLessThanOrEqual(listing.holdoutCases);
});

it("uses actual volume weights and the opposite price series as optional inputs, not substitutes", () => {
  const main = new Map<number,number>();
  const opposite = new Map<number,number>();
  const volume = new Map<number,number>();
  for (let i=-27;i<=0;i++) {
    main.set(i,i===-2?25:10);
    opposite.set(i,9*Math.exp(i*.005));
    volume.set(i,i===-2?0:40);
  }
  const f = fitAtOrigin(main,opposite,volume,0,8)!;
  expect(f.predictions.volume).not.toEqual(f.predictions.trend);
  expect(f.predictions.orderBook).not.toEqual(f.predictions.volume);
  const partial = fitAtOrigin(main,new Map(),new Map(),0,8)!;
  expect(partial.predictions.orderBook).toBeNull();
  expect(partial.predictions.volume).toBeNull();
  expect(partial.predictions.trend).toEqual(f.predictions.trend);
  const noBid=forecastWeek({...history,bid:[]},now,"bid");
  expect(noBid.forecast).toBeNull();
  expect(forecastWeek({...history,bid:[],volume:[]},now,"listing").forecast?.model).toBe("trend");
});

it("uses a historically calibrated band and the flat model on stable prices", () => {
  const stable={...history,listing:points(()=>2.50),bid:points(()=>2.25)};
  const forecast=forecastWeek(stable,now,"listing").forecast!;
  expect(forecast.model).toBe("flat");
  expect(forecast.price).toBe(2.50);
  expect(forecast.testedMae).toBe(0);
  expect(forecast.covered).toBe(forecast.holdoutCases);
  expect(forecast.low).toBeGreaterThan(2.45);
  expect(forecast.high).toBeLessThan(2.55);
});

it("refuses stale, sparse or too-short history rather than making a numeric prediction", () => {
  const stale=forecastWeek({...history,listing:history.listing.slice(0,-3)},now,"listing");
  expect(stale.reason).toContain("近 3");
  const sparse=forecastWeek({...history,listing:points(i=>i%2?2.5:null)},now,"listing");
  expect(sparse.reason).toContain("21 天");
  const short=forecastWeek({...history,bid:history.bid.slice(-36)},now,"bid");
  expect(short.reason).toContain("至少需要 8 组");
});

it("does not use final holdout outcomes to veto the selected model", () => {
  const before = forecastWeek(history,now,"listing").forecast!;
  const plateau = points(i => 2*Math.exp(Math.min(i, 131)*.007));
  const after = forecastWeek({...history,listing:plateau},now,"listing").forecast!;
  expect(before.model).toBe("trend");
  expect(after.model).toBe(before.model);
  expect(after.fallback).toBe(false);
  expect(after.testedMae).toBeGreaterThan(after.baselineMae);
  expect(after.selectionCases).toBeLessThan(after.calibrationCases);
});

it("targets the remaining lock period and rejects elapsed unlock dates", () => {
  expect(forecastWeek(history, now, "listing", today+2).forecast?.targetDay).toBe(today+2);
  expect(forecastWeek(history, now, "listing", today).forecast?.targetDay).toBe(today);
  expect(forecastWeek(history, now, "listing", today-1).forecast).toBeNull();
});
it("rejects incompatible or absent Steam currency markers", () => {
  const unit = (currency_prefix:string, currency_suffix="") => ({currency_prefix,currency_suffix});
  expect(matchesHistoryCurrency(unit("¥ "), "CNY")).toBe(true);
  expect(matchesHistoryCurrency(unit("$"), "CNY")).toBe(false);
  expect(matchesHistoryCurrency(unit("","USD"), "USD")).toBe(true);
  expect(matchesHistoryCurrency(unit("CDN$"), "USD")).toBe(false);
  expect(matchesHistoryCurrency(unit(""), "CNY")).toBe(false);
});
