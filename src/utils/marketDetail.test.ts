import { expect, it } from "vitest";
import { browseMarket, compare, weekScenarios, type MarketRow, type Pair } from "./market";
import { nearestSample, rememberScan, samplesInRange } from "./marketTrend";

const now=Date.parse("2026-12-15T10:00:00Z");
const stamp=new Date(now).toISOString();
function row(name:string,cost:number,volume:number|null,time=stamp):MarketRow {
  const pair:Pair={offer:{price:cost,quantity:3,fetched:time},steam:{appid:730,market_hash_name:name,currency:23,
    lowest_price:115,lowest_price_raw:null,median_price:110,median_price_raw:null,volume,from_cache:false,fetched_at:time}};
  return {name,label:name,pair,...compare(pair,now)};
}
const options={query:"",onlyTarget:false,target:.78,onlyFresh:false,maxBuy:null,minVolume:null,sort:"discount" as const,now};
it("combines budget, volume and fresh-only filters without treating missing volume as zero",()=>{
  const rows=[row("A",75,20),row("B",82,600),row("C",60,null),row("D",61,900,new Date(now-600000).toISOString())];
  expect(browseMarket(rows,{...options,maxBuy:80,minVolume:10,onlyFresh:true}).map(i=>i.name)).toEqual(["A"]);
  expect(browseMarket(rows,{...options,sort:"volume"}).map(i=>i.name).slice(0,2)).toEqual(["B","A"]);
  expect(browseMarket(rows,{...options,onlyTarget:true}).map(i=>i.name)).toEqual(["C","A"]);
});
it("projects each scenario from the same buy cost through the Steam fee calculation",()=>{
  const values=weekScenarios(78,115,10);
  expect(values.map(x=>x.sale)).toEqual([103.5,115,126.5]);
  expect(values[1]).toMatchObject({net:100,ratio:.78});
  expect(values[0].ratio).toBeGreaterThan(.78);
  expect(values[2].ratio).toBeLessThan(.78);
  expect(weekScenarios(78,115,-1)).toEqual([]);
  expect(weekScenarios(78,115,100)[0].ratio).toBeNull();
});
it("uses new real observations only, keeps currencies separate and filters timeline ranges",()=>{
  const one=rememberScan({},"CNY:A",row("A",78,20).pair,now);
  expect(one["CNY:A"][0]).toMatchObject({at:now,skinport:78,steam:115,net:100,ratio:.78});
  expect(rememberScan(one,"CNY:A",row("A",78,20).pair,now)).toBe(one);
  const later=now+2*86400000;
  const two=rememberScan(one,"CNY:A",row("A",80,20,new Date(later).toISOString()).pair,later);
  expect(samplesInRange(two["CNY:A"],later,1)).toHaveLength(1);
  expect(nearestSample(two["CNY:A"],now+150)).toBe(0);
  expect(rememberScan(two,"USD:A",row("A",81,20).pair,later)).toBe(two);
});
