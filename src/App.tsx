import { version } from "../package.json";
import { MarketView } from "./components/MarketView";
import type { TrialStart } from "./utils/market";

import { normalizeLedger, timedStatus } from "./utils/ledger";
import React, { lazy, Suspense, useEffect, useState } from "react";
import {
  ListFilter,
  BarChart3,
  Calculator,
  Clock,
  Puzzle,
  ShieldCheck,
} from "lucide-react";
import { AppStateData, CurrencyCode, LedgerItem } from "./types";
import { Locale, useI18n } from "./i18n";
import { loadAppState, saveAppState } from "./utils/tauriBridge";

const WatchView = lazy(() => import("./components/WatchView").then(m => ({ default: m.WatchView })));
const CalculatorView = lazy(() => import("./components/CalculatorView").then(m => ({ default: m.CalculatorView })));
const LedgerView = lazy(() => import("./components/LedgerView").then(m => ({ default: m.LedgerView })));
const PluginsView = lazy(() => import("./components/PluginsView").then(m => ({ default: m.PluginsView })));
const DashboardView = lazy(() => import("./components/DashboardView").then(m => ({ default: m.DashboardView })));

function PageFrame({children}: {children: React.ReactNode}) {
  return <Suspense fallback={<p role="status" className="p-5 text-sm text-slate-300">正在加载页面…</p>}>{children}</Suspense>;
}

type TabKey = "market" | "watch" | "calculator" | "ledger" | "plugins";

const NAV_ITEMS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: "market", label: "挂刀排行", icon: BarChart3 },
  { key: "watch", label: "自选监控", icon: ListFilter },
  { key: "calculator", label: "挂刀计算器", icon: Calculator },
  { key: "ledger", label: "7 天台账与复盘", icon: Clock },
  { key: "plugins", label: "Steam 扩展管理", icon: Puzzle },
];

export default function App() {
  const { locale, setLocale } = useI18n();
  const [tab, setTab] = useState<TabKey>("market");
  const [ledgerSubTab, setLedgerSubTab] = useState<"holdings" | "review">("holdings");
  const [visited, setVisited] = useState<Set<TabKey>>(() => new Set(["market"]));
  useEffect(() => setVisited(old => old.has(tab) ? old : new Set([...old,tab])), [tab]);
  const [trial, setTrial] = useState<TrialStart | null>(null);
  const [trialKey, setTrialKey] = useState(0);
  const [state, setState] = useState<AppStateData>({
    ledger: [],
    currency: "CNY",
    target_discount: 0.78,
  });
  const [alerts, setAlerts] = useState<string[]>([]);
  const [monitoring, setMonitoring] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  const current = React.useRef(state);
  const queue = React.useRef(Promise.resolve());
  const [saving, setSaving] = useState(false);
  const [retrySettings, setRetrySettings] = useState(false);

  useEffect(() => {
    let active = true;
    loadAppState().then(data => {
      if (!active) return;
      if (!["CNY","USD"].includes(data.currency) || !Number.isFinite(data.target_discount))
        throw new Error("配置格式无效");
      current.current = { ...data, ledger: normalizeLedger(data.ledger, data.currency) };
      setState(current.current);
      setLoaded(true);
    }).catch(e => { if (active) setError("读取失败，已暂停写入。" + String(e)); });
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  // A failed ledger edit never reaches current or leaks into a later settings write.
  const enqueueWrite = (write: () => Promise<void>, canRetrySettings: boolean) => {
    setSaving(true);
    setNow(Date.now());
    const attempt = queue.current.then(write);
    const task = attempt.then(() => {
      if (queue.current === task) {
        setError("");
        setRetrySettings(false);
      }
    }, e => {
      if (queue.current === task) {
        setError("保存失败，本次更新未写入。" + String(e));
        setRetrySettings(canRetrySettings);
      }
    }).finally(() => { if (queue.current === task) setSaving(false); });
    queue.current = task;
    return attempt;
  };

  const persistState = (next: AppStateData) => {
    if (!loaded) return Promise.resolve(false);
    current.current = next;
    setState(next);
    return enqueueWrite(() => saveAppState({ ...next, ledger: current.current.ledger }), true)
      .then(() => true, () => false);
  };

  const handleLedgerChange = (update: (items: LedgerItem[]) => LedgerItem[]) => {
    if (!loaded) return Promise.resolve(false);
    const settings = current.current;
    const currency = state.currency;
    return enqueueWrite(async () => {
      const latest = current.current.ledger;
      const other = latest.filter(i => i.currency !== currency);
      const visible = latest.filter(i => i.currency === currency);
      const ledger = normalizeLedger([...other, ...update(visible)], currency);
      await saveAppState({ ...settings, ledger });
      current.current = { ...current.current, ledger };
      setState(current.current);
    }, false).then(() => true, () => false);
  };

  const handleAddToLedger = async (item: LedgerItem) => {
    if (item.currency !== current.current.currency) return false;
    const saved = await handleLedgerChange(rows => [item, ...rows.filter(row => row.id !== item.id)]);
    if (saved) {
      setTrial(prev => prev === trial ? null : prev);
      setTrialKey(key => key + 1);
      setTab(prev => prev === "calculator" ? "ledger" : prev);
    }
    return saved;
  };
  const handleCurrencyToggle = (currency: CurrencyCode) => {
    if (currency === current.current.currency) return;
    setAlerts([]);
    setTrial(null);
    setMonitoring(false);
    persistState({ ...current.current, currency });
  };
  const items = state.ledger.filter(i => i.currency === state.currency).map(i => timedStatus(i, now));
  const lockedCount = items.filter((i) => i.status === "locked").length;
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  const unlockingToday = items.filter(i => i.status === "locked" && !i.unlock_unverified &&
    Date.parse(i.bought_at) + i.cooldown_days * 86400000 < tomorrow.getTime()).length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Compact Sidebar */}
      <aside className="w-56 shrink-0 border-r border-slate-800/80 bg-slate-950/90 flex flex-col justify-between p-4">
        <div className="space-y-6">
          <div className="px-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center font-bold text-slate-950 shadow-lg shadow-sky-500/20">
                S
              </div>
              <div>
                <div className="font-bold text-sm tracking-tight text-slate-100">
                  Steam 挂刀助手
                </div>
                <div className="text-[11px] text-slate-500">v{version}</div>
              </div>
            </div>
          </div>

          <nav aria-label="应用栏目" className="space-y-3">
            {([
              ["选品与试算", ["market","watch","calculator"]],
              ["台账与复盘", ["ledger"]],
              ["工具", ["plugins"]],
            ] as const).map(([group,keys]) => <div key={group} className="space-y-0.5">
              <p className="px-3 text-[11px] font-medium text-slate-400">{group}</p>
              {keys.map(tabKey => NAV_ITEMS.find(item=>item.key===tabKey)!).map(({ key, label, icon: Icon }) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    aria-current={active?"page":undefined}
                    onClick={() => setTab(key)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm font-medium transition cursor-pointer ${
                      active
                        ? "bg-sky-500/15 text-sky-300 border border-sky-500/30"
                        : "text-slate-400 hover:text-slate-100 hover:bg-slate-900 border border-transparent"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      {label}
                    </span>
                    {key === "watch" && monitoring && <span className="text-xs text-emerald-300">监控中</span>}
                    {key === "ledger" && lockedCount > 0 && (
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                        {lockedCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>)}
          </nav>
        </div>

        {/* Footer Settings */}
        <div className="space-y-3 pt-4 border-t border-slate-800/80">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs text-slate-400">界面语言</span>
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
              {(
                [
                  { code: "zh-CN", label: "简" },
                  { code: "zh-TW", label: "繁" },
                  { code: "en", label: "EN" },
                ] as { code: Locale; label: string }[]
              ).map(({ code, label }) => (
                <button
                  key={code}
                  onClick={() => setLocale(code)}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                    locale === code
                      ? "bg-sky-500 text-slate-950 font-semibold"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between px-1">
            <span className="text-xs text-slate-400">分币种台账</span>
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
              {(["CNY", "USD"] as const).map((c) => (
                <button
                  key={c} disabled={!loaded || saving}
                  onClick={() => handleCurrencyToggle(c)}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                    state.currency === c
                      ? "bg-sky-500 text-slate-950 font-semibold"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-400/90 px-1">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>各币种独立统计，不换汇</span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        <div className="max-w-6xl mx-auto">
          {error && <div role="alert" className="mb-4 rounded-lg bg-rose-950 p-3 text-rose-200">{error}
            {(!loaded || retrySettings) && <button className="ml-3 underline" disabled={saving}
              onClick={() => loaded ? persistState(current.current) : location.reload()}>重试</button>}
          </div>}
          {alerts.length > 0 && <div role="status" className="mb-4 rounded-lg bg-slate-900 border border-sky-900 p-3 text-sm">
            <div className="flex justify-between gap-3 text-sky-200">
              <button className="cursor-pointer text-left break-words" onClick={() => setTab("watch")}>{alerts[0]}</button>
              <button className="shrink-0 cursor-pointer" onClick={() => setAlerts([])}>清除提醒</button>
            </div>
            {alerts.length > 1 && <details className="mt-1 text-xs text-slate-400">
              <summary className="cursor-pointer">另有 {alerts.length - 1} 条记录</summary>
              {alerts.slice(1).map((a,i) => <p className="py-1" key={i}>{a}</p>)}
            </details>}
          </div>}
          {saving && <div className="text-xs text-slate-400">保存中…</div>}
          {!loaded && error ? null : !loaded ? (
            <div className="text-sm text-slate-400 py-20 text-center">加载本地数据中...</div>
          ) : (
            <>
              <div hidden={tab !== "market"}>
                <MarketView key={state.currency} active={tab === "market"} currency={state.currency}
                  now={now} watch={state.watchlist ?? []} target={state.target_discount}
                  unlockingToday={unlockingToday} openLedger={() => setTab("ledger")}
                  onTrial={quote => { setTrial(quote); setTrialKey(key => key + 1); setTab("calculator"); }}
                  add={item => {
                    const latest = current.current;
                    const list = latest.watchlist ?? [];
                    if (list.some(w => w.currency === item.currency && w.appid === item.appid && w.name === item.name)) return;
                    persistState({ ...latest, watchlist: [...list, item] });
                  }}/>
              </div>
              {(tab === "calculator" || visited.has("calculator")) && <div hidden={tab !== "calculator"}>
                <PageFrame><CalculatorView key={state.currency + ":" + trialKey}
                  currency={state.currency} now={now} trial={trial}
                  clearTrial={() => {
                    setTrial(existing => existing ? {name:existing.name,label:existing.label,currency:existing.currency,
                      appid:existing.appid,rate:existing.rate,platform:existing.platform} : null);
                    setTrialKey(key => key + 1);
                  }}
                  openMarket={() => setTab("market")}
                  targetDiscount={state.target_discount}
                  onAddToLedger={handleAddToLedger}
                /></PageFrame>
              </div>}
              {(tab === "watch" || visited.has("watch")) && <div hidden={tab !== "watch"}>
                <PageFrame><WatchView key={state.currency} currency={state.currency} now={now}
                  target={state.target_discount}
                  ledger={items} monitoring={monitoring} setMonitoring={setMonitoring}
                  notify={line => {
                    const note = new Date().toLocaleTimeString("zh-CN") + "　" + line;
                    setAlerts(old => [note, ...old].slice(0, 30));
                  }}
                  items={(state.watchlist ?? []).filter(i => i.currency === state.currency)}
                  change={rows => {
                    const latest = current.current;
                    const known = new Set(state.watchlist?.map(i => i.id));
                    const other = (latest.watchlist ?? []).filter(i => i.currency !== state.currency || !known.has(i.id));
                    persistState({ ...latest, watchlist: [...other, ...rows] });
                  }}
                /></PageFrame>
              </div>}
              {(tab === "ledger" || visited.has("ledger")) && <div hidden={tab !== "ledger"} className="space-y-5">
                <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 text-sm">
                  <button
                    type="button"
                    onClick={() => setLedgerSubTab("holdings")}
                    className={`px-4 py-1.5 rounded-lg font-medium transition cursor-pointer ${
                      ledgerSubTab === "holdings"
                        ? "bg-sky-500 text-slate-950 font-semibold"
                        : "text-slate-400 hover:text-slate-100"
                    }`}
                  >
                    持仓与倒计时
                  </button>
                  <button
                    type="button"
                    onClick={() => setLedgerSubTab("review")}
                    className={`px-4 py-1.5 rounded-lg font-medium transition cursor-pointer ${
                      ledgerSubTab === "review"
                        ? "bg-sky-500 text-slate-950 font-semibold"
                        : "text-slate-400 hover:text-slate-100"
                    }`}
                  >
                    复盘与大促
                  </button>
                </div>
                {ledgerSubTab === "holdings" ? (
                  <PageFrame><LedgerView key={state.currency} nowMs={now}
                    items={items}
                    currency={state.currency}
                    onChange={handleLedgerChange}
                  /></PageFrame>
                ) : (
                  <PageFrame><DashboardView items={items} currency={state.currency} /></PageFrame>
                )}
              </div>}
              {tab === "plugins" && <PageFrame><PluginsView targetDiscount={state.target_discount} /></PageFrame>}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
