import React, { useEffect, useRef, useState } from "react";
import type { LedgerItem } from "../types";
import { isSteamWalletCost, recordSale, timedStatus } from "../utils/ledger";
import { calcFromBuyerPrice, formatMoney } from "../utils/steamFee";

export interface QuickSale {
  rows: LedgerItem[];
  name: string;
  source: string;
  price?: number;
  depth?: number | null;
}

export type SaveLedger = (update: (items: LedgerItem[]) => LedgerItem[], restoring?: boolean) => Promise<boolean>;

function localTime(iso?: string | null) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
}


export function SaleDialog({rows,name,quick,onChange,close}: {
  rows: LedgerItem[]; name: string; quick?: QuickSale; onChange: SaveLedger; close: (saved:boolean)=>void;
}) {
  const [id,setId] = useState(rows[0].id);
  const sale = rows.find(row=>row.id===id)!;
  const currency = sale.currency;
  const reference = quick?.price;
  const initialQty = reference && quick?.depth !== undefined
    ? Math.min(sale.quantity,quick.depth ?? 1) : sale.quantity;
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [saleError, setSaleError] = useState("");
  const [pending, setPending] = useState<"sale" | null>(null);
  const writing = useRef(false);
  const [salePreview,setSalePreview]=useState("");

  useEffect(()=>{
    const modal = dialog.current!;
    modal.showModal();
    return ()=>modal.close();
  },[]);
  useEffect(()=>{
    if (reference) form.current?.dispatchEvent(new Event("input",{bubbles:true}));
  },[id,reference]);
  const confirmSale = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!sale || writing.current) return;
    const data = new FormData(e.currentTarget);
    writing.current = true;
    setPending("sale");
    setSaleError("");

    let validation = "";
    try {
      const saved = await onChange(rows => {
        try {
          const row = rows.find(item => item.id === sale.id);
          if (!row || row.quantity !== sale.quantity || timedStatus(row, Date.now()).status !== sale.status
            || row.unlock_unverified !== sale.unlock_unverified || row.publisher_rate !== sale.publisher_rate || row.buy_price !== sale.buy_price
            || row.sold_at !== sale.sold_at || row.sold_price !== sale.sold_price
            || row.sold_net_received !== sale.sold_net_received || row.bought_at !== sale.bought_at) {
            throw new Error("原记录已更新，请取消后重新打开成交表单核对。");
          }
          const split = recordSale(row, Number(data.get("qty")), Number(data.get("price")),
            Number(data.get("net")), new Date(String(data.get("at"))).toISOString());
          return rows.flatMap(item => item.id === sale.id ? split : [item]);
        } catch (err) {
          validation = String(err);
          throw err;
        }
      });
      if (!saved) {
        setSaleError(validation || "成交未保存，填写内容已保留。请排除保存错误后重试。");
        return;
      }
      close(true);
    } finally {
      writing.current = false;
      setPending(null);
    }
  };


  return <dialog ref={dialog} aria-label="记录成交" onCancel={e=>{e.preventDefault(); if(!writing.current) close(false);}}
    className="m-auto rounded-xl bg-transparent text-slate-100 backdrop:bg-black/60">
        <form ref={form} onInput={e=>{
          const input = e.target;
          if (quick && input instanceof HTMLInputElement && input.name==="price") {
            const net = calcFromBuyerPrice(Number(input.value),sale.publisher_rate).sellerReceives;
            const field = e.currentTarget.elements.namedItem("net") as HTMLInputElement;
            field.value = net ? net.toFixed(2) : "";
          }
          const fields=new FormData(e.currentTarget);
          const qty=Number(fields.get("qty")), gross=Math.round(Number(fields.get("price"))*100);
          const cents=Math.round(Number(fields.get("net"))*100);
          setSalePreview(Number.isInteger(qty)&&qty>0&&qty<=sale.quantity&&gross>0?
            "剩余 "+(sale.quantity-qty)+" 件 · 卖出总价 "+formatMoney(gross*qty/100,currency)
            +(cents>0 && cents<=gross ? " · 本次到账 "+formatMoney(cents*qty/100,currency)
              +(sale.buy_price>0&&!isSteamWalletCost(sale)?" · 实际 "+(Math.round(sale.buy_price*100)*10/cents).toFixed(2)+" 折":"") : ""):"");
        }} className="max-h-[92vh] overflow-auto w-[min(410px,90vw)] rounded-xl bg-slate-900 p-6 space-y-4 border border-slate-700" onSubmit={confirmSale}>
          <h3 className="font-semibold break-words">记录成交 · {name} ({currency})</h3>
          {rows.length > 1 && <label className="block text-sm">购入批次
            <select aria-label="购入批次" disabled={!!pending} className="block w-full rounded bg-slate-800 p-2"
              value={sale.id} onChange={e=>{ setId(e.target.value); setSaleError(""); setSalePreview(""); }}>
              {rows.map((row,i)=><option value={row.id} key={row.id}>
                #{i+1} · {new Date(row.bought_at).toLocaleDateString()} · {row.platform} · {formatMoney(row.buy_price,currency)} × {row.quantity}
              </option>)}
            </select>
          </label>}
          {quick && <p className="text-xs leading-5 text-slate-400">
            <span className="block text-amber-300">{reference ? <>已按 {quick.source} 预填，请核对实际成交。</> : "请填写实际成交价格。"}</span>
            {reference && quick.depth === null && <span>买单数量未知，默认填 1 件。</span>}
            仅登记，不会在 Steam 下单。
          </p>}
          {[
            ["qty","成交数量",initialQty], ["price","成交单价",sale.sold_price ?? reference ?? ""],
            ["net","单件实际到账",sale.sold_net_received ?? (reference ? calcFromBuyerPrice(reference,sale.publisher_rate).sellerReceives : "")]
          ].map(([name,label,value]) => <label key={name} className="block text-sm">{label}
            <input key={sale.id} required disabled={!!pending} name={String(name)} type="number" step={name === "qty" ? 1 : 0.01}
              min={name === "qty" ? 1 : 0.01} max={name === "qty" ? sale.quantity : undefined}
              readOnly={name === "qty" && sale.status === "sold"} defaultValue={value} className="block w-full rounded bg-slate-800 p-2"/>
          </label>)}
          <label className="block text-sm">本地成交时间<input required disabled={!!pending} type="datetime-local" step="0.001" name="at"
            className="block w-full rounded bg-slate-800 p-2"
            defaultValue={localTime(sale.sold_at)}/></label>
          <p className="text-xs text-sky-300">{salePreview || (sale.status === "sold" ? "请按实际成交记录核对，原成交数量保持不变。" : "可填写部分成交数量，剩余持仓将保留。")}</p>
          {saleError && <div role="alert" className="text-sm text-rose-300">{saleError}</div>}
          <button disabled={!!pending} className="rounded bg-sky-600 px-4 py-2">{pending === "sale" ? "正在保存…" : "确认成交"}</button>
          <button type="button" className="ml-4" disabled={!!pending} onClick={() => close(false)}>取消</button>
        </form>
  </dialog>;
}
