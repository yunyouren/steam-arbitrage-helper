import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { csqaqChart, matchesHistoryCurrency, fetchSteamOfficialHistory } from "../utils/tauriBridge";
import { chartVenues, nearestTime, pathFor, reduceForPlot, type ChartDays, type ChartMetric,
  type ChartPlatform, type ChartSeries } from "../utils/csqaqHistory";
import { formatMoney } from "../utils/steamFee";

const ranges: ChartDays[] = [7,30,90,180];
const platforms: ChartPlatform[] = [1,2,3];
const modes: [ChartMetric,string][] = [["sell_price","挂牌价"],["buy_price","求购价"],["turnover_number","Steam 日成交"]];
const option = "rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 aria-pressed:border-sky-500/60 aria-pressed:bg-sky-950 aria-pressed:text-sky-100";
const L=79, R=744, T=17, B=202;
const date = new Intl.DateTimeFormat("zh-CN",{month:"2-digit",day:"2-digit",timeZone:"Asia/Shanghai"});
const time = new Intl.DateTimeFormat("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"Asia/Shanghai"});

export function CsqaqHistory({name,label,enabled,close,openSettings}: {name:string;label:string;enabled:boolean;close:()=>void;openSettings:()=>void}) {
  const titleId = useId();
  const helpId = useId();
  const [days,setDays] = useState<ChartDays>(30);
  const [metric,setMetric] = useState<ChartMetric>("sell_price");
  const [choices,setChoices] = useState<ChartPlatform[]>([1,2,3]);
  const [zoom,setZoom] = useState<[number,number]|null>(null);
  const [focus,setFocus] = useState<number|null>(null);
  const [retry,setRetry] = useState(0);
  const [busy,setBusy] = useState(false);
  const [results,setResults] = useState<Record<number,ChartSeries>>({});
  const [errors,setErrors] = useState<Record<number,string>>({});
  const dragOrigin = useRef<number|null>(null);
  const [selection,setSelection] = useState<[number,number]|null>(null);
  const display = (value:number) => metric==="turnover_number" ? value.toLocaleString("zh-CN") + " 件" : formatMoney(value,"CNY");

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const timer = setTimeout(async () => {
      setBusy(true);
      setErrors({});
      setResults({});
      for (const platform of metric === "turnover_number" ? [3 as const] : choices) {
        if (!active) break;
        try {
          const series = await csqaqChart(name,platform,metric,days);
          if (series.name !== name || series.platform !== platform || series.metric !== metric || series.days !== days)
            throw new Error("返回的图表与当前选择不匹配");
          let finalSeries = series;
          if (platform === 3 && (metric === "sell_price" || metric === "turnover_number")) {
            const latestTs = series.points.reduce((mx, p) => p.value !== null ? Math.max(mx, p.at) : mx, 0);
            if (Date.now() - latestTs > 3 * 86_400_000) {
              try {
                const official = await fetchSteamOfficialHistory(730, name, days);
                const pts = metric === "turnover_number" ? official.volume_points : official.price_points;
                if (pts.length > 0 && (metric === "turnover_number" || matchesHistoryCurrency(official,"CNY"))) finalSeries = { ...series, points: pts };
              } catch {
                // Keep CSQAQ points if Steam session is not connected
              }
            }
          }
          if (active) setResults(old => ({...old,[platform]:finalSeries}));
        } catch (err) { if (active) setErrors(old => ({...old,[platform]:String(err)})); }
      }
      if (active) setBusy(false);
    },150);
    return () => { active=false; clearTimeout(timer); };
  },[name,enabled,days,metric,choices,retry]);

  const model = useMemo(() => {
    const selected = metric === "turnover_number" ? [3 as const] : choices;
    const samples = selected.flatMap(platform => {
      const series = results[platform];
      if (!series || series.metric !== metric || series.days !== days || series.name !== name) return [];
      const points = zoom ? series.points.filter(p => p.at >= zoom[0] && p.at <= zoom[1]) : series.points;
      const valid = points.filter(p => p.value !== null);
      return [{platform, points, valid, ts:valid.map(p=>p.at)}];
    });
    const stamps = [...new Set(samples.flatMap(line=>line.ts))].sort((a,b)=>a-b);
    if (!stamps.length) return null;
    const earliest = stamps[0], latest = stamps[stamps.length-1];
    let min = Infinity, max = -Infinity;
    for (const line of samples) for (const p of line.valid) {
      min = Math.min(min,p.value!); max = Math.max(max,p.value!);
    }
    const pad = Math.max((max-min)*.08,max*.003,.01);
    const low = metric==="turnover_number" ? 0 : Math.max(0,min-pad);
    const high = metric==="turnover_number" ? Math.max(1,Math.ceil(max*1.08)) : max+pad;
    const span = Math.max(1,latest-earliest);
    const x = (at:number) => earliest===latest ? (L+R)/2 : L+(at-earliest)/span*(R-L);
    const y = (n:number) => B-(n-low)/Math.max(.001,high-low)*(B-T);
    return { stamps, earliest, latest, low, high, span, x, y,
      lines: samples.map(line => {
        const plotted = reduceForPlot(line.points);
        return { ...line, plotted, path: pathFor(plotted,x,y) };
      }),
    };
  },[results,choices,metric,days,name,zoom]);

  const reset = () => { setZoom(null); setFocus(null); setSelection(null); dragOrigin.current=null; };
  const setChoice = (venue: ChartPlatform) => {
    if (choices.length===1 && choices.includes(venue)) return;
    reset();
    setChoices(old => old.includes(venue) ? old.filter(p => p!==venue) : [...old,venue].sort((a,b)=>a-b));
  };
  const index = model && focus!==null ? nearestTime(model.stamps,focus) : Math.max(0,(model?.stamps.length ?? 1)-1);
  const active = model?.stamps[index];
  const atPointer = (e:PointerEvent<SVGSVGElement>) => {
    const box=e.currentTarget.getBoundingClientRect();
    const part=Math.max(0,Math.min(1,((e.clientX-box.left)/Math.max(box.width,1)*760-L)/(R-L)));
    return model ? model.earliest+part*model.span : 0;
  };
  const failed = Object.entries(errors).filter(([id]) => metric==="turnover_number" ? id==="3" : choices.includes(Number(id) as ChartPlatform));
  return <section aria-labelledby={titleId} className="min-w-0 space-y-3 rounded-xl border border-slate-700 bg-slate-900 p-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 id={titleId} className="font-semibold text-slate-100">单品历史走势 · {label}</h3>
        <p className="mt-1 text-xs text-slate-400">CSQAQ 历史数据 · 人民币 · 北京时间</p></div>
      <button onClick={close} className={option} aria-label="关闭单品历史图">关闭图表</button>
    </div>
    {!enabled ? <p className="rounded-md border border-amber-700/50 p-3 text-sm text-amber-100">
      在设置中启用 CSQAQ 后可查看历史。本地采样仍可在饰品详情查看。
      <button className="ml-2 text-sky-300 underline" aria-haspopup="dialog" onClick={openSettings}>去设置</button>
    </p> : <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="历史指标" className="flex flex-wrap gap-1.5">
          {modes.map(([key,label])=><button key={key} className={option} aria-pressed={metric===key}
            onClick={()=>{if(key!==metric){reset();setMetric(key)}}}>{label}</button>)}
        </div>
        <div role="group" aria-label="历史时间范围" className="flex flex-wrap gap-1.5">
          {ranges.map(range=><button key={range} className={option} aria-pressed={days===range}
            onClick={()=>{if(range!==days){reset();setDays(range)}}}>{range} 天</button>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {metric!=="turnover_number" && platforms.map(p=><button key={p} className={option} aria-pressed={choices.includes(p)} onClick={()=>setChoice(p)}>
          <span aria-hidden="true" style={{color:chartVenues[p].color}}>● </span>{chartVenues[p].label}</button>)}
        {zoom&&<button className={option} onClick={reset}>重置缩放</button>}
        {busy&&<span role="status" className="ml-auto text-xs text-sky-300">正在读取历史…</span>}
      </div>
      {failed.length>0&&<div role="status" className="rounded-md border border-amber-700/40 p-2 text-xs text-amber-200">
        {failed.map(([id,message])=><p key={id}>{chartVenues[Number(id) as ChartPlatform].label}：{message}</p>)}
        <button className="mt-1 underline" disabled={busy} onClick={()=>setRetry(n=>n+1)}>重试历史查询</button>
      </div>}
      {model && active!==undefined ? <>
        <div className="rounded-lg border border-slate-800 bg-slate-950 px-2 pt-2">
          <svg aria-label="CSQAQ 单品历史图" aria-describedby={helpId} tabIndex={0}
            viewBox="0 0 760 230" preserveAspectRatio="none" className="h-64 w-full touch-pan-y outline-offset-2 outline-sky-500"
            onKeyDown={e=>{
              if (e.key==="Escape" && zoom) { e.preventDefault(); reset(); }
              if(e.key!=="ArrowLeft"&&e.key!=="ArrowRight") return;
              e.preventDefault();
              setFocus(model.stamps[Math.min(model.stamps.length-1,Math.max(0,index+(e.key==="ArrowLeft" ? -1 : 1)))]);
            }}
            onPointerDown={e=>{
              if (e.pointerType!=="mouse" || e.button!==0) return;
              const point=atPointer(e); dragOrigin.current=point; setSelection([point,point]);
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={e=>{
              const point=atPointer(e);
              setFocus(model.stamps[nearestTime(model.stamps,point)]);
              if (dragOrigin.current!==null) setSelection([dragOrigin.current,point]);
            }}
            onPointerUp={e=>{
              const start=dragOrigin.current, end=atPointer(e);
              if (start!==null && Math.abs(end-start)>.035*model.span) {
                const lo=Math.min(start,end), hi=Math.max(start,end);
                if(model.stamps.filter(t=>t>=lo&&t<=hi).length>=2){setZoom([lo,hi]);setFocus(null);}
              }
              dragOrigin.current=null;setSelection(null);
            }}
            onPointerCancel={()=>{dragOrigin.current=null;setSelection(null);}}>
            {[0,.25,.5,.75,1].map(q=>{
              const value=model.low+(model.high-model.low)*q,y=model.y(value);
              return <g key={q}><line x1={L} x2={R} y1={y} y2={y} stroke="#243248"/>
                <text x={L-7} y={y+4} textAnchor="end" fill="#a7b5ca" fontSize="11">
                  {metric==="turnover_number" ? Math.round(value).toLocaleString("zh-CN") : value.toLocaleString("zh-CN",{maximumFractionDigits:2})}</text></g>;
            })}
            {selection&&<rect x={model.x(Math.min(...selection))} y={T} width={Math.abs(model.x(selection[1])-model.x(selection[0]))} height={B-T} fill="#38bdf8" opacity=".18"/>}
            {model.lines.map(line=><g key={line.platform} data-history-series={line.platform}>
              {metric==="turnover_number"
                ? line.plotted.filter(p=>p.value!==null).map(p=><rect key={p.at} x={model.x(p.at)-2} y={model.y(p.value!)}
                  width={4} height={B-model.y(p.value!)} fill={chartVenues[line.platform].color} opacity=".8"/>)
                : <path d={line.path} fill="none" stroke={chartVenues[line.platform].color}
                    strokeWidth="1.8" vectorEffect="non-scaling-stroke"/>}
              {line.valid.length===1&&<circle cx={model.x(line.valid[0].at)} cy={model.y(line.valid[0].value!)} r="3" fill={chartVenues[line.platform].color}/>}
              {line.valid.filter(point=>point.at===active).map(p=><circle key={p.at} cx={model.x(p.at)} cy={model.y(p.value!)} r="3.5" fill={chartVenues[line.platform].color}/>)}
            </g>)}
            <line x1={model.x(active)} x2={model.x(active)} y1={T} y2={B} stroke="#718096" strokeDasharray="3 4"/>
            {(model.earliest===model.latest?[model.earliest]:[model.earliest,model.earliest+model.span/2,model.latest]).map((t,i,a)=>
              <text key={t} x={model.x(t)} y="221" textAnchor={a.length===1||i===1?"middle":i===0?"start":"end"} fill="#a7b5ca" fontSize="11">{date.format(t)}</text>)}
          </svg>
        </div>
        <div className="grid gap-2 sm:grid-cols-3" aria-label="当前光标数据">
          {model.lines.map(line=>{
            const first=line.valid[0], end=line.valid[line.valid.length-1];
            const nearest = line.valid[nearestTime(line.ts,active)];
            const delta = first?.value && end?.value != null ? (end.value-first.value)/first.value*100 : null;
            return <div key={line.platform} className="min-w-0 rounded-md border border-slate-800 p-2.5 tabular-nums">
              <p className="text-xs font-medium" style={{color:chartVenues[line.platform].color}}>{chartVenues[line.platform].label}</p>
              <p className="mt-0.5 font-semibold text-slate-100">{nearest?.value!=null?display(nearest.value):"无数据"}</p>
              {nearest&&<p className="text-[11px] text-slate-400">{time.format(nearest.at)}{nearest.at===active?"":" · 最近采样"}{nearest.quantity!=null?" · 在售 "+nearest.quantity:""}</p>}
              {metric!=="turnover_number"&&delta!==null&&line.valid.length>1&&<p className="mt-1 text-[11px] text-slate-400">区间首尾 {delta>0?"+":""}{delta.toFixed(2)}%</p>}
            </div>;
          })}
        </div>
      </> : !busy && <p className="rounded-md border border-dashed border-slate-700 p-3 text-xs text-slate-400">所选平台和时间范围内暂无有效历史数据。</p>}
      <p id={helpId} className="text-[11px] text-slate-400">移动鼠标或按左右键读数，拖选区间放大。缺失值不当作 0；挂牌与求购是报价，不是逐笔成交。当前图表不用于预测或交易。</p>
    </>}
  </section>;
}
