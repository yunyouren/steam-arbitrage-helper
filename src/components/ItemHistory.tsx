import { lazy, Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import type { CurrencyCode, WatchItem } from "../types";
import { fetchSteamOfficialHistory, type SteamOfficialHistory } from "../utils/tauriBridge";
import { isFreshQuote } from "../utils/watch";
import { liquidity } from "../utils/portfolio";
import { forecastWeek } from "../utils/weekForecast";
import { calcFromBuyerPrice } from "../utils/steamFee";
import { reduceForPlot, pathFor } from "../utils/csqaqHistory";

const CsqaqHistory = lazy(() => import("./CsqaqHistory").then(m=>({default:m.CsqaqHistory})));
const tab = "rounded-md px-2.5 py-1.5 text-slate-400 hover:text-white aria-pressed:bg-sky-950 aria-pressed:text-sky-300";
const historyRanges = [30, 90, 180] as const;
type HistoryDays = typeof historyRanges[number];

function OfficialChart({ history, money }: { history: SteamOfficialHistory; money: (value: number) => string }) {
  const points = history.price_points;
  const priced = points.filter(p => p.value !== null);
  if (!priced.length) return <p className="text-slate-400">这段时间暂无 Steam 官方成交价格。</p>;
  const first = priced[0], last = priced[priced.length - 1];
  const low = priced.reduce((min, p) => Math.min(min, p.value!), Infinity);
  const high = priced.reduce((max, p) => Math.max(max, p.value!), -Infinity);
  const x = (at: number) => 8 + 584 * (at - first.at) / Math.max(1, last.at - first.at);
  const y = (value: number) => high === low ? 45 : 82 - 74 * (value - low) / (high - low);
  const date = (at: number) => new Date(at).toLocaleDateString("zh-CN");
  return <>
    <div className="flex flex-wrap justify-between gap-2 text-slate-300">
      <span>最低 {money(low)}</span><span>最高 {money(high)}</span>
    </div>
    <svg viewBox="0 0 600 90" preserveAspectRatio="none" className="h-32 w-full" role="img" aria-label="Steam 官方成交价格走势">
      {[8,45,82].map(grid => <path key={grid} d={`M8 ${grid} H592`} stroke="#1e293b"/>)}
      <path d={pathFor(reduceForPlot(points), x, y)} stroke="#38bdf8" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none"/>
      {[first, last].map((p, i) => <circle key={i} cx={x(p.at)} cy={y(p.value!)} r="3" fill="#bae6fd"/>)}
    </svg>
    <div className="flex flex-wrap justify-between gap-2 text-slate-400">
      <span>起点 {date(first.at)} · {money(first.value!)}</span>
      <span>终点 {date(last.at)} · {money(last.value!)}</span>
    </div>
  </>;
}

export function ItemHistory({ name, label, appid, currency, item, enabled, openSettings, children }: {
  name: string; label: string; appid: number; currency: CurrencyCode; item?: WatchItem;
  enabled: boolean; openSettings: () => void; children: ReactNode;
}) {
  const [source, setSource] = useState<"local" | "platforms" | "steam">("local");
  const platforms = currency === "CNY" && appid === 730;
  const localButton = useRef<HTMLButtonElement>(null);
  function closeChart() {
    setSource("local");
    localButton.current?.focus();
  }
  const [days, setDays] = useState<HistoryDays>(180);
  const [histories, setHistories] = useState<Partial<Record<HistoryDays, SteamOfficialHistory>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const history = histories[days];
  const stats = history && liquidity(history.price_points,history.volume_points,Date.now());
  const book = item?.steam_book?.currency === (currency === "CNY" ? 23 : 1)
    && isFreshQuote(item.steam_book.fetched_at,Date.now()) ? item.steam_book : null;
  const forecastHistory = item && (histories[180] ?? history);
  const result = useMemo(() => forecastHistory && forecastWeek(
    { listing: forecastHistory.price_points, bid: [], volume: forecastHistory.volume_points }, Date.now(), "listing"),
    [forecastHistory]);
  const officialMoney = (data: SteamOfficialHistory, value: number) =>
    data.currency_prefix + value.toFixed(2) + data.currency_suffix;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await fetchSteamOfficialHistory(appid, name, days);
      setHistories(old => ({ ...old, [days]: data }));
    } catch (err) { setError(String(err)); }
    finally { setLoading(false); }
  }

  return <section className="min-w-0 space-y-3 text-xs text-slate-300" aria-label="历史走势" onKeyDown={e => {
    if (e.key === "Escape" && source !== "local" && !e.defaultPrevented) {
      e.preventDefault();
      closeChart();
    }
  }}>
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="mr-auto text-sm font-semibold">历史走势</h3>
      <button className={tab} ref={localButton} aria-pressed={source==="local"} onClick={()=>setSource("local")}>本地采样</button>
      {platforms && <button className={tab} aria-pressed={source==="platforms"} onClick={()=>setSource("platforms")}>多平台</button>}
      <button className={tab} aria-pressed={source==="steam"} onClick={()=>setSource("steam")}>Steam 官方</button>
    </div>
    {source === "local" ? children : source === "platforms" && platforms ?
      <Suspense fallback={<p role="status">正在加载历史图表…</p>}>
        <CsqaqHistory name={name} label={label} enabled={enabled} openSettings={openSettings} close={closeChart}/>
      </Suspense> : <div className="space-y-3 rounded-lg border border-slate-800 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto text-sm font-semibold">Steam 官方成交</h3>
        <select aria-label="Steam 官方历史时间范围" className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5" value={days} disabled={loading}
          onChange={e => { setDays(Number(e.target.value) as HistoryDays); setError(""); }}>
          {historyRanges.map(range => <option key={range} value={range}>{range}天</option>)}
        </select>
        <button className="rounded bg-slate-800 px-3 py-2 hover:bg-slate-700" disabled={loading} onClick={load}>
          {loading ? "加载中…" : "加载 Steam 官方历史"}
        </button>
      </div>
      {error && <p role="status" className="text-amber-300">{error}</p>}
      {stats && <div className="space-y-2 rounded-lg bg-slate-900 p-3 text-sm">
        <div className="flex flex-wrap gap-4">
          <strong>流动性与风险</strong>
          <span>7 日日均成交 {stats.week?.toFixed(1) ?? "—"}</span>
          <span>30 日日均成交 {stats.month?.toFixed(1) ?? "—"}</span>
          <span>7 日价格振幅 {stats.range===null?"—":(100*stats.range).toFixed(2)+"%"}</span>
          {book && book.ask_cents>=book.bid_cents && book.bid_cents>0 &&
            <span>买卖价差率 {((1-book.bid_cents/book.ask_cents)*100).toFixed(2)}%</span>}
        </div>
        <p className="text-xs text-slate-400">按北京时间的完整自然日统计，缺日显示 —。振幅按每日最后样本的高低差除以低价。建议加载 90 天以上历史。</p>
      </div>}
      {history && <OfficialChart history={history} money={value => officialMoney(history, value)}/>}
      {item && forecastHistory && result && <div className="rounded-md bg-slate-900 px-3 py-2 text-slate-300">
        {result.forecast ? <>
          <strong className="text-sky-300">第 7 天预估 {officialMoney(forecastHistory, result.forecast.price)}</strong>
          <span> · 区间 [{officialMoney(forecastHistory, result.forecast.low)}, {officialMoney(forecastHistory, result.forecast.high)}]</span>
          <span> · 预计到手 {officialMoney(forecastHistory, calcFromBuyerPrice(result.forecast.price, item.rate).sellerReceives)}</span>
        </> : <span>第 7 天暂无法预估 · {result.reason}</span>}
        <span className="ml-2 text-slate-400">基于 {forecastHistory.days} 天官方历史</span>
      </div>}
    </div>}
  </section>;
}
