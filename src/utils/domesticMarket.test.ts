import {expect,it} from "vitest";
import { asTradeTrial, asWatch, compare } from "./market";
import { importDomestic, makeDomesticOffer, mergeDomestic, selectBuyQuote } from "./domesticMarket";
import { rankWatch } from "./watch";
import { rememberScan, trendKey } from "./marketTrend";

const now=Date.parse("2026-12-15T10:40:00Z");
const name="Revolution Case";
const steam={appid:730,market_hash_name:name,currency:23,lowest_price:115,lowest_price_raw:null,
 median_price:110,median_price_raw:null,volume:345,from_cache:false,fetched_at:new Date(now).toISOString()};
it("selects the lowest fresh domestic source and never silently falls back to Skinport",()=>{
 const buff=makeDomesticOffer("BUFF","80",now);
 const yy=makeDomesticOffer("悠悠有品","75",now);
 const skinport={price:50,quantity:10,fetched:new Date(now).toISOString()};
 expect(selectBuyQuote("国内最低",{BUFF:buff,"悠悠有品":yy},skinport,now)).toBe(yy);
 expect(selectBuyQuote("BUFF",{BUFF:buff,"悠悠有品":yy},skinport,now)).toBe(buff);
 expect(selectBuyQuote("国内最低",undefined,skinport,now)).toBeUndefined();
 const expired={...yy,fetched:new Date(now-600000).toISOString()};
 expect(selectBuyQuote("国内最低",{BUFF:buff,"悠悠有品":expired},skinport,now)).toBe(buff);
});
it("carries the domestic platform and no invented inventory into trial and net discount",()=>{
 const offer=makeDomesticOffer("悠悠有品","75",now);
 const pair={steam,offer};
 expect(offer.quantity).toBeNull();
 expect(compare(pair,now)).toEqual({net:100,ratio:.75});
 expect(asTradeTrial(name,"变革",pair,"CNY",now)).toMatchObject({platform:"悠悠有品",manualBuy:true,buyPrice:75});
 expect(()=>asTradeTrial(name,"变革",pair,"USD",now)).toThrow();
});
it("imports priced Steam links or known names without overwriting the other platform",()=>{
 const buff=importDomestic("BUFF","英文名\t价格\n变革\t80\nhttps://steamcommunity.com/market/listings/730/AK-47%20%7C%20Slate%20(Field-Tested)\t22.5",now);
 const updated=mergeDomestic(mergeDomestic({},buff),importDomestic("悠悠有品","Revolution Case\t75",now));
 expect(updated[name]?.BUFF?.price).toBe(80);
 expect(updated[name]?.["悠悠有品"]?.price).toBe(75);
 expect(Object.keys(updated)).toContain("AK-47 | Slate (Field-Tested)");
 expect(()=>importDomestic("BUFF","变革\t80\nRevolution Case\t85",now)).toThrow("重复");
 expect(()=>importDomestic("BUFF","__proto__\t1",now)).toThrow();
 expect(()=>importDomestic("BUFF","变革\t-1",now)).toThrow();
});
it("isolates each buy-source curve and marks imported watch quotes stale",()=>{
 const buff=makeDomesticOffer("BUFF","80",now);
 const yy=makeDomesticOffer("悠悠有品","75",now);
 const trends=rememberScan(rememberScan({},trendKey("CNY",name,"BUFF"),{steam,offer:buff},now),
     trendKey("CNY",name,"悠悠有品"),{steam,offer:yy},now);
 expect(trends[trendKey("CNY",name,"BUFF")][0].ratio).toBe(.8);
 expect(trends[trendKey("CNY",name,"悠悠有品")][0].ratio).toBe(.75);
 const watch=asWatch(name,{steam,offer:buff},"CNY",now);
 expect(watch.cost_source).toBe("BUFF 手录快照");
 expect(rankWatch([{...watch,history:[{...watch.history[0],time:new Date(now+600000).toISOString()}]}],now+600000)[0].ratio).toBe(Infinity);
});
