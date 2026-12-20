import type { CurrencyCode } from "../types";
import type { Offer, Pair } from "./market";
import type { DomesticPrices } from "./domesticMarket";
import { buyFreshness, listingFreshness, providerFreshness } from "./quoteFreshness";
import { calcFromBuyerPrice } from "./steamFee";

export interface CsqaqQuote {
  id: number; buff_price: number|null; buff_quantity: number|null;
  yy_price: number|null; yy_quantity: number|null; fetched_at: string; source_at?: string|null;
}
export interface WatchBook {
  name: string; source_at: string|null; quotes: CsqaqQuote; bid: SteamBid|null;
  steam_listing: number|null; steam_volume: number|null;
}
export function directBid(book:import("../types").SteamOrderBook|null|undefined,currency:CurrencyCode,now:number):SteamBid|null {
  if (!book || book.currency !== (currency==="CNY"?23:1) || !(book.buy_total>0)
    || !Number.isSafeInteger(book.bid_cents) || book.bid_cents<=0
    || (book.quantity!==null && !(book.quantity>0))) return null;
  return currentBid({directCurrency:currency,price:book.bid_cents/100,quantity:book.quantity,
    fetched_at:book.fetched_at,source_at:book.fetched_at},currency,now);
}

export interface SteamBid { directCurrency?:CurrencyCode; price:number; quantity:number|null; fetched_at:string; source_at:string|null }

export function blendCsqaq(auto:CsqaqQuote|undefined, manual:DomesticPrices|undefined, now:number):DomesticPrices {
  const offer=(platform:"BUFF"|"悠悠有品",price:number|null,quantity:number|null):Offer|undefined=>
    auto&&price!==null&&Number.isFinite(price)&&price>0&&(quantity===null||quantity>0)
      ? {price,quantity,fetched:auto.fetched_at,sourceAt:auto.source_at??null,platform,provider:"CSQAQ"} : undefined;
  const buff=auto?offer("BUFF",auto.buff_price,auto.buff_quantity):undefined;
  const yy=auto?offer("悠悠有品",auto.yy_price,auto.yy_quantity):undefined;
  const prefer=(live:Offer|undefined, old:Offer|undefined)=>buyFreshness(live,now)==="fresh"
    ? live : buyFreshness(old,now)==="fresh" ? old : live??old;
  return { BUFF:prefer(buff,manual?.BUFF), "悠悠有品":prefer(yy,manual?.["悠悠有品"]) };
}

export function currentBid(bid:SteamBid|undefined|null,currency:CurrencyCode,now:number) {
  if((bid?.directCurrency??"CNY")!==currency || !bid || !Number.isFinite(bid.price) || bid.price<=0 ||
     (bid.quantity!==null && (!Number.isSafeInteger(bid.quantity) || bid.quantity<=0)) ||
     providerFreshness(bid.fetched_at,bid.source_at,now)!=="fresh")return null;
  return bid;
}

export function saleEstimates(pair:Pair,currency:CurrencyCode,now:number) {
  const buy=pair.offer&&!pair.skinportError&&buyFreshness(pair.offer,now)==="fresh"?pair.offer.price:0;
  const list=pair.steam&&!pair.error&&listingFreshness(pair,now)==="fresh"?pair.steam.lowest_price:null;
  const bid=currentBid(pair.bid,currency,now);
  const proceeds=(price:number|null)=>{
    if(price===null||!Number.isFinite(price)||price<=0)return null;
    const net=calcFromBuyerPrice(price,.1).sellerReceives;
    return {price,net,ratio:net>0&&buy>0?buy/net:null};
  };
  return { list:proceeds(list), bid:proceeds(bid?.price??null) };
}
