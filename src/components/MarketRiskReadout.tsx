import type { QuoteRisk } from "../utils/marketRisk";
import { dayLabel } from "../utils/weekForecast";

const pct=(value:number|null)=>value===null?"—":(value*100).toFixed(1)+"%";

export function MarketRiskReadout({risk}: {risk: QuoteRisk}) {
  return <details className="space-y-2 rounded-md bg-slate-900 p-2 text-xs" aria-label="近期风险分析">
    <summary className="cursor-pointer text-slate-300">近期挂牌风险
      {risk.labels.map(({title}) => <span key={title} className="ml-2 text-amber-200">{title}</span>)}
    </summary>
        <p className="text-[11px] text-slate-400">有效 {risk.samples} 天{risk.anchorDay===null?"":" · 最新完整报价日 "+dayLabel(risk.anchorDay)}</p>
        <dl className="grid grid-cols-3 gap-2 text-xs tabular-nums">
          <div><dt className="text-slate-400">7 天涨跌</dt><dd>{pct(risk.sevenDayChange)}</dd></div>
          <div><dt className="text-slate-400">典型日波动</dt><dd>{pct(risk.dailyMove)}</dd></div>
          <div><dt className="text-slate-400">30 天最大回撤</dt><dd>{pct(risk.drawdown)}</dd></div>
        </dl>
        {risk.labels.map(({title,reason})=><p key={title} className="text-xs text-slate-400"><strong className="text-amber-200">{title}</strong>：{reason}</p>)}
    <p className="text-[11px] text-slate-400">基于近 30 天 Steam 挂牌走势。</p>
  </details>;
}
