import {expect,it} from "vitest";
import {saleEstimates} from "./csqaq";
import {platformProductLink,rankDiscount,rankingFilters,rankMarketRows,sortHangdao,type RankedItem,type RankingBatch} from "./hangdao";

const now=Date.parse("2026-12-15T11:29:00Z");
const sync=new Date(now).toISOString();
const row:RankedItem={id:1,name:"Example",label:"例子",buff_id:20,yy_id:30,
 buy_quotes:{id:1,buff_price:78,buff_quantity:3,yy_price:80,yy_quantity:4,fetched_at:sync},
 steam_listing:115,steam_bid:{price:92,quantity:8,fetched_at:sync,source_at:sync},volume:70,source_at:sync};
const batch:RankingBatch={rows:[row],fetched_at:sync};

it("ranks one source against both Steam sell methods on the same row",()=>{
 const [entry]=rankMarketRows(batch,rankingFilters("国内最低","bid",null,null,null,1),now);
 const result=saleEstimates(entry.pair,"CNY",now);
 expect(entry.pair.offer?.platform).toBe("BUFF");
 expect(result.list).toEqual({price:115,net:100,ratio:.78});
 expect(result.bid).toEqual({price:92,net:80,ratio:.975});
 expect(platformProductLink("BUFF",row)).toContain("goods/20");
});
it("respects selected platform, budget floor and actual liquidity",()=>{
 expect(rankMarketRows(batch,rankingFilters("悠悠有品","discount",null,null,10,1),now)[0].pair.offer?.price).toBe(80);
 expect(rankMarketRows(batch,rankingFilters("国内最低","bid",79,81,10,1),now)[0].pair.offer?.platform).toBe("悠悠有品");
 expect(rankMarketRows(batch,rankingFilters("BUFF","bid",null,75,10,1),now)).toHaveLength(0);
 expect(rankMarketRows(batch,rankingFilters("BUFF","bid",null,null,71,1),now)).toHaveLength(0);
});
it("leaves an unavailable or stale path empty and sorts bid separately from listing",()=>{
 const a={...row,name:"A",steam_bid:null};
 const b={...row,name:"B",steam_listing:112};
 const rows=rankMarketRows({...batch,rows:[a,b]},rankingFilters("国内最低","bid",null,null,null,1),now);
 expect(sortHangdao(rows,"CNY","discount",now).map(r=>r.name)).toEqual(["A","B"]);
 expect(sortHangdao(rows,"CNY","bid",now).map(r=>r.name)).toEqual(["B","A"]);
 expect(rankDiscount(rows[0],"CNY","bid",now)).toBe(Infinity);
 expect(rankDiscount(rows[1],"CNY","bid",now+600000)).toBe(Infinity);
});

it("preserves unverified supplier rows as a preview until individual prices are verified",()=>{
 const pending={...row,source_at:null,steam_bid:{...row.steam_bid!,source_at:null}};
 const filters=rankingFilters("国内最低","bid",null,null,null,1);
 const [preview]=rankMarketRows({...batch,rows:[pending]},filters,now);
 expect(preview.pair.offer?.price).toBe(78);
 expect(preview.ratio).toBe(Infinity);
 expect(rankDiscount(preview,"CNY","bid",now)).toBe(Infinity);
 const [verified]=rankMarketRows({...batch,rows:[pending]},filters,now,{
   Example:{name:"Example",source_at:sync,quotes:{...row.buy_quotes,source_at:sync},
     steam_listing:115,steam_volume:70,bid:row.steam_bid},
 });
 expect(verified.ratio).toBe(.78);
 expect(rankDiscount(verified,"CNY","bid",now)).toBe(.975);
});

it("shows daily volume snapshots independently from unchecked price quotes",()=>{
 const pending={...row,name:"Pending",source_at:null,volume:120,
   steam_bid:{...row.steam_bid!,source_at:null}};
 const filters=rankingFilters("国内最低","bid",null,null,10,1);
 const entries=rankMarketRows({...batch,rows:[row,pending]},filters,now,{
   Pending:{name:"Pending",source_at:null,quotes:{...row.buy_quotes,source_at:null},
     steam_listing:115,steam_volume:null,bid:pending.steam_bid},
 });
 expect(sortHangdao(entries,"CNY","volume",now,true).map(r=>r.name)).toEqual(["Pending","Example"]);
 expect(sortHangdao(entries,"CNY","discount",now,true).map(r=>r.name)).toEqual(["Example","Pending"]);
 expect(rankDiscount(entries[1],"CNY","bid",now)).toBe(Infinity);
});
