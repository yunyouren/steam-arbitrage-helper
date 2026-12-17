import type { CurrencyCode } from "../types";
import { blendCsqaq, saleEstimates, type CsqaqQuote, type SteamBid, type WatchBook } from "./csqaq";
import { selectBuyQuote, type PlatformChoice } from "./domesticMarket";
import { compare, type MarketRow } from "./market";

export interface RankingFilters {
  page:number; platforms:"BUFF-YYYP"|"BUFF"|"YYYP"; sell_basis:"listing"|"bid";
  min_buy:number; max_buy:number; min_volume:number;
}
export interface RankedItem {
  id:number; name:string; label:string; buff_id:number|null; yy_id:number|null; image_url?:string|null;
  buy_quotes:CsqaqQuote; steam_listing:number|null; steam_bid:SteamBid|null;
  volume:number|null; source_at:string|null;
}
export interface RankingBatch {rows:RankedItem[]; fetched_at:string}
export type HangdaoSort = "discount" | "bid" | "volume" | "buy";

export function rankingFilters(choice:PlatformChoice, sort:HangdaoSort, min:number|null, max:number|null, volume:number|null, page:number):RankingFilters {
  return {page,platforms:choice==="BUFF"?"BUFF":choice==="悠悠有品"?"YYYP":"BUFF-YYYP",
    sell_basis:sort==="discount"?"listing":"bid",min_buy:min??1,max_buy:max??5000,min_volume:volume??10};
}

export function rankMarketRows(batch:RankingBatch,filters:RankingFilters,now:number,books:Record<string,WatchBook>={}):MarketRow[]{
  const choice=filters.platforms==="BUFF"?"BUFF":filters.platforms==="YYYP"?"悠悠有品":"国内最低";
  return batch.rows.flatMap(item=>{
    const book=books[item.name];
    const prices=blendCsqaq(book?.quotes??{...item.buy_quotes,source_at:item.source_at},undefined,now);
    for(const platform of ["BUFF","悠悠有品"] as const){
      const value=prices[platform];
      if(value&&(value.price<filters.min_buy||value.price>filters.max_buy))delete prices[platform];
    }
    const offer=selectBuyQuote(choice,prices,undefined,now);
    const volume=book?.steam_volume ?? item.volume;
    if(!offer || (volume!==null && volume<filters.min_volume) || (volume===null&&filters.min_volume>0))return [];
    const pair: MarketRow["pair"]={offer,bid:book?book.bid:item.steam_bid,steamProvider:"CSQAQ",
      steamSourceAt:book?book.source_at:item.source_at,
      steam:{appid:730,market_hash_name:item.name,currency:23,lowest_price:book?book.steam_listing:item.steam_listing,
        lowest_price_raw:null,median_price:null,median_price_raw:null,volume,
        fetched_at:book?book.quotes.fetched_at:batch.fetched_at,from_cache:false}};
    return [{name:item.name,label:item.label,imageUrl:item.image_url,pair,...compare(pair,now)}];
  });
}

export function rankDiscount(row:MarketRow,currency:CurrencyCode,basis:"listing"|"bid",now:number) {
  const rates=saleEstimates(row.pair,currency,now);
  return (basis==="bid"?rates.bid?.ratio:rates.list?.ratio)??Infinity;
}

export function sortHangdao(rows:MarketRow[],currency:CurrencyCode,sort:HangdaoSort,now:number, allowVolumeSnapshot=false) {
  const score = (row:MarketRow) => {
    if(sort==="bid"||sort==="discount") return rankDiscount(row,currency,sort==="bid"?"bid":"listing",now);
    if(sort==="volume"&&allowVolumeSnapshot)return -(row.pair.steam?.volume??-Infinity);
    if(!Number.isFinite(rankDiscount(row,currency,"listing",now))&&
       !Number.isFinite(rankDiscount(row,currency,"bid",now)))return Infinity;
    return sort==="buy" ? row.pair.offer?.price??Infinity : -(row.pair.steam?.volume??-Infinity);
  };
  // Stable sort leaves unverified candidates in the supplier's displayed order.
  return rows.map(row=>({row,score:score(row)})).sort((a,b)=>a.score-b.score||0).map(entry=>entry.row);
}

export function platformProductLink(platform:string|undefined, row:RankedItem|undefined) {
  if(platform==="BUFF"&&row?.buff_id)return "https://buff.163.com/goods/"+row.buff_id+"#tab=selling";
  if(platform==="悠悠有品"&&row?.yy_id)return "https://www.youpin898.com/market/goods-list?templateId="+row.yy_id;
  return null;
}
