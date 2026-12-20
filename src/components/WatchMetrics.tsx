import type { CurrencyCode, LedgerItem, WatchItem } from "../types";
import { nextUnlock, portfolioSnapshot } from "../utils/portfolio";
import { formatMoney } from "../utils/steamFee";
import { weeklyTrend, type watchResults } from "../utils/watch";

function remaining(at: number, now: number) {
  const minutes = Math.ceil((at - now) / 60000);
  if (minutes < 60) return minutes + " 分钟后";
  if (minutes < 2880) return Math.ceil(minutes / 60) + " 小时后";
  return "约 " + Math.round(minutes / 1440) + " 天后";
}

export function HoldingsSummary({ summary, valuation, scope, currency, now, showReady }: {
  showReady: () => void;
  valuation: ReturnType<typeof portfolioSnapshot>; scope: string;
  summary: ReturnType<typeof portfolioSnapshot>; currency: CurrencyCode; now: number;
}) {
  const { cost, knownUnits, net, ratio, units, covered } = valuation;
  const {ready, readyNet, readyCovered, next} = summary;
  const money = (cents: number) => formatMoney(cents / 100, currency);
  const pending = knownUnits ? "待刷新" : "—";
  const coverage = covered > 0 && covered < units ? "仅 " + covered + " 件" : "";
  return <dl className="watch-summary grid grid-cols-5 rounded-lg border border-slate-800 bg-slate-900/70 py-3 tabular-nums">
    <div title="当前批次的已知现金成本">
      <dt>{valuation !== summary && <>{scope} · </>}持仓成本</dt>
      <dd>{knownUnits ? money(cost) : "—"}{knownUnits < units && <small>仅 {knownUnits} 件</small>}</dd>
    </div>
    <div title="按有效 Steam 挂牌价逐件扣费，仅统计有现金成本的持仓">
      <dt>挂牌预计到账</dt>
      <dd className={net ? "text-emerald-300" : "text-slate-400"}>{net ? money(net) : pending}
        {coverage && <small>{coverage}</small>}</dd>
    </div>
    <div title="同一批持仓的总成本除以挂牌预计到账">
      <dt>综合折扣</dt>
      <dd className={ratio != null ? "text-sky-300" : "text-slate-400"}>
        {ratio != null ? (ratio * 10).toFixed(2) + " 折" : pending}
        {coverage && <small>{coverage}</small>}
      </dd>
    </div>
    <div className="relative" title="按有效挂牌价估算可出售批次的扣费后到账，含成本未知的饰品">
      <dt><button className="text-sky-300 hover:underline after:absolute after:inset-0" onClick={showReady}>可售预计到账</button></dt>
      <dd>{readyCovered ? money(readyNet) : ready ? "待刷新" : "—"}
        {readyCovered > 0 && readyCovered < ready && <small>仅 {readyCovered} 件</small>}</dd>
      <dd className="!text-xs !mt-0 font-normal text-slate-400">可售 {ready} / {summary.units} 件</dd>
    </div>
    <div title={next ? new Date(next.at).toLocaleString() : undefined}>
      <dt>最近解冻</dt>
      <dd>{next ? remaining(next.at, now) : "—"}{next && <small>{next.quantity} 件</small>}</dd>
    </div>
  </dl>;
}

export function HoldingCell({ position, now }: {
  position?: { rows: LedgerItem[]; units: number; ready: number }; now: number;
}) {
  if (!position) return <span className="text-slate-500">—</span>;
  const { rows, units, ready } = position;
  const next = nextUnlock(rows, now);
  return <div className="inline-grid min-w-16 gap-1 whitespace-nowrap leading-tight">
    <div>{units} 件</div>
    {ready > 0 && <div className="text-xs text-emerald-300">可出售 {ready}</div>}
    {next && <div title={new Date(next.at).toLocaleString() + " · " + next.quantity + " 件"}>
      <div role="progressbar" aria-label="最近一批解冻进度" aria-valuenow={Math.floor(next.progress * 100)}
        className="mb-1 h-1 overflow-hidden rounded-full bg-slate-700/80">
        <div className="h-full rounded-full bg-sky-400" style={{width: next.progress * 100 + "%"}}/>
      </div>
      <div className="text-[11px] text-slate-300">{remaining(next.at, now)}{next.quantity === units ? "解冻" : <span className="watch-unlock-units">{next.quantity} 件</span>}</div>
    </div>}
    {rows.some(r => r.unlock_unverified) && <div className="text-xs text-amber-300">待核对</div>}
    {rows.some(r => r.status === "listed") && <div className="text-xs text-sky-300">已上架</div>}
  </div>;
}

export function ListingTrend({ item, now, fresh }: { item: WatchItem; now: number; fresh: boolean }) {
  const trend = weeklyTrend(item, now);
  if (!trend) return <span className="text-slate-500" title="近 7 天内至少需要两次不同时间的有效挂牌报价">—</span>;
  const { coords, change, start, end, first, last } = trend;
  const label = (change > 0 ? "+" : "") + change.toFixed(2) + "%";
  const points = coords.map(({ x, y }) => (3 + x * 76).toFixed(1) + "," + (3 + y * 20).toFixed(1)).join(" ");
  const priceAt = (time: number, price: number) => new Date(time).toLocaleString() + " · " + formatMoney(price, item.currency);
  const color = !fresh ? "text-slate-400" : change > 0 ? "text-emerald-300" : change < 0 ? "text-rose-300" : "text-sky-300";
  return <div className={"inline-grid justify-items-end gap-0.5 " + color}
    title={priceAt(start, first) + " → " + priceAt(end, last) + " (" + coords.length + ")"}>
    <svg role="img" aria-label={"近 7 日挂牌采样变化 " + label} viewBox="0 0 82 26" className="watch-trend w-20">
      <polygon points={"3,26 " + points + " 79,26"} fill="currentColor" opacity=".08"/>
      <polyline points={points} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" fill="none"/>
      <circle cx="79" cy={3 + coords[coords.length - 1].y * 20} r="2.3" fill="currentColor"/>
    </svg>
    <span className="text-[11px]">{label}</span>
  </div>;
}

export function QuoteStatus({ results }: { results: ReturnType<typeof watchResults> }) {
  const { comparable, hits, expired, pending, failed, missingCost, noBid } = results;
  return <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-400" aria-live="polite">
    {comparable > 0 && <span className={hits ? "text-emerald-300" : ""}>{hits} 种达标</span>}
    {expired > 0 && <span className="text-amber-300">行情已过期 · {expired} 种待刷新</span>}
    {pending > 0 && <span>{pending} 种待刷新</span>}
    {failed > 0 && <span className="text-rose-300">{failed} 种刷新失败</span>}
    {missingCost > 0 && <span>{missingCost} 种待核买价</span>}
    {noBid > 0 && <span>{noBid} 种无有效求购</span>}
  </div>;
}
