import { cases, type BuyPlatform, type Offer } from "./market";
import { parseSteamMarketUrl } from "./steamFee";
import { buyFreshness } from "./quoteFreshness";
import { tradeMoney } from "./tradeFlow";

export type DomesticPlatform = "BUFF" | "悠悠有品";
export type PlatformChoice = "国内最低" | BuyPlatform;
export const domesticPlatforms = ["BUFF", "悠悠有品"] as const;
export type DomesticPrices = Partial<Record<DomesticPlatform, Offer>>;
export type DomesticMarket = Record<string, DomesticPrices>;

const KEY="steam-helper-domestic-prices-v1";
export const platformHome: Record<DomesticPlatform,string> = {
  BUFF: "https://buff.163.com/market/csgo",
  "悠悠有品": "https://www.youpin898.com/market/",
};

export function mountName(value: string) {
  const clean=value.normalize("NFKC").trim();
  if (!clean || clean.length>160 || Object.prototype.hasOwnProperty.call(Object.prototype,clean) || /[\x00-\x1f\x7f,]/.test(clean)) throw new Error("请填写 Steam 英文全名或市场链接");
  const url=parseSteamMarketUrl(clean);
  if(url) {
    if(url.appid!==730) throw new Error("目前仅支持 CS2（AppID 730）");
    const name=url.marketHashName.trim();
    if(!name || name.length>160 || Object.prototype.hasOwnProperty.call(Object.prototype,name) || /[\x00-\x1f\x7f,]/.test(name)) throw new Error("Steam 饰品名称无效");
    return name;
  }
  const known=cases.find(([name,label])=>clean.toLowerCase()===name.toLowerCase() || clean===label);
  if(known) return known[0];
  if(clean.includes("://")||!/[a-zA-Z]/.test(clean)) throw new Error("未知饰品，请填 Steam 英文全名");
  return clean;
}

export function makeDomesticOffer(platform:DomesticPlatform, text:string, at:number):Offer {
  const price=tradeMoney(text);
  if(!price || !Number.isFinite(at)) throw new Error("请输入有效的人民币价格，最多两位小数");
  return {platform,price,quantity:null,fetched:new Date(at).toISOString(),manual:true};
}

export function selectBuyQuote(choice:PlatformChoice, domestic:DomesticPrices|undefined, skinport:Offer|undefined, now:number) {
  if(choice==="Skinport") return skinport;
  if(choice!=="国内最低") return domestic?.[choice];
  const quotes=domesticPlatforms.map(p=>domestic?.[p]).filter((q):q is Offer=>!!q);
  return quotes.filter(q=>buyFreshness(q,now)==="fresh").sort((a,b)=>a.price-b.price)[0]
    ?? quotes.sort((a,b)=>Date.parse(b.fetched)-Date.parse(a.fetched))[0];
}

export function readDomestic():DomesticMarket {
  try{
    const value=JSON.parse(localStorage.getItem(KEY)??"{}") as DomesticMarket;
    return Object.fromEntries(Object.entries(value).slice(0,120).flatMap(([name,entry])=>{
      try{
        if(mountName(name)!==name || !entry)return [];
        const quotes=domesticPlatforms.flatMap(platform=>{
          const offer=entry[platform];
          if(!offer||!Number.isFinite(offer.price)||offer.price<=0||offer.price>=1e12||!Number.isFinite(Date.parse(offer.fetched)))return [];
          return [[platform,makeDomesticOffer(platform,offer.price.toFixed(2),Date.parse(offer.fetched))] as const];
        });
        return quotes.length?[[name,Object.fromEntries(quotes)] as const]:[];
      }catch{return [];}
    }));
  }catch{return {};}
}

export function storeDomestic(value:DomesticMarket) {
  localStorage.setItem(KEY,JSON.stringify(value));
}

export function mergeDomestic(previous:DomesticMarket, updates:readonly [string,Offer][]):DomesticMarket {
  const next={...previous};
  for(const [name,offer] of updates){
    if(offer.platform!=="BUFF" && offer.platform!=="悠悠有品") throw new Error("请选择国内报价平台");
    const canonical=mountName(name);
    next[canonical]={...next[canonical],[offer.platform]:offer};
  }
  if(Object.keys(next).length>120) throw new Error("最多保留 120 个已录价饰品");
  return next;
}

export function importDomestic(platform:DomesticPlatform, text:string, at:number):[string,Offer][] {
  const rows=text.replace(/^\uFEFF/,"").trim().split(/\r?\n/);
  if(/^(英文名|饰品|name|market_hash_name)[,\t](人民币|价格|price|cost)$/i.test(rows[0]))rows.shift();
  if(!rows.length||rows.length>100)throw new Error("每次可导入 1 到 100 条当前报价");
  const seen=new Set<string>();
  return rows.map((line,i)=>{
    const fields=line.match(/^(?:"((?:[^"]|"")*)"|([^,\t]+))[,\t]\s*(\d+(?:\.\d{1,2})?)\s*$/);
    if(!fields)throw new Error("第 "+(i+1)+" 行应为：饰品英文全名（或 Steam 链接） + Tab + 人民币价格");
    const name=mountName((fields[1]??fields[2]).replace(/""/g,'"'));
    if(seen.has(name))throw new Error("第 "+(i+1)+" 行饰品重复："+name);
    seen.add(name);
    return [name,makeDomesticOffer(platform,fields[3],at)];
  });
}
