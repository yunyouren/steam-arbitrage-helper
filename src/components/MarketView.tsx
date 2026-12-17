import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CurrencyCode, WatchItem } from "../types";
import { asTradeTrial, asWatch, browseMarket, cases, compare, Pair, type MarketRow, type MarketSort, type Offer, type SalesHistory, type TrialStart } from "../utils/market";

import { ItemThumbnail } from "./ItemPicture";
import { itemArt } from "../utils/itemArt";
import { readTrends, rememberScan, storeTrends, trendKey } from "../utils/marketTrend";
import { tradeMoney } from "../utils/tradeFlow";
import { domesticPlatforms, importDomestic, mergeDomestic, readDomestic, selectBuyQuote, storeDomestic,
  type DomesticPlatform, type PlatformChoice } from "../utils/domesticMarket";
import { buyFreshness, listingFreshness, freshnessLabels, providerFreshness } from "../utils/quoteFreshness";
import { formatMoney } from "../utils/steamFee";
import { fetchSteamMarketPrice, skinportPrices, skinportSalesHistory, csqaqWatchBook, csqaqQuotes, csqaqSetToken, csqaqCredentialStatus, csqaqRanking } from "../utils/tauriBridge";
import { blendCsqaq, saleEstimates, type CsqaqQuote, type WatchBook } from "../utils/csqaq";
import { platformProductLink, rankDiscount, rankingFilters, rankMarketRows, sortHangdao,
  type HangdaoSort, type RankingBatch, type RankingFilters } from "../utils/hangdao";

const MarketDetail = lazy(() => import("./MarketDetail").then(m=>({default:m.MarketDetail})));
const CsqaqHistory = lazy(() => import("./CsqaqHistory").then(m=>({default:m.CsqaqHistory})));
const EMPTY_SAMPLES: import("../utils/marketTrend").MarketSample[] = [];

interface Props {
  currency: CurrencyCode;
  now: number;
  watch: WatchItem[];
  add: (item: WatchItem) => void;
  onTrial: (trial: TrialStart) => void;
  unlockingToday: number;
  openLedger: () => void;
  active: boolean;
  target: number;
}

export function MarketView({ currency, now, watch, add, onTrial, active, target, unlockingToday, openLedger }: Props) {
  const [pairs,setPairs] = useState<Record<string,Pair>>({});
  const [csEnabled,setCsEnabled]=useState(false);
  const [rememberToken,setRememberToken]=useState(true);
  const [canRememberToken,setCanRememberToken]=useState(false);
  const [credentialReady,setCredentialReady]=useState(false);
  const [savedToken,setSavedToken]=useState(false);
  const [tokenReadError,setTokenReadError]=useState(false);
  const [csQuotes,setCsQuotes]=useState<Record<string,CsqaqQuote>>({});
  const [csBooks,setCsBooks]=useState<Record<string,WatchBook>>({});
  const [csMessage,setCsMessage]=useState("");
  const [changingToken,setChangingToken]=useState(false);
  const [loadingBid,setLoadingBid]=useState<string|null>(null);
  const verifying=useRef(false);
  const [bidMessage,setBidMessage]=useState<{name:string;text:string}|null>(null);
  const tokenBox=useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (currency!=="CNY") return;
    let active = true;
    void csqaqCredentialStatus().then(status => {
      if (!active) return;
      setCredentialReady(true);
      setCsEnabled(status.enabled);
      setSavedToken(status.remembered);
      setTokenReadError(!!status.storage_error);
      setCanRememberToken(status.can_remember);
      setRememberToken(status.can_remember && (!status.enabled || status.remembered));
      if (status.storage_error) setCsMessage(status.storage_error);
    }, error => { if (active) {setCsMessage(String(error));setCredentialReady(true);} });
    return () => { active = false; };
  },[currency]);
  const [domestic,setDomestic] = useState(readDomestic);
  const latestDomestic = useRef(domestic);
  const [choice,setChoice] = useState<PlatformChoice>(currency==="CNY"?"国内最低":"Skinport");
  const [importOpen,setImportOpen] = useState(false);
  const [importPlatform,setImportPlatform] = useState<DomesticPlatform>("BUFF");
  const [importText,setImportText] = useState("");
  const [importError,setImportError] = useState("");
  const [busy,setBusy] = useState(false);
  const [query,setQuery] = useState("");
  const [scope,setScope]=useState<"rank"|"local">(currency==="CNY"?"rank":"local");
  const [rankPage,setRankPage]=useState<{data:RankingBatch;applied:RankingFilters}|null>(null);
  const [attempted,setAttempted]=useState<ReadonlySet<string>>(()=>new Set());
  const [rankBusy,setRankBusy]=useState(false);
  const [rankError,setRankError]=useState("");
  const [rankEpoch,setRankEpoch]=useState(0);
  const rankRequest=useRef(false);
  const firstRank=useRef(false);
  const [minCost,setMinCost]=useState("");
  const [only,setOnly] = useState(false);
  const [advanced,setAdvanced]=useState(false);
  const [onlyFresh,setOnlyFresh] = useState(false);
  const [maxCost,setMaxCost] = useState("");
  const [minVolume,setMinVolume] = useState("");
  const [sort,setSort] = useState<HangdaoSort>(currency==="CNY"?"bid":"discount");
  const [selected,setSelected] = useState<string|null>(null);
  const [historyItem,setHistoryItem] = useState<string|null>(null);
  const historyArea = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(historyItem && historyItem===selected) historyArea.current?.scrollIntoView({block:"start"});
    else if(historyItem) setHistoryItem(null);
  },[selected,historyItem]);
  const [trends,setTrends] = useState(readTrends);
  const [history,setHistory] = useState<SalesHistory|null>(null);
  const [historyBusy,setHistoryBusy] = useState(false);
  const [historyError,setHistoryError] = useState("");
  const closeButton = useRef<HTMLButtonElement>(null);
  const selectionControls = useRef(new Map<string,HTMLButtonElement>());
  const manualHistory = useRef(false);
  useEffect(()=>{storeTrends(trends);},[trends]);
  useEffect(()=>{if(selected) closeButton.current?.focus();},[selected]);
  const [status,setStatus] = useState("");
  const cancel = useRef(false);
  useEffect(() => () => { cancel.current = true; }, [active]);
  const money = (n: number) => formatMoney(n, currency);
  // A successful query can land between the parent's 30-second clock ticks.
  const rankingTime = Math.max(now, Date.now());
  const catalog = new Map<string,string>(cases);
  if(currency==="CNY") Object.keys(domestic).forEach(name=>{if(!catalog.has(name))catalog.set(name,name);});
  const localRows = [...catalog].map(([name,label]) => {
    const base = pairs[name] ?? {};
    const book = csBooks[name];
    const options=currency==="CNY"?blendCsqaq(book?.quotes??csQuotes[name],domestic[name],rankingTime):undefined;
    const pair:Pair = {...base, offer:selectBuyQuote(choice,options,base.offer,rankingTime),
      skinportError: choice==="Skinport" ? base.skinportError : undefined,
      bid: currency==="CNY" ? book?.bid??null : null};
    if(book&&listingFreshness(base,rankingTime)!=="fresh"){
      pair.steam={appid:730,currency:23,market_hash_name:name,lowest_price:book.steam_listing,volume:book.steam_volume,
        lowest_price_raw:null,median_price:null,median_price_raw:null,from_cache:false,fetched_at:book.quotes.fetched_at};
      pair.error=undefined;
      pair.steamProvider="CSQAQ";
      pair.steamSourceAt=book.source_at;
    }
    return { name, label, pair, ...compare(pair,rankingTime) };
  });
  const wantsRank=scope==="rank"&&currency==="CNY"&&choice!=="Skinport";
  const canRank=wantsRank&&csEnabled;
  const useRank=canRank&&rankPage!==null;
  const minimum=minCost.trim()?tradeMoney(minCost):null;
  const budget = maxCost.trim() ? tradeMoney(maxCost) : null;
  const volume = minVolume.trim() ? Number(minVolume) : null;
  const draft=rankingFilters(choice,sort,minimum,budget,volume,1);
  const invalidFilters = minimum===0 || budget===0 || (minimum!==null&&budget!==null&&minimum>budget) ||
    (volume!==null && (!Number.isSafeInteger(volume)||volume<0)) ||
    (canRank&&(draft.min_buy>draft.max_buy||draft.max_buy>1e7||draft.min_volume>1e8));
  const editedFilters=!!rankPage&&JSON.stringify({...rankPage.applied,page:1})!==JSON.stringify(draft);
  const rows=useRank?rankMarketRows(rankPage.data,rankPage.applied,rankingTime,csBooks):localRows;
  const forGoal=(row:MarketRow)=>sort==="bid"?rankDiscount(row,currency,"bid",rankingTime):row.ratio;
  const ready=new Set(rows.filter(row=>Number.isFinite(rankDiscount(row,currency,"bid",rankingTime))||Number.isFinite(row.ratio)).map(row=>row.name));
  const validCount = rows.filter(row=>forGoal(row)<=target).length;
  const localSort:MarketSort=sort==="bid"?"discount":sort;
  const search=query.trim().toLowerCase();
  const searchable = useRank ? rows.filter(row=>(row.name+" "+row.label).toLowerCase().includes(search))
    : browseMarket(rows,{query,onlyTarget:false,target,onlyFresh:false,
        maxBuy:budget,minVolume:volume,sort:localSort,now:rankingTime});
  const passed=searchable.filter(row=>(useRank||minimum===null||
      ((row.pair.offer?.price??0)>=minimum&&buyFreshness(row.pair.offer,rankingTime)==="fresh"))&&
    (!only||forGoal(row)<=target)&&(!onlyFresh||Number.isFinite(row.ratio)||Number.isFinite(rankDiscount(row,currency,"bid",rankingTime))));
  const visible=invalidFilters?[]:sortHangdao(passed,currency,sort,rankingTime,useRank);
  const unready=useRank?searchable.filter(row=>!ready.has(row.name)).map(row=>row.name):[];
  const unchecked=unready.filter(name=>!attempted.has(name));
  const pendingVerification=(unchecked.length?unchecked:unready).slice(0,5);
  const rankByName=useMemo(()=>new Map(rankPage?.data.rows.map(row=>[row.name,row])),[rankPage]);
  const savedNames=useMemo(()=>new Set(watch.filter(w=>w.currency===currency&&w.appid===730).map(w=>w.name)),[watch,currency]);
  const detail=rows.find(row=>row.name===selected);
  const detailRank=useRank&&selected?rankByName.get(selected):undefined;
  const resetFilters=()=>{setOnly(false);setOnlyFresh(false);setMinCost("");setMaxCost("");setMinVolume("");setQuery("");setSort(currency==="CNY"?"bid":"discount");};
  async function loadRanking(filters:RankingFilters) {
    if(rankRequest.current||!canRank||busy||changingToken||verifying.current)return;
    rankRequest.current=true;
    setRankBusy(true);
    setRankError("");
    try{
      const data=await csqaqRanking(filters);
      setRankPage({data,applied:filters});
      setAttempted(new Set());
      setStatus("");
      const at=Date.now();
      const selectedRow=selected?rankMarketRows(data,filters,at).find(row=>row.name===selected):undefined;
      if(selectedRow&&selectedRow.pair.offer)setTrends(old=>rememberScan(old,
        trendKey("CNY",selectedRow.name,selectedRow.pair.offer?.platform),selectedRow.pair,at));
    }catch(e){setRankError(String(e));}
    finally{rankRequest.current=false;setRankBusy(false);}
  }
  useEffect(()=>{
    if(active&&canRank&&!firstRank.current&&!invalidFilters){
      firstRank.current=true;
      void loadRanking(draft);
    }
  },[active,canRank,rankEpoch]);
  useEffect(()=>{
    if(useRank&&detail?.pair.offer){
      const {name,pair}=detail;
      const at=Date.now();
      setTrends(old=>rememberScan(old,trendKey("CNY",name,pair.offer?.platform),pair,at));
    }
  },[selected,rankPage,csBooks]);
  const closeDetail=()=>{
    setSelected(null);
    if(selected) selectionControls.current.get(selected)?.focus();
  };
  function patchCsQuotes(names:string[],result:Record<string,CsqaqQuote>) {
    setCsQuotes(old=>{
      const next={...old};
      for(const name of names){delete next[name];if(Object.prototype.hasOwnProperty.call(result,name))next[name]=result[name];}
      return next;
    });
  }
  async function setCredential(clear=false) {
    if(!credentialReady||changingToken||busy||loadingBid||rankBusy)return;
    const token=clear?null:tokenBox.current?.value.trim()??"";
    if(token===""){setCsMessage("请输入 CSQAQ API 令牌（只在本机输入）");return;}
    setChangingToken(true);
    try{
      const credential=await csqaqSetToken(token,rememberToken && canRememberToken);
      if(tokenBox.current)tokenBox.current.value="";
      setCsEnabled(credential.enabled);
      setSavedToken(credential.remembered);
      setTokenReadError(false);
      setCsQuotes({});
      setCsBooks({});
      setBidMessage(null);
      setRankPage(null);
      setRankError("");
      firstRank.current=false;
      setRankEpoch(x=>x+1);
      setCsMessage(credential.enabled
        ? (credential.remembered ? "已记住令牌，下次打开会自动启用。" : "仅本次运行启用，退出后不会保留。")+"刷新行情时校验权限。"
        : "已从本机清除令牌，国内平台恢复手录／导入。");
    }catch(e){setCsMessage(String(e));}
    finally{setChangingToken(false);}
  }
  async function verifyBooks(names:string[]) {
    if (!csEnabled||currency!=="CNY"||verifying.current||changingToken||busy||rankBusy||!names.length) return;
    verifying.current=true;
    setBidMessage(null);
    let verified=0;
    let singleError="";
    const checked:string[]=[];
    try{
      for(const name of names.slice(0,5)){
        checked.push(name);
        setLoadingBid(name);
        try{
          const book=await csqaqWatchBook(name);
          if(book.name!==name)throw new Error("CSQAQ 返回的饰品不匹配");
          const valid=providerFreshness(book.quotes.fetched_at,book.source_at,Date.now())==="fresh";
          setCsBooks(old=>{
            const next={...old,[name]:book};
            return Object.fromEntries(Object.entries(next).slice(-80));
          });
          if(valid) verified++;
          if(names.length===1)setBidMessage({name,text:valid?"":"暂未查到有时效的报价。"});
        }catch(err){
          if(names.length===1){singleError=String(err);setBidMessage({name,text:singleError});}
          if(String(err).includes("限流"))break;
        }
      }
      setAttempted(old=>new Set([...old,...checked]));
      if(names.length>1||!detail||detail.name!==names[0])setStatus(singleError||("已核价 "+checked.length+" 件，"+verified+" 件源时间有效。"+(checked.length<names.length?" 本次查询提前停止。":"")));
    }finally{
      verifying.current=false;setLoadingBid(null);
    }
  }
  function saveQuotes(updates: [string,Offer][]) {
    const updated=mergeDomestic(latestDomestic.current,updates);
    storeDomestic(updated);
    latestDomestic.current=updated;
    setDomestic(updated);
    const sampleTime=Date.now();
    setTrends(old=>updates.reduce((next,[name,offer])=>rememberScan(next,trendKey("CNY",name,offer.platform),
      {steam:pairs[name]?.steam,error:pairs[name]?.error,offer},sampleTime),old));
    if(choice==="Skinport")setChoice(updates[0]?.[1].platform??"国内最低");
  }
  function importPrices() {
    setImportError("");
    try {
      const batch=importDomestic(importPlatform,importText,Date.now());
      saveQuotes(batch);
      setScope("local");
      resetFilters();
      setStatus("已录入 "+batch.length+" 条 "+importPlatform+" 报价，刷新 Steam 后可比价。");
      if(batch.length===1)setSelected(batch[0][0]);
      setImportText("");
      setImportOpen(false);
    } catch(e) {setImportError(e instanceof Error?e.message:String(e));}
  }
  const startTrial=(row:MarketRow)=>{
    let draft:TrialStart;
    try { draft=asTradeTrial(row.name,row.label,row.pair,currency); }
    catch { draft={name:row.name,label:row.label,currency,appid:730,rate:0.1,
      platform:row.pair.offer?.platform??(choice==="国内最低"?"BUFF":choice)}; }
    onTrial(draft);
  };
  async function loadHistory() {
    if (manualHistory.current) return;
    manualHistory.current=true;
    setHistoryBusy(true);
    setHistoryError("");
    try {
      const names=[...new Set<string>(cases.map(c=>c[0]))];
      if(selected&&!names.includes(selected))names.push(selected);
      setHistory(await skinportSalesHistory(currency,names));
    }
    catch(e) { setHistoryError(String(e)); }
    finally { manualHistory.current=false;setHistoryBusy(false); }
  }

  async function refresh(names: string[]) {
    if (busy || changingToken || verifying.current) return;
    setBusy(true);
    cancel.current = false;
    let done = 0;
    let failures = 0;
    const wantSkinport=choice==="Skinport";
    setStatus(wantSkinport?"正在获取 Skinport 可交易库存…":"正在刷新 Steam，国内平台用你录入的人民币价格…");
    try {
      let automatic:Record<string,CsqaqQuote>={};
      if(currency==="CNY"&&csEnabled&&choice!=="Skinport"){
        setCsMessage("");
        try {
          automatic=await csqaqQuotes(names);
        } catch(e){setCsMessage(String(e)+"；仍可使用手录或批量导入。");}
        patchCsQuotes(names,automatic);
      }
      let offers: Awaited<ReturnType<typeof skinportPrices>> = {};
      let skinportError: string | undefined;
      if(wantSkinport) {
        try { offers = await skinportPrices(currency, names); }
        catch (e) { skinportError = String(e); }
      }
      for (const name of names) {
        if (cancel.current) break;
        setStatus(`正在查询 Steam　${done + 1}/${names.length}　${name}`);
        const old=pairs[name] ?? {};
        const pair: Pair = {offer:wantSkinport ? offers[name] : old.offer, skinportError:wantSkinport ? skinportError : old.skinportError};
        if (names.length===1&&csEnabled&&currency==="CNY"&&!wantSkinport) {
          try {
            const book=await csqaqWatchBook(name);
            if(book.name===name)setCsBooks(old=>({...old,[name]:book}));
          } catch (err) {setBidMessage({name,text:String(err)});}
        }
        try {
          pair.steam = await fetchSteamMarketPrice(730, name, currency, true);
          if (pair.steam.appid !== 730 || pair.steam.market_hash_name !== name || pair.steam.currency !== (currency==="CNY"?23:1)) {
            pair.steam=undefined;
            pair.error="Steam 返回的饰品或币种不匹配";
          } else if (!pair.steam.lowest_price) pair.error = "暂无 Steam 寄售价";
        } catch (err) { pair.error = String(err); }
        if (cancel.current) break;
        setPairs(old => ({ ...old, [name]: pair }));
        const sampledAt=Date.now();
        const local=currency==="CNY"?blendCsqaq(automatic[name],latestDomestic.current[name],sampledAt):undefined;
        setTrends(old=>{
          let out=rememberScan(old,trendKey(currency,name),pair,sampledAt);
          for(const platform of domesticPlatforms){
            const offer=local?.[platform];
            if(offer) out=rememberScan(out,trendKey(currency,name,platform),{steam:pair.steam,error:pair.error,offer},sampledAt);
          }
          return out;
        });
        const used=selectBuyQuote(choice,local,pair.offer,sampledAt);
        done++;
        if(!Number.isFinite(compare({...pair,offer:used,skinportError:wantSkinport?pair.skinportError:undefined},sampledAt).ratio))failures++;
        if (pair.error?.includes("429")) break;
      }
      setStatus(`${done < names.length ? "已停止" : "查询完成"}　${done}/${names.length}，其中 ${failures} 件缺少有效双平台报价。`);
    } catch (err) { setStatus(String(err)); }
    finally { setBusy(false); }
  }

  return <section className="text-slate-200 space-y-4" onKeyDown={e=>{
    if (e.key!=="Escape" || e.defaultPrevented || !detail) return;
    if (historyItem===detail.name) {setHistoryItem(null);closeButton.current?.focus();}
    else closeDetail();
  }}>
    <header className="flex justify-between items-center gap-3">
      <div><h2 className="font-bold text-xl">挂刀排行</h2>
        <p className="text-xs text-slate-400 mt-2">先比买入成本与两种 Steam 卖出折扣 · {currency}</p>
      </div>
      {canRank ? <button className="bg-sky-400 text-slate-950 font-semibold rounded-lg px-4 py-2 text-sm disabled:opacity-50"
        disabled={rankBusy||busy||changingToken||!!loadingBid||invalidFilters} onClick={()=>{void loadRanking(draft);}}>{rankBusy?"查询排行中…":"刷新排行"}</button>
        : <button className="bg-sky-400 text-slate-950 font-semibold rounded-lg px-4 py-2 cursor-pointer text-sm disabled:opacity-50"
          disabled={!busy&&!visible.length}
          onClick={() => busy ? cancel.current = true : refresh(visible.slice(0,12).map(c=>c.name))}>
          {busy ? "停止查询" : "刷新当前 "+Math.min(12,visible.length)+" 件"}
        </button>}
    </header>
    {currency==="CNY"&&<div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-2 text-sm">
      <button disabled={rankBusy||busy} aria-pressed={scope==="rank"} onClick={()=>{setScope("rank");setSelected(null);if(choice==="Skinport")setChoice("国内最低");}}
        className="rounded-md px-3 py-1.5 aria-pressed:bg-sky-900 aria-pressed:text-sky-100">CSQAQ 挂刀排行</button>
      <button disabled={rankBusy||busy} aria-pressed={scope==="local"} onClick={()=>{setScope("local");setSelected(null);}}
        className="rounded-md px-3 py-1.5 aria-pressed:bg-sky-900 aria-pressed:text-sky-100">常用与手录</button>

    </div>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-800 pb-2 text-xs text-slate-400">
      <button className="rounded px-1 py-1 text-slate-300 aria-pressed:bg-emerald-950" aria-pressed={only}
        onClick={()=>setOnly(value=>!value)}>当前达标 <strong className="ml-1 text-emerald-300">{validCount}</strong></button>
      <span>可比价 <strong className="ml-1 tabular-nums text-slate-100">{ready.size}/{rows.length}</strong></span>
      <button className="ml-auto rounded px-1 py-1 text-slate-300" onClick={openLedger}>今天将解冻 <strong className="ml-1 text-amber-300">{unlockingToday}</strong></button>
    </div>
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-900 bg-sky-950/30 p-3 text-xs">
      <span className="text-slate-300">买入来源</span>
      {(currency==="CNY"?["国内最低",...domesticPlatforms,"Skinport"] as const:["Skinport"] as const).map(platform=>
        <button key={platform} aria-pressed={choice===platform} disabled={busy||rankBusy}
          className="rounded-md border border-slate-700 px-3 py-1.5 text-slate-200 aria-pressed:border-sky-400 aria-pressed:bg-sky-900"
          onClick={()=>{setChoice(platform);setSelected(null);if(platform==="Skinport")setScope("local");}}>{platform}</button>)}
      {currency==="CNY"?<button className="ml-auto rounded-md border border-sky-700 px-3 py-1.5 text-sky-200" aria-expanded={importOpen}
        onClick={()=>setImportOpen(x=>!x)}>{importOpen?"收起报价导入":"录入／批量导入国内报价"}</button>:<span className="text-slate-400">切换 CNY 使用 BUFF 或悠悠有品，报价不做自动换汇。</span>}
      {currency==="CNY"&&importOpen&&<div className="w-full space-y-2 border-t border-sky-900 pt-2">
        <label className="flex items-center gap-2">导入平台<select value={importPlatform} onChange={e=>setImportPlatform(e.target.value as DomesticPlatform)}
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1">{domesticPlatforms.map(p=><option key={p}>{p}</option>)}</select></label>
        <textarea aria-label="批量报价" value={importText} onChange={e=>setImportText(e.target.value)}
          placeholder={"饰品英文名或 Steam 市场链接，两列用 Tab 分隔\nRevolution Case\t0.97"} rows={3}
          className="w-full rounded border border-slate-700 bg-slate-950 p-2 text-sm"/>
        <p className="text-slate-400">每行「英文全名或 Steam 市场链接 + Tab + 人民币价格」，支持粘贴表格两列。没有的饰品会自动加入行情表。</p>
        {importError&&<p role="alert" className="text-amber-300">{importError}</p>}
        <button onClick={importPrices} className="rounded bg-sky-500 px-3 py-2 font-semibold text-slate-950">保存导入报价</button>
      </div>}
    </div>
    {currency==="CNY"&&<details className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-xs">
      <summary className="cursor-pointer font-semibold text-sky-200">CSQAQ 只读报价 · {csEnabled?(savedToken?"已记住令牌":"仅本次启用"):"未启用"}</summary>
      <p className="my-2 text-slate-400">在 CSQAQ 绑定本机 IP，再在这里填写令牌。令牌默认保存在 Windows 凭据库。<a href="https://docs.csqaq.com/doc-4588854" target="_blank" rel="noreferrer" className="ml-1 text-sky-300 underline">官方接入指南 ↗</a></p>
      <form onSubmit={e=>{e.preventDefault();void setCredential();}} className="flex flex-wrap items-center gap-2">
        <input ref={tokenBox} type="password" autoComplete="off" spellCheck={false} aria-label="CSQAQ API 令牌" placeholder="仅本机输入 API 令牌"
          className="min-w-[12rem] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-2" />
        <button disabled={!credentialReady||busy||rankBusy||changingToken||!!loadingBid} className="rounded bg-sky-500 px-3 py-2 font-semibold text-slate-950 disabled:opacity-50">启用只读报价</button>
        {(csEnabled||tokenReadError)&&<button type="button" disabled={busy||rankBusy||changingToken||!!loadingBid} onClick={()=>{void setCredential(true);}}
          className="rounded border border-slate-700 px-3 py-2 disabled:opacity-50">清除令牌</button>}
        <label className="flex w-full items-center gap-2 text-slate-300">
          <input type="checkbox" checked={rememberToken && canRememberToken}
            disabled={!canRememberToken||changingToken} onChange={e=>setRememberToken(e.target.checked)}/>
          在此电脑记住令牌
        </label>
      </form>
    </details>}
    {csMessage&&<p role="status" className="break-words text-xs text-sky-200">{csMessage}</p>}
    <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs text-slate-400">饰品搜索
          <input value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索武器箱" placeholder="中文或英文名"
            className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"/>
        </label>
        <label className="text-xs text-slate-400">排序
          <select value={sort} onChange={e=>setSort(e.target.value as HangdaoSort)}
            className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100">
            <option value="bid">最高求购折扣低优先</option><option value="discount">挂牌折扣低优先</option><option value="volume">{useRank?"本页日成交量高优先":"日成交量高优先"}</option><option value="buy">买入单价低优先</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <button aria-expanded={advanced} aria-controls="market-advanced" onClick={()=>setAdvanced(x=>!x)}
          className="rounded border border-slate-700 px-2 py-1 text-sky-200">{advanced?"收起筛选":"更多筛选"}{!advanced&&(minCost||maxCost||minVolume)?" · 已设置":""}</button>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={onlyFresh} onChange={e=>setOnlyFresh(e.target.checked)}/>仅看双平台有效报价</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/>仅看达标（≤ {(target*10).toFixed(2)} 折）</label>
        <span className="ml-auto text-slate-400">显示 {visible.length} / {rows.length}</span>
        <button onClick={resetFilters} className="text-sky-300 underline">清空筛选</button>
      </div>
      <div id="market-advanced" hidden={!advanced}>
        <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs text-slate-400">最低买入单价 ({currency})
          <input type="number" min=".01" step=".01" value={minCost} onChange={e=>setMinCost(e.target.value)}
            placeholder={canRank?"1（排行默认）":"不限"} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"/>
        </label>
        <label className="text-xs text-slate-400">最高买入单价 ({currency})
          <input type="number" min=".01" step=".01" value={maxCost} onChange={e=>setMaxCost(e.target.value)}
            placeholder={canRank?"5,000（排行默认）":"不限"} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"/>
        </label>
        <label className="text-xs text-slate-400">最低 Steam 日成交量
          <input type="number" min="0" step="1" value={minVolume} onChange={e=>setMinVolume(e.target.value)}
            placeholder={canRank?"10（排行默认）":"不限"} className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-2 text-sm text-slate-100"/>
        </label>
        </div>
      </div>
      {invalidFilters&&<p role="alert" className="text-xs text-amber-300">请检查预算上下限和日成交量。</p>}
    </div>
    {status&&<p role="status" className="text-sky-300 text-xs break-words">{status}</p>}
    {rankError&&canRank&&<p role="alert" className="text-xs text-amber-300">{rankError}。常用与手录仍可用。</p>}
    {canRank&&editedFilters&&<p className="text-xs text-amber-300">有未应用的条件，点击「刷新排行」更新。</p>}
    {useRank&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 px-3 py-2 text-xs text-slate-400">
      <span>第 {rankPage.applied.page} 页 · {rankPage.applied.platforms==="BUFF-YYYP"?"BUFF／悠悠有品":rankPage.applied.platforms==="YYYP"?"悠悠有品":"BUFF"} ·
        ¥{rankPage.applied.min_buy}–{rankPage.applied.max_buy} · 日成交 ≥ {rankPage.applied.min_volume} · CSQAQ 同步于 {new Date(rankPage.data.fetched_at).toLocaleTimeString("zh-CN")}</span>
      <div className="flex flex-wrap gap-1.5">
        <button disabled={rankBusy||busy||!!loadingBid||!pendingVerification.length}
          className="rounded border border-sky-700 px-2 py-1 text-sky-200 disabled:opacity-40"
          onClick={()=>{void verifyBooks(pendingVerification);}}>{loadingBid?"核验中…":!pendingVerification.length?"已可比价":(unchecked.length?"核验前 ":"重试 ")+pendingVerification.length+" 件"}</button>
        <button disabled={rankBusy||!!loadingBid||rankPage.applied.page<=1} className="rounded border border-slate-700 px-2 py-1 text-sky-300 disabled:opacity-40"
          onClick={()=>{void loadRanking({...rankPage.applied,page:rankPage.applied.page-1});}}>上一页</button>
        <button disabled={rankBusy||!!loadingBid||!rankPage.data.rows.length||rankPage.applied.page>=100} className="rounded border border-slate-700 px-2 py-1 text-sky-300 disabled:opacity-40"
          onClick={()=>{void loadRanking({...rankPage.applied,page:rankPage.applied.page+1});}}>下一页</button>
      </div>
    </div>}
    {active && detail && historyItem===detail.name && <div ref={historyArea} className="scroll-mt-3">
      <Suspense fallback={<p role="status" className="p-4 text-sm text-slate-300">正在加载历史图表…</p>}>
        <CsqaqHistory key={detail.name} name={detail.name} label={detail.label} enabled={csEnabled}
          close={()=>{setHistoryItem(null);closeButton.current?.focus();}}/>
      </Suspense>
    </div>}
    <div className={detail?"grid gap-3 min-[1320px]:grid-cols-[minmax(0,1fr)_minmax(360px,37%)]":"grid min-w-0"}>
      {detail&&<Suspense fallback={<p role="status" className="p-3 text-sm text-slate-300">正在加载饰品详情…</p>}><MarketDetail row={detail} currency={currency} now={rankingTime} close={closeDetail} closeButton={closeButton}
        busy={busy||rankBusy||!!loadingBid} refresh={()=>{if(useRank)void verifyBooks([detail.name]);else void refresh([detail.name]);}} trial={()=>startTrial(detail)}
        history={history} historyBusy={historyBusy} historyError={historyError} loadHistory={()=>{void loadHistory();}}
        openChart={currency==="CNY"?()=>{if(historyItem===detail.name) historyArea.current?.scrollIntoView({block:"start"}); else setHistoryItem(detail.name);}:undefined}
        samples={trends[trendKey(currency,detail.name,detail.pair.offer?.platform??(choice==="Skinport"?"Skinport":choice))]??EMPTY_SAMPLES}
        domestic={domestic[detail.name]} domesticEffective={blendCsqaq(csBooks[detail.name]?.quotes??(detailRank?{...detailRank.buy_quotes,source_at:detailRank.source_at}:csQuotes[detail.name]),domestic[detail.name],rankingTime)}
        choice={useRank?(detail.pair.offer?.platform??"国内最低"):choice} onDomesticSave={offer=>{
          saveQuotes([[detail.name,offer]]);
          if(useRank){setScope("local");setChoice(offer.platform??"国内最低");resetFilters();setStatus("已切换到常用与手录。");}
        }}
        bidEnabled={csEnabled&&currency==="CNY"} bidBusy={!!loadingBid||busy||rankBusy||changingToken}
        bidMessage={bidMessage?.name===detail.name?bidMessage.text:""}/></Suspense>}
    <div className="min-w-0 self-start overflow-x-auto rounded-lg border border-slate-800">
      <table aria-label="挂刀排行结果" className="w-full min-w-[620px] text-xs text-right tabular-nums">
        <thead className="bg-slate-900 text-slate-400"><tr>
          {["饰品","从哪买／买入价","Steam 挂牌到手／折扣","最高求购到手／折扣","Steam 日成交","操作"].map((title,i) =>
            <th key={title} className={"font-medium whitespace-nowrap px-2 py-3 "+(!i ? "text-left pl-4" : "")}>{title}</th>)}
        </tr></thead>
        <tbody>{visible.map((row,index) => {
          const {name,label,imageUrl,pair,ratio}=row;
          const rates=saleEstimates(pair,currency,rankingTime);
          const result=(metric:typeof rates.list,rawPrice:number|null|undefined)=>metric ? <>
            <div className="font-semibold text-slate-100">{money(metric.net)}</div>
            <div className={metric.ratio!==null&&metric.ratio<=target?"font-bold text-emerald-300":"font-semibold text-slate-300"}>
              {metric.ratio!==null?(metric.ratio*10).toFixed(2)+" 折":"折扣 —"}</div>
          </> : rawPrice&&rawPrice>0 ? <span className="text-slate-400">参考 {money(rawPrice)}</span> : <span className="text-slate-500">—</span>;
          const source=useRank?platformProductLink(pair.offer?.platform,rankByName.get(name)):null;
          const saved = savedNames.has(name);
          const valid = Number.isFinite(ratio);
          const canCompare=ready.has(name);
          const buyState=buyFreshness(pair.offer,rankingTime);
          const steamVolume=pair.steam?.volume;
          const freshListing=listingFreshness(pair,rankingTime)==="fresh";
          const showVolume=steamVolume!=null&&(useRank||freshListing);
          return <tr key={name} className={"cursor-pointer border-t border-slate-800 hover:bg-slate-900 "+(name===selected?"bg-sky-950/60":"")}
            onClick={e=>{if(!(e.target as HTMLElement).closest("button,a,input"))setSelected(name);}}>
            <td className="pl-3 py-2.5 text-left max-w-56 break-words">
              <div className="flex items-center gap-2">
                <ItemThumbnail source={itemArt(name,imageUrl)}/>
                <div className="min-w-0">
                  <button ref={el=>{if(el)selectionControls.current.set(name,el);else selectionControls.current.delete(name);}}
                    aria-expanded={name===selected} aria-controls={name===selected?"market-detail":undefined}
                    onClick={()=>setSelected(name)} className="text-left font-semibold text-sm text-sky-200 hover:underline">{label}</button>
                  <span className="block text-slate-400"><span className="text-slate-500">#{index+1} · </span>{name}</span>
                  {pair.error && <p className="text-amber-300">{pair.error}</p>}
                </div>
              </div>
            </td>
            <td className="px-2">{pair.offer ? <>{money(pair.offer.price)}<div className="text-slate-400">{source?<a href={source} target="_blank" rel="noreferrer" className="text-sky-300 underline">{pair.offer.platform} ↗</a>:pair.offer.platform??"Skinport"} · {pair.offer.manual?"手录":"库存 "+(pair.offer.quantity??"未知")}</div>
              <div className={buyState==="fresh"?"text-slate-400":"text-amber-300"}>
                {pair.offer.provider==="CSQAQ" ? (pair.offer.sourceAt?"行情 "+new Date(pair.offer.sourceAt).toLocaleTimeString("zh-CN"):"")
                  : new Date(pair.offer.fetched).toLocaleTimeString("zh-CN")}
                {buyState!=="fresh"&&" "+freshnessLabels[buyState]}
              </div></> : choice!=="Skinport"?"未录价":pair.skinportError?"查询失败":pair.steam||pair.error?"暂无库存报价":"待查询"}</td>
            <td className="px-2 py-2">{result(rates.list,pair.steam?.lowest_price)}</td>
            <td className="px-2 py-2">{result(rates.bid,pair.bid?.price)}</td>
            <td className="px-2 py-2">{showVolume?<>
              <span className="text-slate-200">{steamVolume.toLocaleString("zh-CN")}</span>
              {useRank&&<span className="block text-[10px] text-slate-400">快照</span>}
            </>:"—"}</td>
            <td className="px-2 whitespace-nowrap">
              {!useRank&&<button disabled={busy} className="cursor-pointer text-sky-300 disabled:opacity-40" onClick={() => refresh([name])}>查询</button>}
              {useRank&&!canCompare&&<button disabled={!!loadingBid||rankBusy||changingToken} className="cursor-pointer text-sky-300 disabled:opacity-40"
                onClick={()=>{void verifyBooks([name]);}}>{loadingBid===name?"核价中…":"核价"}</button>}
              <button className="ml-3 cursor-pointer font-semibold text-emerald-300" onClick={() => startTrial(row)}>{valid?"试算":"手填试算"}</button>
              <button className="ml-3 cursor-pointer text-sky-300 disabled:text-slate-500" disabled={!valid || saved} onClick={() => {
                try { add(asWatch(name,pair,currency)); } catch (e) { setStatus(String(e)); }
              }}>{saved ? "已自选" : "加自选"}</button>
            </td>
          </tr>;
        })}</tbody>
      </table>
      {!visible.length && <div className="p-6 text-center text-sm text-slate-400">
        {rankBusy?"正在加载排行…":<>没有符合当前条件的饰品。 <button className="text-sky-300 underline" onClick={resetFilters}>重置筛选</button></>}
      </div>}
    </div>
    </div>
    <details className="text-xs leading-6 text-slate-400">
      <summary className="cursor-pointer">报价与折扣口径</summary>
      <p className="max-w-2xl">折扣＝买入价 ÷ Steam 扣费后钱包到账。缺行情时间或已经过期的报价可看参考价，不参与折扣排行和达标。CSQAQ 同步限 10 分钟、源数据限 15 分钟；Steam 直查和手录限 10 分钟。日成交量标为快照，不用于判断价格是否有效。搜索只筛当前页。</p>
    </details>
  </section>;
}
