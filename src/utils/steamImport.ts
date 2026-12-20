import type { CurrencyCode, LedgerItem } from "../types";
import { STEAM_WALLET_PLATFORM } from "./ledger";

export interface InventoryAsset {id:string;name:string;zh_name?:string|null;quantity:number;marketable:boolean;trade_protected?:boolean;unlock_at?:string|null;unlock_hint?:string|null;icon_url?:string|null;rarity_color?:string|null}
export interface InventoryBatch {protected_incomplete?:boolean;items:InventoryAsset[];next:string|null;total:number|null;skipped:number}
export interface InventoryGroup {name:string;zh_name?:string|null;quantity:number;marketable:boolean;trade_protected?:boolean;unlock_at?:string|null;unlock_hint?:string|null;icon_url?:string|null;rarity_color?:string|null}
export function steamId(value:string):string {
  const text=value.trim();
  const match=text.match(/^https:\/\/steamcommunity\.com\/profiles\/(7656\d{13})(?:\/(?:inventory\/?)?)?(?:[?#][^\s]*)?$/i);
  const id=match?.[1]??text;
  if(!/^7656\d{13}$/.test(id))throw new Error("请输入 17 位 SteamID64 或数字个人资料链接；自定义昵称链接不支持直接解析");
  return id;
}
export function groupInventory(items:InventoryAsset[]):InventoryGroup[] {
  const groups=new Map<string,InventoryGroup>();
  const seen=new Set<string>();
  for(const item of items) {
    if(seen.has(item.id))continue;
    seen.add(item.id);
    const key=`${item.name}\x1f${item.trade_protected?1:0}\x1f${item.unlock_at??""}`;
    const group=groups.get(key)??{name:item.name,quantity:0,marketable:false};
    group.quantity+=item.quantity;group.marketable||=item.marketable;
    if(item.trade_protected) group.trade_protected=true;
    if(!group.zh_name && item.zh_name) group.zh_name=item.zh_name;
    if(!group.unlock_at && item.unlock_at) group.unlock_at=item.unlock_at;
    if(!group.unlock_hint && item.unlock_hint) group.unlock_hint=item.unlock_hint;
    if(!group.icon_url && item.icon_url) group.icon_url=item.icon_url;
    if(!group.rarity_color && item.rarity_color) group.rarity_color=item.rarity_color;
    groups.set(key,group);
  }
  return [...groups.values()].sort((a,b)=>{
    const pa=a.trade_protected?1:0, pb=b.trade_protected?1:0;
    if(pa!==pb) return pb-pa;
    const cmp=a.name.localeCompare(b.name);
    if(cmp!==0) return cmp;
    return (a.unlock_at??"").localeCompare(b.unlock_at??"");
  });
}

export function parseSteamUnlockMs(unlockAt?: string | null, unlockHint?: string | null): number | null {
  if (unlockAt) {
    const ms = Date.parse(unlockAt);
    if (Number.isFinite(ms) && ms > Date.UTC(2020, 0, 1) && ms < Date.UTC(2100, 0, 1)) return ms;
  }
  if (!unlockHint) return null;
  const text = unlockHint.normalize("NFKC").replace(/\s+/g, " ").trim();
  const bbDate = text.match(/\[date\]\s*(\d{9,11})\s*\[\/date\]/i);
  if (bbDate) {
    const ms = Number(bbDate[1]) * 1000;
    if (Number.isFinite(ms) && ms > Date.UTC(2020, 0, 1) && ms < Date.UTC(2100, 0, 1)) return ms;
  }
  const en = text.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d\d)(?:\s*\((\d{1,2}):(\d{2})(?::(\d{2}))?\))?\s*(GMT|UTC)?/i
  );
  if (en) {
    const month = months.indexOf(en[1].toLowerCase());
    if (month >= 0) {
      const ms = Date.UTC(
        Number(en[3]),
        month,
        Number(en[2]),
        Number(en[4] ?? 8),
        Number(en[5] ?? 0),
        Number(en[6] ?? 0)
      );
      if (Number.isFinite(ms)) return ms;
    }
  }
  const enRev = text.match(
    /\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*,?\s+(20\d\d)(?:\s*\((\d{1,2}):(\d{2})(?::(\d{2}))?\))?\s*(GMT|UTC)?/i
  );
  if (enRev) {
    const month = months.indexOf(enRev[2].toLowerCase());
    if (month >= 0) {
      const ms = Date.UTC(
        Number(enRev[3]),
        month,
        Number(enRev[1]),
        Number(enRev[4] ?? 8),
        Number(enRev[5] ?? 0),
        Number(enRev[6] ?? 0)
      );
      if (Number.isFinite(ms)) return ms;
    }
  }
  const iso = text.match(/\b(20\d\d)[年/.-]\s*(\d{1,2})[月/.-]\s*(\d{1,2})[日]?(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (iso) {
    const ms = new Date(
      Number(iso[1]),
      Number(iso[2]) - 1,
      Number(iso[3]),
      Number(iso[4] ?? 16),
      Number(iso[5] ?? 0),
      Number(iso[6] ?? 0)
    ).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

export function inferBoughtIsoFromUnlock(unlockAt?: string | null, unlockHint?: string | null, cooldownDays = 7): string | null {
  const unlockMs = parseSteamUnlockMs(unlockAt, unlockHint);
  if (unlockMs === null) return null;
  const boughtMs = unlockMs - Math.max(0, cooldownDays) * 86400 * 1000;
  return new Date(boughtMs).toISOString();
}

export function formatLocalUnlockTime(unlockAt?: string | null, unlockHint?: string | null): string | null {
  const unlockMs = parseSteamUnlockMs(unlockAt, unlockHint);
  if (unlockMs === null) return null;
  const d = new Date(unlockMs);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${mi} 解封`;
}

interface Purchase { name:string;price:number;quantity:number;day:string;sourceId?:string }
interface Candidate extends Purchase {id:string;currency:CurrencyCode }
export interface PurchasePreview { rows:Candidate[]; skipped:number }

// The add-on emits a fixed header. Do not infer table mode from arbitrary tabbed Steam text.
export function isSteamPluginExport(text:string):boolean {
  return text.replace(/^\uFEFF/,"").split(/\r?\n/,1)[0] === "日期\t饰品\t价格\t数量\t来源记录";
}

const months=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const cs2=/^(?:counter[- ]strike(?:\s*2|:\s*global offensive)|反恐精英\s*(?:2|：全球攻势)|绝对武力\s*2|CS2)$/i;
const tidy=(s:string)=>s.normalize("NFKC").replace(/\s+/g," ").trim();

function dayIso(raw:string, fallbackYear:string) {
  const text=tidy(raw);
  const withYear=text.match(/\b(20\d\d)[年/.-]\s*(\d{1,2})[月/.-]\s*(\d{1,2})(?:日)?\b/);
  const zh=text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  const en=text.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:[, ]+\s*(20\d\d))?\b/i);
  const enRev=text.match(/\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:[ ,]+(20\d\d))?\b/i);
  let year=0,month=0,day=0;
  if(withYear){year=Number(withYear[1]);month=Number(withYear[2]);day=Number(withYear[3]);}
  else if(zh){year=Number(fallbackYear);month=Number(zh[1]);day=Number(zh[2]);}
  else if(en){year=Number(en[3]??fallbackYear);month=months.indexOf(en[1].slice(0,3).toLowerCase())+1;day=Number(en[2]);}
  else if(enRev){year=Number(enRev[3]??fallbackYear);month=months.indexOf(enRev[2].slice(0,3).toLowerCase())+1;day=Number(enRev[1]);}
  if(year<2008||year>2100||month<1||month>12||day<1||day>31)return null;
  const local=new Date(year,month-1,day);
  if(local.getMonth()!==month-1||local.getDate()!==day||local.getTime()>Date.now())return null;
  return [year,String(month).padStart(2,"0"),String(day).padStart(2,"0")].join("-");
}

function pay(raw:string,currency:CurrencyCode,allowUnmarked=false) {
  const text=tidy(raw);
  if(/(?:HK\$|NT\$|A\$|CA\$|S\$|NZ\$|R\$|JPY|HKD|AUD|CAD|SGD|NTD|TWD|EUR|GBP|€|£|円)/i.test(text))return 0;
  const match=text.match(/^(?:(CNY|RMB|CN¥|¥|USD|US\$|\$)\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?:\s*(CNY|RMB|USD|元))?$/i);
  if(!match)return 0;
  const symbols=[match[1],match[3]].filter(Boolean).map(x=>x.toUpperCase());
  if(!symbols.length&&!allowUnmarked)return 0;
  if(symbols.some(s=> (s==="USD"||s==="US$"||s==="$") !== (currency==="USD")))return 0;
  const n=Number(match[2].replace(/,/g,""));
  return n>0&&n<1e12?n:0;
}

function itemName(raw:string) {
  const s=raw.trim();
  if(!s||s.length>160||/[\x00-\x1f\x7f]/.test(s)||/^https?:/i.test(s))return null;
  return s;
}

function safeId(value:string|null) {
  return value&&/^[\w-]{1,100}$/.test(value)?value:undefined;
}

function fromHtml(html:string,currency:CurrencyCode,year:string) {
  const out:Purchase[]=[];
  let skipped=0;
  if(!html||typeof document==="undefined")return {out,skipped,count:0};
  // Keep clipboard HTML inside an unattached template. Never attach or render untrusted elements.
  const template=document.createElement("template");
  template.innerHTML=html;
  const rows=Array.from(template.content.querySelectorAll(".market_listing_row")).slice(0,300);
  for(const row of rows){
    const get=(selector:string)=>row.querySelector(selector)?.textContent?.trim()??"";
    const sign=tidy(get(".market_listing_gainorloss"));
    const game=tidy(get(".market_listing_game_name"));
    const name=itemName(get(".market_listing_item_name"));
    const day=dayIso(get(".market_listing_listed_date"),year);
    const price=pay(get(".market_listing_price"),currency);
    const quantity=row.getAttribute("data-quantity");
    if(sign!=="+"||!cs2.test(game)||!name||!day||!price||(quantity&&quantity!=="1")){skipped++;continue;}
    out.push({name,day,price,quantity:1,sourceId:safeId(row.id||row.getAttribute("data-listingid"))});
  }
  return {out,skipped,count:rows.length};
}

function tabular(text:string,currency:CurrencyCode,year:string) {
  const out:Purchase[]=[];
  let skipped=0;
  for (const line of text.split(/\r?\n/).filter(s=>s.trim()).slice(0,300)) {
    const f=line.split("\t");
    if(f.length<3||f.length>5){skipped++;continue;}
    const [when,label,rawPrice,rawQty,rawId]=f;
    if (/^(日期|date)$/i.test(when.trim()))continue;
    const day=dayIso(when,year),name=itemName(label),price=pay(rawPrice,currency,true);
    const quantity=rawQty?.trim()?Number(rawQty):1;
    if(!day||!name||!price||!Number.isInteger(quantity)||quantity<1||quantity>10000){skipped++;continue;}
    out.push({day,name,price,quantity,sourceId:safeId(rawId?.trim()??null)});
  }
  return {out,skipped};
}

function plainHistory(text:string,currency:CurrencyCode,year:string) {
  const out:Purchase[]=[];
  let skipped=0;
  const entries=text.split(/(?:^|\r?\n)[\t ]*(?=[+−-](?:\s|$))/).slice(0,300);
  for(const entry of entries){
    const lines=entry.split(/\r?\n|\t/).map(tidy).filter(Boolean);
    if(!lines.length)continue;
    if(!/^\+(?:\s|$)/.test(lines[0])||!lines.some(l=>cs2.test(l))){skipped++;continue;}
    const possibleNames=lines.filter(l=>l!=="+"&&!cs2.test(l)&&!dayIso(l,year)&&!pay(l.replace(/^\+\s*/,""),currency)
      &&!/^(?:(?:价格|日期|交易|买家|卖家|数量|price|purchase|sold|buyer|seller|quantity)(?:\s|:|：|$)|\+|\d+$)/i.test(l));
    const day=lines.map(l=>dayIso(l,year)).find(x=>x!==null);
    const prices=lines.map(l=>pay(l.replace(/^\+\s*/,""),currency)).filter(n=>n>0);
    const name=possibleNames.length===1?itemName(possibleNames[0]):null;
    if(!day||prices.length!==1||!name){skipped++;continue;}
    out.push({day,name,price:prices[0],quantity:1});
  }
  return {out,skipped};
}

export function parseSteamPurchases(input:{text:string;html?:string;mode:"steam"|"table";currency:CurrencyCode;year:string}):PurchasePreview {
  if(input.text.length>500_000||(input.html?.length??0)>1_000_000)
    throw new Error("内容太多，请每次选择不超过 300 行");
  const page=input.mode==="steam"?fromHtml(input.html??"",input.currency,input.year):null;
  const parsed=input.mode==="table"?tabular(input.text,input.currency,input.year):
    page?.count?page:plainHistory(input.text,input.currency,input.year);
  const ids=new Set<string>();
  const count=new Map<string,number>();
  const rows:Candidate[]=[];
  for(const row of parsed.out){
    const signature=[input.currency,row.day,row.name,Math.round(row.price*100),row.quantity].join("\x1f");
    const index=(count.get(signature)??0)+1;
    count.set(signature,index);
    const id=row.sourceId ? "steam-market-row:"+row.sourceId : "steam-market:"+encodeURIComponent(signature)+":"+index;
    if(ids.has(id)){parsed.skipped++;continue;}
    ids.add(id);
    rows.push({...row,id,currency:input.currency});
  }
  return {rows,skipped:parsed.skipped};
}

export function steamPurchaseEntry(row:Candidate):LedgerItem {
  const [y,m,d]=row.day.split("-").map(Number);
  return {id:row.id,name:row.name,market_hash_name:row.name,appid:730,game_label:"CS2",
    currency:row.currency,platform:STEAM_WALLET_PLATFORM,buy_price:row.price,quantity:row.quantity,
    publisher_rate:0.1,expected_sell_price:0,current_market_price:null,sold_price:null,sold_net_received:null,
    bought_at:new Date(y,m-1,d).toISOString(),cooldown_days:0,unlock_unverified:true,status:"locked",
    notes:"Steam 钱包实付；来源为已核对的购买记录。日期按当天记录，无精确时间；当前在库和可交易状态未核实。"};
}
