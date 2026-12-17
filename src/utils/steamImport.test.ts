import { expect,it } from "vitest";
import { groupInventory, inferBoughtIsoFromUnlock, isSteamPluginExport, parseSteamPurchases, steamId, steamPurchaseEntry } from "./steamImport";
import { isSteamWalletCost, normalizeLedger, realizedTotals, timedStatus } from "./ledger";

it("parses supported numeric profiles and deduplicates inventory assets",()=>{
 const id="76561198000000000";
 expect(steamId("https://steamcommunity.com/profiles/"+id+"/inventory/")).toBe(id);
 expect(()=>steamId("https://steamcommunity.com.bad.test/profiles/"+id)).toThrow();
 expect(()=>steamId("https://steamcommunity.com/id/custom")).toThrow();
 const a={id:"a",name:"Revolution Case",quantity:2,marketable:true};
 expect(groupInventory([a,{...a,id:"b",quantity:3},a])).toEqual([{name:"Revolution Case",quantity:5,marketable:true}]);
});
it("keeps actual wallet cost separate and never invents a sell price or thaw status",()=>{
 const raw="日期\t饰品\t价格\t件数\n2025-12-14\tRevolution Case\t¥1.50\t3\n2025-12-15\tRevolution Case\tHK$3\t1";
 const p=parseSteamPurchases({mode:"table",text:raw,currency:"CNY",year:""});
 expect(p.rows).toHaveLength(1);
 expect(p.skipped).toBe(1);
 const saved=steamPurchaseEntry(p.rows[0]);
 expect(saved).toMatchObject({buy_price:1.5,quantity:3,expected_sell_price:0,current_market_price:null,unlock_unverified:true});
 expect(isSteamWalletCost(saved)).toBe(true);
 expect(normalizeLedger([saved],"CNY")).toHaveLength(1);
 expect(timedStatus(saved,Date.now()).status).toBe("locked");
 expect(realizedTotals([{...saved,status:"sold",sold_at:"2026-01-02T00:00:00Z",sold_net_received:20}]).totalRealizedNet).toBe(0);
 expect(parseSteamPurchases({mode:"table",text:raw,currency:"CNY",year:""}).rows[0].id).toBe(saved.id);
});
it("only accepts positively identified CS2 purchase lines and requires a missing year",()=>{
 const text="+\n¥1.25\n12月12日\nRevolution Case\nCounter-Strike 2\n-\n¥6.50\n12月12日\nOther Case\nCounter-Strike 2\n+\n¥2.00\n12月12日\nNon CS item\nDota 2";
 expect(parseSteamPurchases({mode:"steam",text,currency:"CNY",year:""}).rows).toHaveLength(0);
 const withYear=parseSteamPurchases({mode:"steam",text,currency:"CNY",year:"2025"});
 expect(withYear.rows).toHaveLength(1);
 expect(withYear.rows[0]).toMatchObject({name:"Revolution Case",price:1.25,day:"2025-12-12"});
});
it("recognizes only the add-on header and preserves deduplication and currency validation",()=>{
 const text="\uFEFF日期\t饰品\t价格\t数量\t来源记录\r\n2025-12-14\tRevolution Case\t¥1.50\t1\tmarket_history_row_1";
 expect(isSteamPluginExport(text)).toBe(true);
 expect(isSteamPluginExport("+\tCS2\t¥1.50\t1")).toBe(false);
 expect(isSteamPluginExport("日期\t饰品\t价格")).toBe(false);
 const parse=(currency:"CNY"|"USD")=>parseSteamPurchases({mode:isSteamPluginExport(text)?"table":"steam",text,currency,year:""});
 expect(parse("CNY").rows[0]).toMatchObject({id:"steam-market-row:market_history_row_1",price:1.5});
 expect(parse("USD").rows).toHaveLength(0);
});
it("rejects impossible dates and ambiguous quantities",()=>{
 const text="2025-02-30\tRevolution Case\t1\n2025-12-01\tRevolution Case\t1.50\t2.5";
 expect(parseSteamPurchases({mode:"table",text,currency:"CNY",year:""}).rows).toHaveLength(0);
});
it("infers buy time from Steam trade-protection unlock timestamp or text hint",()=>{
 expect(inferBoughtIsoFromUnlock("2026-12-24T08:00:00Z",null,7)).toBe("2026-12-17T08:00:00.000Z");
 expect(inferBoughtIsoFromUnlock(null,"Trade Protected until Dec 24, 2026 (8:00:00) GMT",7)).toBe("2026-12-17T08:00:00.000Z");
 expect(inferBoughtIsoFromUnlock(null,"Tradable/Marketable After 24 Dec, 2026 (8:00:00) GMT",7)).toBe("2026-12-17T08:00:00.000Z");
 expect(inferBoughtIsoFromUnlock(null,"Trade Protected until [date]1798099200[/date]",7)).toBe("2026-12-17T08:00:00.000Z");
 expect(inferBoughtIsoFromUnlock(null,null,7)).toBeNull();
});
