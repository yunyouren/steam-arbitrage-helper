import {expect,it} from "vitest";
import {blendCsqaq,currentBid,saleEstimates} from "./csqaq";
import {asTradeTrial,asWatch,compare,type Pair} from "./market";
import {makeDomesticOffer} from "./domesticMarket";
import {rankWatch} from "./watch";

const now=Date.parse("2026-12-15T11:12:00Z");
const fresh=new Date(now).toISOString(),old=new Date(now-15*60000).toISOString();
const automatic={id:12,buff_price:76,buff_quantity:3,yy_price:72,yy_quantity:4,fetched_at:fresh,source_at:fresh};
const steam={appid:730,market_hash_name:"Example Case",currency:23,lowest_price:115,median_price:110,
 lowest_price_raw:null,median_price_raw:null,volume:80,from_cache:false,fetched_at:fresh};
const bid={price:92,quantity:2,source_at:fresh,fetched_at:fresh};
it("prefers available CSQAQ quotes, falls back per platform, and refuses zero stock",()=>{
 const manual=makeDomesticOffer("BUFF","80",now);
 expect(blendCsqaq(automatic,{BUFF:manual},now).BUFF?.price).toBe(76);
 expect(blendCsqaq({...automatic,buff_quantity:0},{BUFF:manual},now).BUFF).toBe(manual);
 expect(blendCsqaq({...automatic,fetched_at:old},{BUFF:manual},now).BUFF).toBe(manual);
 expect(blendCsqaq(automatic,undefined,now)["悠悠有品"]?.provider).toBe("CSQAQ");
});
it("calculates listing and bid independently without using median as a bid",()=>{
 const pair:Pair={offer:blendCsqaq(automatic,undefined,now).BUFF, steam, bid};
 const t=saleEstimates(pair,"CNY",now);
 expect(t.list).toEqual({price:115,net:100,ratio:.76});
 expect(t.bid?.price).toBe(92);
 expect(t.bid?.net).toBeLessThan(100);
 expect(t.bid?.ratio).toBeGreaterThan(.76);
 expect(saleEstimates({...pair,bid:null},"CNY",now).bid).toBeNull();
 expect(saleEstimates(pair,"USD",now).bid).toBeNull();
 expect(currentBid({...bid,source_at:old},"CNY",now)).toBeNull();
 expect(currentBid({...bid,quantity:0},"CNY",now)).toBeNull();
});
it("passes an authorized bid into trial only while fresh and labels old watch data",()=>{
 const pair:Pair={offer:blendCsqaq(automatic,undefined,now).BUFF,steam,bid};
 expect(compare(pair,now).ratio).toBe(.76);
 const trial=asTradeTrial("Example Case","Example",pair,"CNY",now);
 expect(trial).toMatchObject({quoteProvider:"CSQAQ",platform:"BUFF",bid:{price:92}});
 expect(asTradeTrial("Example Case","Example",{...pair,bid:{...bid,source_at:old}},"CNY",now).bid).toBeUndefined();
 const watch=asWatch("Example Case",pair,"CNY",now);
 expect(watch.cost_source).toBe("BUFF CSQAQ 快照");
 expect(rankWatch([{...watch,history:[{...watch.history[0],time:new Date(now+600000).toISOString()}]}],now+600000)[0].ratio).toBe(Infinity);
});

it("never treats a fresh sync as proof of a fresh market price",()=>{
 const noTime=blendCsqaq({...automatic,source_at:null},undefined,now).BUFF;
 expect(noTime?.price).toBe(76);
 expect(compare({offer:noTime,steam},now).ratio).toBe(Infinity);
 expect(currentBid({...bid,source_at:null},"CNY",now)).toBeNull();
 expect(saleEstimates({offer:blendCsqaq(automatic,undefined,now).BUFF,steam,
   steamProvider:"CSQAQ",steamSourceAt:null},"CNY",now).list).toBeNull();
 expect(blendCsqaq({...automatic,source_at:old},{BUFF:makeDomesticOffer("BUFF","80",now)},now).BUFF?.price).toBe(80);
});
