import type { SteamOrderBook } from "../types";
import { isFreshQuote } from "../utils/watch";

export function BookStatus({book,error,now,matched}:{
  book?: SteamOrderBook|null; error?:string|null; now:number; matched:boolean;
}) {
  if (!book) return <span className="text-slate-400">{error || "待刷新"}</span>;
  if (!isFreshQuote(book.fetched_at,now)) return <span className="text-amber-300">求购已过期</span>;
  const unit = ({1:"USD",23:"CNY",29:"HKD",30:"TWD"} as Record<number,string>)[book.currency];
  const spread = book.ask_cents - book.bid_cents;
  return <div className="text-[11px] text-slate-400">
    <div>{book.signed_in_request?"已带登录会话":"公开行情"} · {unit || "币种 "+book.currency} · {new Date(book.fetched_at).toLocaleTimeString("zh-CN")}</div>
    {!matched && (book.bid_cents===0 ? <div>暂无买单</div> : <div className="text-amber-300">
      {unit ? unit+" "+(book.bid_cents/100).toFixed(2) : "币种 "+book.currency} · 仅参考
      <div>该价求购 {book.quantity ?? "未知"}</div>
      <div>请核对 Steam 钱包币种</div>
    </div>)}
    {unit && spread>=0 && book.bid_cents>0 && <div>价差 {unit} {(spread/100).toFixed(2)}</div>}
    <div>求购总量 {book.buy_total.toLocaleString()} · 在售 {book.sell_total.toLocaleString()}</div>
  </div>;
}
