import { Fragment, lazy, Suspense, useState, type Ref } from "react";
import type { CurrencyCode, MarketPriceResult } from "../types";
import { formatMoney } from "../utils/steamFee";
import { buyFreshness, freshnessLabels, listingFreshness, providerFreshness, recentSteamMedian } from "../utils/quoteFreshness";
import { fetchSteamMarketPrice } from "../utils/tauriBridge";
import { weekScenarios, type MarketRow, type SalesHistory } from "../utils/market";
import type { MarketSample } from "../utils/marketTrend";
import { MarketChart } from "./MarketChart";
import { ItemPicture } from "./ItemPicture";
import { itemArt } from "../utils/itemArt";
import { DomesticQuoteInputs } from "./DomesticQuoteInputs";
import type { DomesticPrices, PlatformChoice } from "../utils/domesticMarket";
import type { Offer } from "../utils/market";
import { currentBid, saleEstimates } from "../utils/csqaq";

const WeekForecastCard = lazy(() => import("./WeekForecastCard").then(m=>({default:m.WeekForecastCard})));
const MarketRiskReadout = lazy(() => import("./MarketRiskReadout").then(m=>({default:m.MarketRiskReadout})));
const periods = [["last_24_hours","24 小时"],["last_7_days","7 天"],["last_30_days","30 天"]] as const;
const fmtTime=(stamp:string)=>new Date(stamp).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const z=(n:number)=>n.toLocaleString("zh-CN");

function WeekEstimate({row,currency}: {row:MarketRow;currency:CurrencyCode}) {
  const [base,setBase]=useState("");
  const [swing,setSwing]=useState("10");
  const money=(n:number)=>formatMoney(n,currency);
  const {offer,steam}=row.pair;
  const median=steam?.median_price;
  const valid=Number.isFinite(row.ratio);
  const guess=base.trim() ? Number(base):steam?.lowest_price ?? 0;
  const sensitivity=swing.trim() ? Number(swing):NaN;
  const estimates=valid&&offer ? weekScenarios(offer.price,guess,sensitivity) : [];
  return <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3" aria-label="第 7 天估算">
    <h4 className="text-sm font-semibold text-slate-100">手动设置挂牌价与浮动幅度</h4>
    <p className="text-[11px] leading-5 text-slate-400">假设今天按所选平台报价买入（{offer?.platform ?? "Skinport"}），成本固定。基准默认用当前 Steam 最低挂牌价；下表是敏感性估算，不是行情预测，也不保证成交。</p>
    {!valid ? <p className="text-xs text-amber-300">先取得两边有效的报价，再计算第 7 天折扣。</p> : <>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11px] text-slate-300">第 7 天基准挂牌价 ({currency})
          <input type="number" min=".01" step=".01" className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
            placeholder={steam?.lowest_price?.toFixed(2)} value={base} onChange={e=>setBase(e.target.value)}/>
        </label>
        <label className="text-[11px] text-slate-300">上下浮动幅度 (%)
          <input type="number" min="0" max="100" step="1" className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
            value={swing} onChange={e=>setSwing(e.target.value)}/>
        </label>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {!!median && median>0 && <button className="text-xs text-sky-300 underline" onClick={()=>setBase(median.toFixed(2))}>采用 Steam 成交中位价</button>}
        {!!base && <button className="text-xs text-slate-300 underline" onClick={()=>setBase("")}>恢复当前挂牌价</button>}
      </div>
      {estimates.length ? <table aria-label="第 7 天情景估算表" className="w-full text-right text-xs tabular-nums">
        <thead className="text-slate-400"><tr><th className="text-left font-normal">情景</th><th className="font-normal">挂牌价</th><th className="font-normal">钱包到账</th><th className="font-normal">挂刀折扣</th></tr></thead>
        <tbody>{estimates.map(x=><tr key={x.key} className={x.key==="base" ? "border-t border-slate-800 text-sky-200" : "border-t border-slate-800 text-slate-300"}>
          <th className="py-2 text-left font-medium">{x.name}</th><td>{money(x.sale)}</td><td>{x.net>0?money(x.net):"—"}</td><td>{x.ratio!==null ? (x.ratio*10).toFixed(2)+" 折":"—"}</td>
        </tr>)}</tbody>
      </table> : <p className="text-xs text-amber-300">请输入有效挂牌价，波动幅度须在 0% 到 100% 之间。</p>}
      <p className="text-[11px] text-slate-400">当前买入成本 {money(offer!.price)} · 不含支付、换汇附加费用。</p>
    </>}
  </section>;
}

export function MarketDetail({row, currency, now, close, closeButton, busy, refresh, trial, history, historyBusy, historyError, loadHistory, samples, domestic, domesticEffective, onDomesticSave, choice, bidEnabled, bidBusy, bidMessage, openChart}: {
  row:MarketRow; currency:CurrencyCode; now:number; close:()=>void; closeButton:Ref<HTMLButtonElement>;
  busy:boolean; refresh:()=>void; trial:()=>void; history:SalesHistory|null; historyBusy:boolean; historyError:string; loadHistory:()=>void; samples:MarketSample[];
  domestic:DomesticPrices|undefined; domesticEffective:DomesticPrices|undefined; onDomesticSave:(offer:Offer)=>void; choice:PlatformChoice;
  openChart?:()=>void; bidEnabled:boolean; bidBusy:boolean; bidMessage:string;
}) {
  const {name,label,pair,ratio}=row;
  const {steam,offer}=pair;
  const detailTime=Math.max(now,Date.now());
  const buyState=buyFreshness(offer,detailTime);
  const listState=listingFreshness(pair,detailTime);

  const [recent,setRecent]=useState<{name:string;currency:CurrencyCode;quote:MarketPriceResult|null;error:string}|null>(null);
  const [recentBusy,setRecentBusy]=useState(false);
  const recentForItem=recent?.name===name&&recent.currency===currency?recent:null;
  const reference=recentSteamMedian(recentForItem ? recentForItem.quote??undefined
    : pair.steamProvider==="CSQAQ"?undefined:steam,name,currency,detailTime,
    buyState==="fresh"&&!pair.skinportError?offer?.price??null:null);
  async function readRecent(){
    if(recentBusy)return;
    setRecentBusy(true);
    try{
      const quote=await fetchSteamMarketPrice(730,name,currency,true);
      setRecent({name,currency,quote,error:""});
    }catch(e){setRecent({name,currency,quote:null,error:String(e)});}
    finally{setRecentBusy(false);}
  }
  const valid=Number.isFinite(ratio);
  const estimates=saleEstimates(pair,currency,detailTime);
  const usableBid=currentBid(pair.bid,currency,detailTime);
  const money=(n:number)=>formatMoney(n,currency);
  const summary=history?.entries[name];
  const skinportLink="https://skinport.com/market?cat=Container&item="+encodeURIComponent(name);
  const steamLink="https://steamcommunity.com/market/listings/730/"+encodeURIComponent(name);
  const stamp=(value:string|null|undefined)=>value&&Number.isFinite(Date.parse(value))?fmtTime(value):"—";
  return <aside id="market-detail" aria-labelledby="market-detail-title" className="min-w-0 space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-3.5 min-[1320px]:order-2 min-[1320px]:self-start">
    <header className="flex items-start justify-between gap-2">
      <div><h3 id="market-detail-title" className="font-semibold text-slate-100">{label} · 行情详情</h3>
        <p className="mt-1 break-words text-xs text-slate-400">{name} · {currency}</p></div>
      <button ref={closeButton} autoFocus aria-label="关闭行情详情" onClick={close}
        className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-200">关闭</button>
    </header>
    <div className="grid grid-cols-[minmax(84px,29%)_minmax(0,1fr)] items-center gap-3">
      <ItemPicture name={label} source={itemArt(name,row.imageUrl)} compact/>
      <div className="min-w-0">
        <p className="text-xs text-slate-400">买入价 · {choice==="Skinport"?"Skinport":offer?.platform??choice}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-100">{offer?money(offer.price):"—"}</p>
        {offer&&<p className={"mt-1 text-[11px] "+(buyState==="fresh"?"text-slate-400":"text-amber-300")}>
          {buyState!=="fresh" ? freshnessLabels[buyState] : (offer.manual?"手录":"报价")+" "+stamp(offer.provider==="CSQAQ"?offer.sourceAt:offer.fetched)}
          {offer.quantity!=null?" · 在售 "+z(offer.quantity):""}
        </p>}
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-sky-300">
          <a href={steamLink} rel="noreferrer" target="_blank" className="underline">Steam 市场 ↗</a>
          {choice==="Skinport"&&<a href={skinportLink} rel="noreferrer" target="_blank" className="underline">Skinport ↗</a>}
        </div>
      </div>
    </div>
    <div className="flex flex-wrap gap-2">
      <button onClick={trial} className="rounded bg-emerald-400 px-3 py-2 text-xs font-semibold text-emerald-950">{valid?"带报价去试算":"手填试算"}</button>
      <button disabled={busy||bidBusy} onClick={refresh} className="rounded border border-slate-700 px-3 py-2 text-xs disabled:opacity-50">{busy?"查询中…":"刷新此饰品"}</button>
      {openChart&&<button onClick={openChart} className="rounded border border-sky-700 bg-sky-950 px-3 py-2 text-xs font-semibold text-sky-100">打开单品历史图</button>}
    </div>
    {(pair.error||pair.skinportError)&&<p className="break-words text-xs text-amber-300">{[pair.error,pair.skinportError].filter(Boolean).join(" · ")}</p>}
    <section className="rounded-lg border border-slate-800 bg-slate-950/35 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-100">Steam 卖出报价与成交参考</h4>
        {listState==="fresh"&&steam?.volume!=null&&<span className="text-xs text-slate-400">日成交 {z(steam.volume)}</span>}
      </div>
      <table aria-label="Steam 挂牌和最高求购对比" className="w-full text-right text-xs tabular-nums">
        <thead className="text-slate-400"><tr><th className="text-left font-normal">方式</th><th className="font-normal">卖出价</th><th className="font-normal">钱包到账</th><th className="font-normal">折扣</th></tr></thead>
        <tbody>{([
          ["Steam 挂牌",estimates.list,steam?.lowest_price,listState],
          ["最高求购",estimates.bid,pair.bid?.price,pair.bid?providerFreshness(pair.bid.fetched_at,pair.bid.source_at,detailTime):"missing"],
        ] as const).map(([route,e,raw,state])=><tr key={route} className="border-t border-slate-800">
          <th className="py-2 text-left font-normal">{route}</th>
          <td>{e?money(e.price):raw?<span className="text-slate-400" title={state==="missing"?"暂无报价":freshnessLabels[state]}>参考 {money(raw)}</span>:"—"}</td>
          <td>{e?money(e.net):"—"}</td>
          <td className={e?.ratio!=null?"font-semibold text-sky-200":""}>{e?.ratio!=null?(e.ratio*10).toFixed(2)+" 折":"—"}</td>
        </tr>)}
          <tr className="border-t border-dashed border-slate-700" aria-label="近期成交中位价参考">
            <th className="py-1.5 text-left font-normal">Steam 近期成交中位（参考）</th>
            <td>{reference?money(reference.price):"—"}</td>
            <td>{reference?money(reference.net):"—"}</td>
            <td>{reference?.ratio!=null?(reference.ratio*10).toFixed(2)+" 折":"—"}</td>
          </tr>
        </tbody>
      </table>
      {bidMessage&&<p role="status" className="text-xs text-amber-300">{bidMessage}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        {usableBid?.quantity!=null&&<span>求购 {z(usableBid.quantity)} 件</span>}
        <button onClick={()=>{void readRecent();}} disabled={recentBusy} className="text-sky-300 underline disabled:opacity-50">
          {recentBusy?"正在查询…":"查 Steam 近期成交"}
        </button>
        {reference?<span>同步 {stamp(reference.fetched)}</span>:recentForItem&&!recentBusy&&!recentForItem.error?<span>暂无近期成交中位价</span>:null}
      </div>
      {!!recentForItem?.error&&<p role="status" className="text-xs text-amber-300">{recentForItem.error}</p>}
    </section>
    {currency==="CNY"&&<DomesticQuoteInputs key={name} quotes={domestic} effective={domesticEffective} now={detailTime} onSave={onDomesticSave}/>}
    <Fragment key={"estimates:" + JSON.stringify([name,currency,offer?.platform??choice])}>
      {currency==="CNY"&&<Suspense fallback={<p className="text-xs text-slate-400">正在加载预测工具…</p>}>
        <WeekForecastCard name={name} enabled={bidEnabled} now={now}
          cost={offer&&!pair.skinportError&&buyState==="fresh"?offer.price:null}
          costSource={offer?.platform??"所选平台"}/>
      </Suspense>}
      <details className="rounded-lg border border-slate-800">
        <summary className="cursor-pointer px-3 py-2 text-xs text-slate-300">手动情景试算（非预测）</summary>
        <WeekEstimate row={row} currency={currency}/>
      </details>
      {currency==="CNY"&&<Suspense fallback={<p className="text-xs text-slate-400">正在加载风险分析…</p>}>
        <MarketRiskReadout name={name} enabled={bidEnabled}/>
      </Suspense>}
      <MarketChart samples={samples} now={now} currency={currency}
        platform={offer?.platform??(choice==="国内最低"?"国内":choice)}/>
    </Fragment>
    {choice==="Skinport"&&<section className="space-y-2 rounded-lg border border-slate-800 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-slate-100">Skinport 成交摘要</h4>
        <button disabled={historyBusy} onClick={loadHistory} className="text-xs text-sky-300 underline disabled:opacity-50">{historyBusy?"正在查询…":history?"更新成交摘要":"查看成交摘要"}</button>
      </div>
      {!!historyError&&<p className="break-words text-xs text-amber-300">{historyError}</p>}
      {summary ? <table aria-label="Skinport 历史成交摘要" className="w-full text-right text-xs">
        <thead><tr className="text-slate-400"><th className="text-left font-normal">时间段</th><th className="font-normal">成交中位价</th><th className="font-normal">成交量</th></tr></thead>
        <tbody>{periods.map(([key,caption])=><tr key={key} className="border-t border-slate-800">
          <th className="py-1.5 text-left font-normal">{caption}</th>
          <td>{summary[key]?.median?money(summary[key]!.median!):"—"}</td>
          <td>{summary[key]?.volume!=null?z(summary[key]!.volume!):"—"}</td>
        </tr>)}</tbody>
      </table> : history ? <p className="text-xs text-slate-400">该饰品暂无成交摘要。</p> : null}
      <p className="text-[11px] text-slate-400">{history?"获取于 "+fmtTime(history.fetched_at)+" · ":""}这里是三个时间段的汇总，不是逐日走势。</p>
    </section>}
  </aside>;
}
