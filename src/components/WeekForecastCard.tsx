import { analyseMarketRisk, type QuoteRisk } from "../utils/marketRisk";
import { MarketRiskReadout } from "./MarketRiskReadout";
import { useEffect, useMemo, useState } from "react";
import { beijingDay, DAY_MS, dayLabel, forecastWeek, type ForecastResult, type WeekHistory, type WeekModel, type WeekRoute } from "../utils/weekForecast";
import { csqaqChart, matchesHistoryCurrency, fetchSteamOfficialHistory, logoutSteamSession, openSteamLoginWindow, steamHistoryStatus, type SteamHistoryStatus } from "../utils/tauriBridge";
import { calcFromBuyerPrice, formatMoney } from "../utils/steamFee";

const source = {
  listing: ["sell_price", "Steam 挂牌"],
  bid: ["buy_price", "Steam 最高求购"],
  volume: ["turnover_number", "Steam 日成交量"],
} as const;
const labels: Record<WeekModel,string> = {
  flat:"持平基线",
  trend:"价格趋势",
  volume:"成交量加权趋势",
  orderBook:"盘口联动趋势",
};
const money = (v:number) => formatMoney(v,"CNY");
const rate = (v:number) => (v*10).toFixed(2) + " 折";

function RouteForecast({title,result,cost}: {
  title:string;result:ForecastResult;cost:number|null;
}) {
  if (!result.forecast) return <div className="rounded-md border border-slate-800 p-2.5" aria-label={title+"预测"}>
    <h5 className="text-sm font-semibold text-slate-200">{title}</h5>
    <p className="mt-1 text-xs text-amber-200">数据不足：{result.reason}</p>
  </div>;
  const f = result.forecast;
  const net=(price:number)=>calcFromBuyerPrice(price,.1).sellerReceives;
  const proceeds=net(f.price), netLow=net(f.low), netHigh=net(f.high);
  const ratio=cost!==null && proceeds>0 ? cost/proceeds : null;
  const ratioRange=cost!==null && netLow>0 && netHigh>0 ? rate(cost/netHigh)+" 至 "+rate(cost/netLow) : null;
  const change = (f.price / f.anchorPrice - 1) * 100;
  return <div className="rounded-lg border border-slate-700/70 bg-slate-900/60 p-3 tabular-nums" aria-label={title+"预测"}>
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h5 className="text-sm font-semibold text-slate-200">{title}</h5>
    </div>
    <dl className="mt-2 grid grid-cols-2 gap-2">
      <div><dt className="text-[11px] text-slate-400">预测价</dt><dd className="text-base font-semibold text-slate-100">{money(f.price)}
        <span className="ml-2 text-xs font-normal text-slate-300">{change>0?"+":""}{change.toFixed(1)}%</span></dd></div>
      <div><dt className="text-[11px] text-slate-400">参考区间</dt><dd className="text-sm text-slate-200">{money(f.low)} 至 {money(f.high)}</dd></div>
      <div><dt className="text-[11px] text-slate-400">预计钱包到账</dt><dd className="text-sm text-slate-200">{proceeds>0?money(proceeds):"—"}</dd></div>
      <div><dt className="text-[11px] text-slate-400">挂刀折扣</dt><dd className="text-sm text-emerald-300">{ratio!==null?rate(ratio):"—"}</dd></div>
    </dl>
    {ratioRange&&<p className="mt-1 text-[11px] text-emerald-200/80">参考折扣 {ratioRange}</p>}
    {f.testedMae>f.baselineMae&&<p className="text-xs text-amber-300">留出期误差高于持平基线</p>}
    <details className="mt-1 text-[11px] text-slate-400">
      <summary className="cursor-pointer text-sky-300">样本和模型说明</summary>
      <p className="mt-1">{labels[f.model]} · 基准 {dayLabel(f.anchorDay)} · {money(f.anchorPrice)}。留出回测 {f.holdoutCases} 组，平均绝对误差 {money(f.testedMae)}（持平基线 {money(f.baselineMae)}），区间命中 {f.covered}/{f.holdoutCases}。</p>
      <p className="mt-1">近 28 天报价 {f.days} 天、成交量 {f.volumeDays} 天、两种报价同时有效 {f.peerDays} 天。{f.medianVolume!==null ? "日成交量中位数 "+f.medianVolume.toLocaleString("zh-CN")+" 件。" : "无可靠日成交量。"} 先用 {f.selectionCases} 组选模型，再用 {f.calibrationCases-f.selectionCases} 组验证是否退回持平。前两段用于估算区间，最后 {f.holdoutCases} 组仅评估误差和命中率。留出期缺少辅助数据时按持平估算。命中率不代表未来概率。</p>
      {f.fallback&&<p className="mt-1">{labels[f.candidate]}没有在验证期胜过持平，所以退回持平基线，避免把不稳定的趋势外推。</p>}
      {!f.fallback&&f.model==="flat"&&<p className="mt-1">历史上趋势模型没有明显胜过持平，故采用持平基线；区间仍来自历史误差。</p>}
      {f.model==="orderBook"&&<p className="mt-1">结合挂牌与最高求购的趋势及两者价差；成交量足够时提高高成交日的权重。</p>}
    </details>
  </div>;
}

export function WeekForecastCard({name,enabled,now,cost,costSource}: {
  name:string;enabled:boolean;now:number;cost:number|null;costSource:string;
}) {
  const [requested,setRequested] = useState(0);
  const [pending,setPending] = useState("");
  const [errors,setErrors] = useState<string[]>([]);
  const [risk,setRisk] = useState<QuoteRisk|null>(null);
  const [data,setData] = useState<WeekHistory|null>(null);
  const [steamSourceUsed,setSteamSourceUsed] = useState<string|null>(null);
  const [steamStatus,setSteamStatus] = useState<SteamHistoryStatus|null>(null);

  const refreshSteamStatus = () => {
    steamHistoryStatus().then(setSteamStatus).catch(() => {});
  };

  useEffect(() => {
    refreshSteamStatus();
  }, []);

  useEffect(()=>{
    if ((!enabled && !steamStatus?.active_source) || !requested) return;
    let active=true;
    const timer=setTimeout(async ()=>{
      setErrors([]);
      setData(null);
      setSteamSourceUsed(null);
      const history: WeekHistory = {listing:[],bid:[],volume:[]};
      const warnings:string[]=[];
      if (enabled) {
        for (const route of ["listing","bid","volume"] as const) {
          const [metric,label]=source[route];
          if (!active) return;
          setPending(label);
          try {
            const series = await csqaqChart(name,3,metric,180);
            if (series.name!==name || series.platform!==3 || series.days!==180 || series.metric!==metric)
              throw new Error("历史数据与当前饰品不匹配");
            history[route] = series.points;
          } catch (err) {
            warnings.push(label+"："+String(err));
          }
        }
      }

      // Official transaction prices cannot be treated as listing samples.
      if (!active) return;
      const listingRisk = history.listing.length ? analyseMarketRisk(history.listing, Date.now()) : null;
      const todayDay = beijingDay(Date.now());
      const latestListingDay = history.listing.reduce((mx, p) => p.value && p.value > 0 ? Math.max(mx, beijingDay(p.at)) : mx, -1);
      const needsOfficialSteam = !enabled || latestListingDay < todayDay - 3;

      if (needsOfficialSteam && active) {
        setPending("Steam 官方历史");
        try {
          const official = await fetchSteamOfficialHistory(730, name, 180);
          if (!matchesHistoryCurrency(official,"CNY")) {
            warnings.push("官方历史币种不符或未知，未用于人民币预测。");
          } else if (active && official.price_points.length > 0) {
            history.listing = official.price_points;
            if (official.volume_points.length > 0) {
              history.volume = official.volume_points;
            }
            setSteamSourceUsed(
              official.source === "steam_webview" ? "内置扫码登录" : "Steam 客户端直连"
            );
            refreshSteamStatus();
          }
        } catch (err) {
          if (!enabled) warnings.push(String(err));
        }
      }

      if (!active) return;
      setRisk(listingRisk);
      setData(history); setErrors(warnings); setPending("");
    },0);
    return ()=> { active=false; clearTimeout(timer); };
  },[name,enabled,requested]);

  const canRun = enabled || Boolean(steamStatus?.active_source);
  const today = beijingDay(now);
  const results = useMemo(() => data ? {
    listing: forecastWeek(steamSourceUsed ? {...data,bid:[]} : data,today*DAY_MS,"listing"),
    bid: forecastWeek(steamSourceUsed ? {...data,listing:[],volume:[]} : data,today*DAY_MS,"bid"),
  } : null,[data,today,steamSourceUsed]);
  const available = results?.listing.forecast ?? results?.bid.forecast;
  const routes: WeekRoute[] = ["listing","bid"];
  return <section aria-label="第 7 天数据预测" className="space-y-2 rounded-lg border border-sky-800/60 bg-slate-950/55 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold text-slate-100">第 7 天价格与折扣预测</h4>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => {
          openSteamLoginWindow().then(() => setTimeout(refreshSteamStatus, 2000)).catch(e => setErrors([String(e)]));
        }} className="rounded border border-slate-700 px-2 py-1.5 text-[11px] text-slate-200 hover:border-sky-600">
          {steamStatus?.webview_logged_in ? "切换 Steam 登录" : "扫码登录 Steam"}
        </button>
        {steamStatus?.webview_logged_in && (
          <button type="button" onClick={() => {
            logoutSteamSession().then(refreshSteamStatus).catch(() => {});
          }} className="rounded border border-slate-700 px-2 py-1.5 text-[11px] text-slate-400 hover:text-rose-300">
            退出 Steam
          </button>
        )}
        <button type="button" disabled={!canRun||!!pending} onClick={()=>{
          setPending("历史行情");setRequested(n=>n+1);
        }} className="rounded border border-sky-700 px-2.5 py-1.5 text-xs font-semibold text-sky-200 disabled:opacity-45">
          {pending ? "正在读取…" : results ? "重新计算预测" : "生成第 7 天预测"}
        </button>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
      <span>
        Steam 官方历史：
        {steamStatus?.active_source === "steam_webview" ? (
          <b className="text-emerald-300">已连接（内置扫码）</b>
        ) : steamStatus?.active_source === "steam_client_cef" ? (
          <b className="text-emerald-300">已连接（复用 Steam 客户端）</b>
        ) : (
          <span className="text-slate-400">未连接（扫码登录或在扩展页开启直达即可自动补全断更数据）</span>
        )}
      </span>
      <button type="button" onClick={refreshSteamStatus} className="text-sky-400 hover:underline">刷新登录态</button>
    </div>
    {!canRun ? <p className="text-xs text-slate-400">启用 CSQAQ 令牌，或点击上方「扫码登录 Steam」后，即可用近 180 天 Steam 历史数据预测。</p> : <>
      {!data && !pending && <p className="text-xs text-slate-400">根据近 180 天的 Steam 历史与成交量预测（CSQAQ 断更时自动切用 Steam 官方历史）。</p>}
      {!!pending && <p role="status" className="text-xs text-sky-300">正在读取{pending}…</p>}
      {errors.length>0&&<div role="status" className="text-xs text-amber-200">{errors.map(error=><p key={error}>{error}</p>)}</div>}
      {!pending&&results&&<>
        {available&&<p className="text-xs text-slate-300">
          目标日期 {dayLabel(available.targetDay)}（北京时间，今天 + 7 天）
          {steamSourceUsed && <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-300">已用 Steam 官方历史（{steamSourceUsed}）</span>}
        </p>}
        {risk && <MarketRiskReadout risk={risk}/>}
        {routes.map(key=><RouteForecast key={key} title={key === "listing" && steamSourceUsed ? "Steam 官方成交价" : source[key][1]} result={results[key]} cost={cost}/>)}
        {available&&<p className="text-[11px] text-slate-400">
          {cost!==null ? "折扣以当前 "+costSource+" 买价 "+money(cost)+" 固定试算，未预测买入成本。" : "没有有效的当前买价，暂不计算折扣。"}
          区间来自历史回测误差，不保证落在区间内，也不保证成交。
        </p>}
      </>}
    </>}
  </section>;
}
