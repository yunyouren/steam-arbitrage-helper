import type { CurrencyCode, MarketPriceResult } from "../types";
import { calcFromBuyerPrice } from "./steamFee";
import type { Offer, Pair } from "./market";

export type QuoteFreshness = "fresh"|"missing"|"unknown-time"|"expired";
const SYNC_TTL=10*60_000;
const SOURCE_TTL=15*60_000;

function recent(value:string,now:number,ttl:number) {
  const stamp=Date.parse(value);
  return Number.isFinite(stamp)&&stamp<=now&&now-stamp<ttl;
}
export function providerFreshness(fetched:string,source:string|null|undefined,now:number):QuoteFreshness {
  if(!source||!Number.isFinite(Date.parse(source)))return "unknown-time";
  return recent(fetched,now,SYNC_TTL)&&recent(source,now,SOURCE_TTL) ? "fresh" : "expired";
}

export function buyFreshness(offer:Offer|undefined,now:number):QuoteFreshness {
  if(!offer||!Number.isFinite(offer.price)||offer.price<=0||offer.quantity===0)return "missing";
  if(offer.provider==="CSQAQ") return providerFreshness(offer.fetched,offer.sourceAt,now);
  return recent(offer.fetched,now,SYNC_TTL)?"fresh":"expired";
}

export function listingFreshness(pair:Pair,now:number):QuoteFreshness {
  const steam=pair.steam;
  if(!steam||!steam.lowest_price||!Number.isFinite(steam.lowest_price)||steam.lowest_price<=0)return "missing";
  if(pair.error)return "expired";
  if(pair.steamProvider==="CSQAQ") return providerFreshness(steam.fetched_at,pair.steamSourceAt,now);
  return recent(steam.fetched_at,now,SYNC_TTL)?"fresh":"expired";
}

export const freshnessLabels:Record<QuoteFreshness,string> = {
  fresh:"已核验", missing:"暂无报价", "unknown-time":"源时间未知 · 待核验", expired:"已过期 · 参考",
};

export function recentSteamMedian(quote:MarketPriceResult|undefined,name:string,currency:CurrencyCode,now:number,cost:number|null) {
  const price=quote?.median_price;
  if(!quote||quote.appid!==730||quote.market_hash_name!==name||quote.currency!==(currency==="CNY"?23:1)
     || !price || !Number.isFinite(price) || price<=0 || !recent(quote.fetched_at,now,SYNC_TTL))return null;
  const net=calcFromBuyerPrice(price,.1).sellerReceives;
  return {price,net,ratio:cost!==null&&Number.isFinite(cost)&&cost>0&&net>0?cost/net:null,fetched:quote.fetched_at};
}
