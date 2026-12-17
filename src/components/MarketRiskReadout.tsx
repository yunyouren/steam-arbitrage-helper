import { useEffect, useState } from "react";
import { csqaqChart } from "../utils/tauriBridge";
import { analyseMarketRisk, type QuoteRisk } from "../utils/marketRisk";
import { dayLabel } from "../utils/weekForecast";

const pct=(value:number|null)=>value===null?"—":(value*100).toFixed(1)+"%";

export function MarketRiskReadout({name,enabled}: {name:string;enabled:boolean}) {
  const [request,setRequest]=useState(0);
  const [busy,setBusy]=useState(false);
  const [risk,setRisk]=useState<QuoteRisk|null>(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!enabled||!request)return;
    let active=true;
    void csqaqChart(name,3,"sell_price",30).then(series=>{
      if(!active)return;
      if(series.name!==name||series.metric!=="sell_price"||series.platform!==3||series.days!==30)
        throw new Error("返回的历史报价与当前饰品不匹配");
      setRisk(analyseMarketRisk(series.points,Date.now()));
    }).catch(err=>{if(active)setError(String(err));}).finally(()=>{if(active)setBusy(false);});
    return ()=>{active=false;};
  },[name,enabled,request]);
  return <section aria-label="近期风险分析" className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/35 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold text-slate-100">近期风险分析</h4>
      <button disabled={!enabled||busy} className="text-xs text-sky-300 underline disabled:opacity-50" onClick={()=>{
        setBusy(true);setError("");setRisk(null);setRequest(n=>n+1);
      }}>{busy?"读取历史中…":risk?"重新分析":"分析近 30 天风险"}</button>
    </div>
    {!enabled ? <p className="text-xs text-slate-400">启用 CSQAQ 后可按需分析 Steam 历史挂牌。</p> : <>
      {error&&<p role="status" className="text-xs text-amber-300">未能分析：{error}</p>}
      {risk&&<>
        <p className="text-[11px] text-slate-400">有效 {risk.samples} 天{risk.anchorDay===null?"":" · 最新完整报价日 "+dayLabel(risk.anchorDay)}</p>
        <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
          <div><dt className="text-slate-400">7 天涨跌</dt><dd>{pct(risk.sevenDayChange)}</dd></div>
          <div><dt className="text-slate-400">典型日波动</dt><dd>{pct(risk.dailyMove)}</dd></div>
          <div><dt className="text-slate-400">30 天最大回撤</dt><dd>{pct(risk.drawdown)}</dd></div>
        </dl>
        {risk.labels.map(({title,reason})=><p key={title} className="text-xs text-slate-400"><strong className="text-amber-200">{title}</strong>：{reason}</p>)}
      </>}
      <p className="text-[11px] text-slate-400">基于近 30 天 Steam 挂牌走势。</p>
    </>}
  </section>;
}
