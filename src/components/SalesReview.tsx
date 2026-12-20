import { usePreference } from "./usePreference";
import { useState, type ReactNode } from "react";
import type { CurrencyCode, LedgerItem } from "../types";
import { groupSales, reviewSales, salesInPeriod, type SalePeriod } from "../utils/ledger";
import { useI18n } from "../i18n";
import { displayItemName } from "../utils/itemNames";
import { formatMoney } from "../utils/steamFee";

const periods: SalePeriod[] = ["全部时间", "本月", "近 30 天"];
const views = ["已核实", "按平台", "按饰品", "待核实"] as const;
const selectStyle = "rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm";
const discount = (value: number) => (value * 10).toFixed(2);
const ratio = (value: number) => value ? discount(value) + " 折" : "—";
const days = (value: number | null) => value === null ? "—" : <>{value.toFixed(1)} 天</>;

export function SalesReview({ items, currency, now, renderLedger }: {
  now: number;
  items: LedgerItem[];
  currency: CurrencyCode;
  renderLedger: (rows: LedgerItem[]) => ReactNode;
}) {
  const { locale } = useI18n();
  const [game, setGame] = useState("");
  const [period, setPeriod] = usePreference<SalePeriod>("review-period-"+currency,"全部时间",v=>periods.includes(v));
  const [view, setView] = useState<typeof views[number]>("已核实");
  const sold = items.filter(row => row.status === "sold");
  const games = [...new Set(sold.map(row => row.game_label))];
  const selected = games.includes(game) ? game : "";
  const rows = selected ? sold.filter(row => row.game_label === selected) : sold;
  const pending = rows.filter(row => !row.sold_at);
  const confirmed = salesInPeriod(rows, period, now);
  const active = !pending.length && view === "待核实" ? "已核实" : view;
  const showPending = active === "待核实";
  const totals = reviewSales(confirmed);
  const pair = totals.comparison;
  // Compare the two displayed discounts so their difference reconciles to the last digit.
  const difference = pair ? Number(discount(pair.actual)) - Number(discount(pair.expected)) : 0;
  const grouped = active === "按平台" || active === "按饰品" ? groupSales(confirmed, active) : null;
  const money = (value: number) => formatMoney(value, currency);
  return <section className="sales-review space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">已出售与复盘 <span className="text-sm text-slate-400">{currency}</span></h2>
      <div className="flex flex-wrap gap-2">
      {!showPending && <select aria-label="成交时间范围" className={selectStyle} value={period}
        onChange={e => setPeriod(e.target.value as SalePeriod)}>
        {periods.map(p => <option value={p} key={p}>{p}</option>)}
      </select>}
      {games.length > 1 && <select aria-label="按游戏筛选" value={selected}
        className={selectStyle}
        onChange={e => { setGame(e.target.value); setView("已核实"); }}>
        <option value="">全部游戏</option>
        {games.map(name => <option value={name} key={name}>{name}</option>)}
      </select>}
      </div>
    </header>
    {!showPending && <dl className="watch-summary grid grid-cols-5 rounded-lg border border-slate-800 bg-slate-900/70 py-3 tabular-nums">
      <div><dt>已售成本</dt><dd>{totals.realizedCost ? money(totals.realizedCost) : "—"}</dd></div>
      <div><dt>卖出总价</dt><dd>{totals.units ? money(totals.gross) : "—"}</dd></div>
      <div><dt>实际到账</dt><dd className="text-emerald-300">{totals.units ? money(totals.totalRealizedNet) : "—"}</dd></div>
      <div><dt>成交折扣</dt><dd className="text-sky-300">{ratio(totals.overallRatio)}</dd></div>
      <div><dt>平均持仓</dt><dd>{days(totals.days)}</dd></div>
    </dl>}
    {!showPending && pair && <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs text-slate-400 tabular-nums">
      <span>可比成交 {pair.units} 件</span>
      <span>预期折扣 <strong className="text-slate-200">{ratio(pair.expected)}</strong></span>
      <span>实际折扣 <strong className="text-slate-200">{ratio(pair.actual)}</strong></span>
      <span className={difference < 0 ? "text-emerald-300" : difference > 0 ? "text-amber-300" : ""}>
        {difference === 0 ? "符合预期"
          : <>{difference < 0 ? "低于预期" : "高于预期"} {Math.abs(difference).toFixed(2)} 折</>}
      </span>
    </div>}
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-800 text-sm">
      {views.map(tab => tab === "待核实" && !pending.length ? null :
        <button key={tab} aria-pressed={active===tab} onClick={()=>setView(tab)}
          className={"watch-tab border-b-2 border-transparent px-2 py-2 aria-pressed:border-sky-400 aria-pressed:text-sky-300 " +
            (tab === "待核实" ? "text-amber-300" : "text-slate-400")}>
          {tab}{tab === "待核实" ? " ("+pending.length+")" : tab === "已核实" && !showPending ? " ("+confirmed.length+")" : ""}
        </button>)}
      <details className="relative ml-auto text-xs text-slate-400">
        <summary className="cursor-pointer hover:text-sky-300">统计说明</summary>
        <p className="absolute right-0 top-6 z-10 w-72 rounded-lg border border-slate-700 bg-slate-900 p-3 leading-6 text-slate-300 shadow-xl">
          按本地成交日期统计，近 30 天含今天。排除钱包买入，持仓时间按件数加权。成交折扣按已知成本合计除以对应到账计算。预期对比仅含有成本和预期卖价的同一批成交，折扣越低越好。
        </p>
      </details>
    </div>
    {showPending && <p className="text-xs text-amber-300">旧估价未计入实际到账。请核对成交时间、单价和单件实际到账。</p>}
    {showPending ? renderLedger(pending) : grouped && grouped.length ? (
      <div className="overflow-x-auto rounded-lg border border-slate-800">
        <table className="sales-table w-full text-right text-sm tabular-nums">
          <thead className="bg-slate-900 text-xs text-slate-400"><tr>
            <th>{active === "按平台" ? "购入平台" : "饰品"}</th><th>数量</th><th>已售成本</th>
            <th>实际到账</th><th>平均持仓</th><th>成交折扣</th>
          </tr></thead>
          <tbody>{grouped.map(group => <tr key={group.key} className="hover:bg-slate-900/50">
            <td><div className="max-w-56 truncate font-semibold" title={group.hash || group.label}>{active === "按饰品"
              ? locale === "en" ? group.hash || group.label : displayItemName(group.hash, group.label)
              : group.label}</div></td>
            <td>{group.units}</td><td>{group.realizedCost ? money(group.realizedCost) : "—"}</td>
            <td className="text-emerald-300">{money(group.totalRealizedNet)}</td>
            <td>{days(group.days)}</td><td className="text-sky-300">{ratio(group.overallRatio)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    ) : !grouped && confirmed.length ? renderLedger(confirmed)
      : <p className="rounded-lg border border-dashed border-slate-800 py-12 text-center text-sm text-slate-400">
        {sold.length ? "当前范围内暂无符合统计条件的成交。" : "暂无成交记录。在持仓详情中选择「已售出到账」即可记录成交。"}
      </p>}
  </section>;
}
