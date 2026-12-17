import { useState } from "react";
import { domesticPlatforms, makeDomesticOffer, platformHome, type DomesticPlatform, type DomesticPrices } from "../utils/domesticMarket";
import { buyFreshness, freshnessLabels } from "../utils/quoteFreshness";
import { formatMoney } from "../utils/steamFee";
import type { Offer } from "../utils/market";

export function DomesticQuoteInputs({quotes,effective,now,onSave}:{
  quotes:DomesticPrices|undefined;effective:DomesticPrices|undefined;now:number;
  onSave:(offer:Offer)=>void;
}) {
  const [inputs,setInputs]=useState<Partial<Record<DomesticPlatform,string>>>({});
  const [message,setMessage]=useState("");
  return <section className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 space-y-2">
    <h4 className="text-sm font-semibold">国内平台报价</h4>
    {domesticPlatforms.map(platform=>{
      const saved=quotes?.[platform];
      const main=effective?.[platform];
      const current=main ? formatMoney(main.price,"CNY") : "未录价";
      return <div key={platform} className="space-y-1 rounded-lg border border-slate-800 p-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <a href={platformHome[platform]} target="_blank" rel="noreferrer" className="text-sm font-semibold text-sky-300 underline">{platform} 官网 ↗</a>
          <strong className="text-sm text-slate-100">{current}</strong>
        </div>
        {main?.provider==="CSQAQ"&&<p className={"text-[11px] "+(buyFreshness(main,now)==="fresh"?"text-sky-300":"text-amber-300")}>
          {freshnessLabels[buyFreshness(main,now)]} · 同步 {new Date(main.fetched).toLocaleString("zh-CN")} · 在售 {main.quantity ?? "未知"}
        </p>}
        {saved&&<p className={buyFreshness(saved,now)==="fresh" ? "text-[11px] text-slate-400":"text-[11px] text-amber-300"}>
          {buyFreshness(saved,now)==="fresh"?"手录 · ":"已过期 · "}{new Date(saved.fetched).toLocaleString("zh-CN")}
        </p>}
        <details>
          <summary className="cursor-pointer text-xs text-sky-300">手录 {platform} 价格</summary>
        <form className="mt-2 flex gap-2" onSubmit={e=>{
          e.preventDefault();
          try {
            onSave(makeDomesticOffer(platform,inputs[platform]??"",Date.now()));
            setInputs(old=>({...old,[platform]:""}));
            setMessage(platform+" 报价已保存");
          } catch(e) {setMessage(e instanceof Error?e.message:String(e));}
        }}>
          <input aria-label={platform+" 人民币报价"} type="number" min=".01" step=".01" placeholder="粘贴当前价"
            value={inputs[platform]??""} onChange={e=>setInputs(old=>({...old,[platform]:e.target.value}))}
            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs"/>
          <button className="rounded bg-sky-950 px-2 py-1.5 text-xs text-sky-200">保存 {platform}</button>
        </form>
        </details>
      </div>;
    })}
    {message&&<p role="status" className="text-xs text-sky-200">{message}</p>}
  </section>;
}