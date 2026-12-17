import { expect, it } from "vitest";
import { buyFreshness, listingFreshness, providerFreshness, recentSteamMedian } from "./quoteFreshness";
import type { MarketPriceResult } from "../types";

const now=Date.parse("2026-12-16T02:00:00Z");
const ago=(minutes:number)=>new Date(now-minutes*60_000).toISOString();
const steam: MarketPriceResult={appid:730, market_hash_name:"Example",currency:23,
  lowest_price:115,median_price:92,lowest_price_raw:null,median_price_raw:null,
  volume:30,from_cache:false,fetched_at:ago(0)};

it("requires both synchronization and source times for CSQAQ and rejects future timestamps",()=>{
  expect(providerFreshness(ago(0),null,now)).toBe("unknown-time");
  expect(providerFreshness(ago(0),"invalid",now)).toBe("unknown-time");
  expect(providerFreshness(ago(0),ago(15),now)).toBe("expired");
  expect(providerFreshness(ago(10),ago(9),now)).toBe("expired");
  expect(providerFreshness(ago(0),ago(-1),now)).toBe("expired");
  expect(providerFreshness(ago(1),ago(14),now)).toBe("fresh");
  const offer={platform:"BUFF" as const,price:7,quantity:2,fetched:ago(0),provider:"CSQAQ" as const};
  expect(buyFreshness({...offer,sourceAt:ago(4)},now)).toBe("fresh");
  expect(buyFreshness({...offer,quantity:0},now)).toBe("missing");
  expect(listingFreshness({steam,steamProvider:"CSQAQ",steamSourceAt:null},now)).toBe("unknown-time");
  expect(listingFreshness({steam},now)).toBe("fresh");
});

it("uses actual Steam median only, with exact fees and no cross-item/currency or missing median fallback",()=>{
  expect(recentSteamMedian(steam,"Example","CNY",now,64)).toMatchObject({price:92,net:80,ratio:.8});
  expect(recentSteamMedian(steam,"Example","CNY",now,null)?.ratio).toBeNull();
  expect(recentSteamMedian(steam,"Other","CNY",now,64)).toBeNull();
  expect(recentSteamMedian(steam,"Example","USD",now,64)).toBeNull();
  expect(recentSteamMedian({...steam,median_price:null},"Example","CNY",now,64)).toBeNull();
  expect(recentSteamMedian({...steam,fetched_at:ago(11)},"Example","CNY",now,64)).toBeNull();
});
