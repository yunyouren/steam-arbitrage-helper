import { useId, useState, type PointerEvent } from "react";
import type { CurrencyCode } from "../types";
import { formatMoney } from "../utils/steamFee";
import { nearestSample, samplesInRange, type MarketSample } from "../utils/marketTrend";

const times = [[1,"24 小时"],[7,"7 天"],[30,"30 天"],[0,"全部"]] as const;
const baseSeries = [
  { key:"skinport", label:"买入", color:"#38bdf8" },
  { key:"steam", label:"Steam 挂牌", color:"#c084fc" },
  { key:"net", label:"Steam 净到账", color:"#34d399" },
] as const;
type PriceKey = (typeof baseSeries)[number]["key"];

export function MarketChart({samples, now, currency, platform="Skinport"}: {samples:MarketSample[]; now:number; currency:CurrencyCode;platform?:string}) {
  const series=baseSeries.map(line=>line.key==="skinport"?{...line,label:platform+" 买入"}:line);
  const helpId=useId();
  const [days,setDays]=useState(7);
  const [mode,setMode]=useState<"price"|"ratio">("price");
  const [shown,setShown]=useState<PriceKey[]>(["skinport","steam","net"]);
  const [activeAt,setActiveAt]=useState<number|null>(null);
  const [mark,setMark]=useState(false);
  const [zoom,setZoom]=useState<[number,number]|null>(null);
  const [left,setLeft]=useState<number|null>(null);
  const range=samplesInRange(samples,now,days);
  const points=zoom ? range.filter(p=>p.at>=zoom[0]&&p.at<=zoom[1]) : range;
  const visible=mode==="ratio" ? [{key:"ratio" as const,label:"挂刀折扣",color:"#fb923c"}] : series.filter(x=>shown.includes(x.key));
  const display=(value:number)=>mode==="ratio" ? (value*10).toFixed(2)+" 折" : formatMoney(value,currency);
  const time=(value:number)=>new Date(value).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const lo=points[0]?.at??0, hi=points[points.length-1]?.at??0, spread=Math.max(1,hi-lo);
  const min=Math.min(...points.flatMap(p=>visible.map(line=>p[line.key])));
  const max=Math.max(...points.flatMap(p=>visible.map(line=>p[line.key])));
  const x=(t:number)=>points.length===1 ? 250 : 18+(t-lo)/spread*464;
  const y=(v:number)=>max===min ? 75 : 126-(v-min)/(max-min)*101;
  const idx=points.length && activeAt!==null ? nearestSample(points,activeAt) : Math.max(0,points.length-1);
  const active=points[idx];
  const toggle=(key:PriceKey)=>setShown(old=>old.includes(key) ? old.length===1 ? old : old.filter(n=>n!==key) : [...old,key]);
  const atPointer=(event:PointerEvent<SVGSVGElement>)=>{
    const rect=event.currentTarget.getBoundingClientRect();
    const fraction=Math.max(0,Math.min(1,((event.clientX-rect.left)/Math.max(rect.width,1)*500-18)/464));
    return lo+fraction*spread;
  };
  return <section className="space-y-2" aria-label="本地报价采样">
    <div className="flex flex-wrap items-center gap-2">
      <h4 className="mr-auto text-sm font-semibold text-slate-100">本地报价采样</h4>
      <button aria-pressed={mode==="price"} onClick={()=>setMode("price")} className="rounded border border-slate-700 px-2 py-1 text-xs aria-pressed:bg-sky-950">价格</button>
      <button aria-pressed={mode==="ratio"} onClick={()=>setMode("ratio")} className="rounded border border-slate-700 px-2 py-1 text-xs aria-pressed:bg-orange-950">折扣</button>
    </div>
    <div className="flex flex-wrap gap-1">
      {times.map(([n,label])=><button key={n} aria-pressed={days===n} onClick={()=>{setDays(n);setZoom(null);setActiveAt(null);}}
        className="rounded px-2 py-1 text-xs text-slate-300 border border-slate-800 aria-pressed:text-sky-300 aria-pressed:border-sky-600">{label}</button>)}
      {zoom && <button className="px-2 text-xs text-sky-300 underline" onClick={()=>{setZoom(null);setActiveAt(null);}}>重置缩放</button>}
      <label className="ml-auto flex items-center gap-1 text-xs text-slate-300"><input type="checkbox" checked={mark} onChange={e=>setMark(e.target.checked)}/> 高低点</label>
    </div>
    {mode==="price" && <div className="flex flex-wrap gap-2">{series.map(line=><button key={line.key} aria-pressed={shown.includes(line.key)}
      className="text-xs aria-pressed:font-semibold aria-pressed:opacity-100 opacity-60" style={{color:line.color}}
      onClick={()=>toggle(line.key)}>● {line.label}</button>)}</div>}
    {points.length ? <>
      <div className="rounded-lg border border-slate-800 bg-slate-950 p-2">
        <div className="flex justify-between text-[10px] text-slate-400"><span>高 {display(max)}</span><span>低 {display(min)}</span></div>
        <svg viewBox="0 0 500 146" preserveAspectRatio="none" className="mt-1 h-36 w-full touch-pan-y outline-sky-500"
          aria-label={mode==="ratio" ? "历史挂刀折扣图" : "历史平台价格图"} aria-describedby={helpId} tabIndex={0}
          onKeyDown={e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();setActiveAt(points[Math.max(0,Math.min(points.length-1,idx+(e.key==="ArrowLeft" ? -1 : 1)))].at);}}}
          onPointerMove={e=>setActiveAt(atPointer(e))}
          onPointerDown={e=>{if(e.pointerType==="mouse"&&e.button===0){setLeft(atPointer(e));e.currentTarget.setPointerCapture?.(e.pointerId);}}}
          onPointerUp={e=>{if(left!==null){const right=atPointer(e);if(Math.abs(right-left)>spread*.045){const selected=points.filter(p=>p.at>=Math.min(left,right)&&p.at<=Math.max(left,right));if(selected.length>=2){setZoom([selected[0].at,selected[selected.length-1].at]);setActiveAt(null);}}}setLeft(null);}}
          onPointerCancel={()=>setLeft(null)}>
          {[25,75,126].map(n=><line key={n} x1="18" x2="482" y1={n} y2={n} stroke="#243248" />)}
          {left!==null&&activeAt!==null&&<rect x={Math.min(x(left),x(activeAt))} y="18" width={Math.abs(x(left)-x(activeAt))} height="112" fill="#38bdf8" opacity=".18"/>}
          {visible.map(line=><g key={line.key}>
            {points.length>1&&<polyline fill="none" stroke={line.color} strokeWidth="2" vectorEffect="non-scaling-stroke" points={points.map(p=>x(p.at)+","+y(p[line.key])).join(" ")}/>}
            {mark&&points.length>1&&[points.reduce((a,b)=>a[line.key]<b[line.key]?a:b),points.reduce((a,b)=>a[line.key]>b[line.key]?a:b)].map((p,i)=><circle key={i} cx={x(p.at)} cy={y(p[line.key])} r="4" fill={line.color}><title>{display(p[line.key])}</title></circle>)}
            {active&&<circle cx={x(active.at)} cy={y(active[line.key])} r="3.7" fill={line.color}/>}
          </g>)}
          {active&&<line x1={x(active.at)} x2={x(active.at)} y1="15" y2="130" stroke="#94a3b8" strokeDasharray="4 3" />}
        </svg>
        <div className="flex justify-between text-[10px] text-slate-400"><span>{time(lo)}</span>{hi!==lo&&<span>{time(hi)}</span>}</div>
      </div>
      {active&&<div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-300"><span>{time(active.at)}</span>
        {visible.map(line=><span key={line.key} style={{color:line.color}}>{line.label} {display(active[line.key])}</span>)}</div>}
    </> : <p className="rounded-lg border border-dashed border-slate-800 p-3 text-xs text-slate-400">
      {samples.length ? "这段时间没有采样。可切换更长的时间范围。" : "暂无真实采样。成功刷新双平台报价后开始记录。"}
    </p>}
    <p id={helpId} className="text-[11px] text-slate-400">本机只记录有明确买入来源且 Steam 报价有效的采样，非逐笔成交。悬停或按左右键看单点，拖选区间放大；{points.length} 个采样点。</p>
  </section>;
}
