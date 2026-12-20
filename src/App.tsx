import { nextLocalMidnight, unlocksToday } from "./utils/portfolio";
import { fromHoldings, syncHoldings } from "./utils/watch";
import { SalesReview } from "./components/SalesReview";
import { BackupSettings } from "./components/BackupSettings";
import { useWatchSettings } from "./components/useWatchSettings";
import { useWatchAlerts } from "./components/useWatchAlerts";
import { version } from "../package.json";
import { MarketView } from "./components/MarketView";
import { SettingsDialog, type SettingsPage } from "./components/SettingsDialog";
import type { TrialStart } from "./utils/market";

import { normalizeLedger, timedStatus } from "./utils/ledger";
import React, { lazy, Suspense, useEffect, useState } from "react";
import {
  ChartNoAxesCombined,
  ListFilter,
  BarChart3,
  Calculator,
  Clock,
  Puzzle,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { AppStateData, CurrencyCode, LedgerItem } from "./types";
import { csqaqCredentialStatus, loadAppState, saveAppState, type CsqaqCredentialStatus } from "./utils/tauriBridge";

const WatchView = lazy(() => import("./components/WatchView").then(m => ({ default: m.WatchView })));
const CalculatorView = lazy(() => import("./components/CalculatorView").then(m => ({ default: m.CalculatorView })));
const LedgerView = lazy(() => import("./components/LedgerView").then(m => ({ default: m.LedgerView })));
const PluginsView = lazy(() => import("./components/PluginsView").then(m => ({ default: m.PluginsView })));

function PageFrame({children}: {children: React.ReactNode}) {
  return <Suspense fallback={<p role="status" className="p-5 text-sm text-slate-300">正在加载页面…</p>}>{children}</Suspense>;
}

type TabKey = "market" | "watch" | "calculator" | "ledger" | "plugins";

const NAV_ITEMS: { key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: "market", label: "挂刀排行", icon: BarChart3 },
  { key: "watch", label: "持仓与监控", icon: ListFilter },
  { key: "calculator", label: "挂刀计算器", icon: Calculator },
  { key: "ledger", label: "已出售与复盘", icon: Clock },
  { key: "plugins", label: "Steam 扩展管理", icon: Puzzle },
];

function synced(data: AppStateData) {
  return {...data, watchlist:syncHoldings(data.watchlist ?? [], data.ledger)};
}

export default function App() {
  const [tab, setTab] = useState<TabKey>("watch");
  const [scope, setScope] = useState("全部");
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
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const [ledgerRevision, setLedgerRevision] = useState(0);
  const [credential, setCredential] = useState<CsqaqCredentialStatus | null>(null);
  const [marketBusy, setMarketBusy] = useState(false);
  const [watchBusy, setWatchBusy] = useState(false);
  const openSettings = () => setSettingsPage("行情来源");
  const { steamControls, watch } = useWatchSettings(state.currency, state.watchlist ?? [], credential, marketBusy || watchBusy || !loaded);
  useEffect(() => {
    let active = true;
    void csqaqCredentialStatus().then(status => {
      if (active) setCredential(status);
    }, err => {
      if (active) setCredential({enabled:false, remembered:false, can_remember:false, storage_error:String(err)});
    });
    return () => { active = false; };
  }, []);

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
      current.current = synced({ ...data, ledger: normalizeLedger(data.ledger, data.currency) });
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
    next = synced(next);
    current.current = next;
    setState(next);
    return enqueueWrite(() => saveAppState(synced({ ...next, ledger: current.current.ledger, watchlist:current.current.watchlist })), true)
      .then(() => true, () => false);
  };

  const handleLedgerChange = (update: (items: LedgerItem[]) => LedgerItem[], restoring=false) => {
    if (!loaded) return Promise.resolve(false);
    const settings = current.current;
    const currency = state.currency;
    return enqueueWrite(async () => {
      const latest = current.current.ledger;
      const other = latest.filter(i => i.currency !== currency);
      const visible = latest.filter(i => i.currency === currency);
      const ledger = normalizeLedger([...other, ...update(visible)], currency);
      const existing = new Set(latest.map(r=>r.id));
      const purchases = restoring ? [] : ledger.filter(r=>!existing.has(r.id));
      const {added} = fromHoldings(settings.watchlist ?? [],purchases,currency);
      const withLedger = (base:AppStateData) => {
        const list = base.watchlist ?? [];
        const missing = added.filter(a=>!list.some(w=>w.name===a.name && w.currency===a.currency && w.appid===a.appid));
        return synced({...base, ledger, watchlist:[...list,...missing]});
      };
      await saveAppState(withLedger(settings));
      current.current = withLedger(current.current);
      if (restoring) setLedgerRevision(n => n + 1);
      setState(current.current);
    }, false).then(() => true, () => false);
  };

  const handleAddToLedger = async (item: LedgerItem) => {
    if (item.currency !== current.current.currency) return false;
    const saved = await handleLedgerChange(rows => [item, ...rows.filter(row => row.id !== item.id)]);
    if (saved) {
      setTrial(prev => prev === trial ? null : prev);
      setTrialKey(key => key + 1);
      setScope("全部"); setTab(prev => prev === "calculator" ? "watch" : prev);
    }
    return saved;
  };
  const handleCurrencyToggle = (currency: CurrencyCode) => {
    if (currency === current.current.currency) return;
    setAlerts([]);
    setScope("全部");
    setTrial(null);
    setMonitoring(false);
    persistState({ ...current.current, currency });
  };
  const items = state.ledger.filter(i => i.currency === state.currency).map(i => timedStatus(i, now));
  const lockedCount = items.filter((i) => i.status === "locked").length;
  const midnight = nextLocalMidnight(now);
  const unlockingToday = items.reduce((sum, row) => sum + (unlocksToday(row, now, midnight) ? row.quantity : 0), 0);
  const notify = (line: string) => {
    const note = new Date().toLocaleTimeString("zh-CN") + "　" + line;
    setAlerts(old => [note, ...old].slice(0, 30));
  };
  const { controls, announceHits } = useWatchAlerts(notify);
  const renderLedger = (batches: LedgerItem[], manage = false) =>
    <LedgerView key={ledgerRevision} nowMs={now} allLedger={state.ledger} watch={state.watchlist ?? []}
      items={items} batches={batches} manage={manage} currency={state.currency}
      openBackup={() => setSettingsPage("数据备份")} onChange={handleLedgerChange}/>;

  return (
    <div className="h-screen overflow-hidden bg-slate-950 text-slate-100 flex">
      {/* Compact Sidebar */}
      <aside className="app-nav w-48 xl:w-56 overflow-y-auto shrink-0 border-r border-slate-800/80 bg-slate-950/90 flex flex-col justify-between p-3 gap-5">
        <div className="space-y-6">
          <div className="px-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-sky-400 to-indigo-600 flex items-center justify-center font-bold text-slate-950 shadow-lg shadow-sky-500/20">
                <ChartNoAxesCombined size={21} aria-hidden="true"/>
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
              ["选品与试算", ["market","calculator"]],
              ["资产管理", ["watch","ledger"]],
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
                    {key === "watch" && lockedCount > 0 && (
                      <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                        {lockedCount}
                      </span>
                    )}
                  </button>
                );
              })}
              {group === "工具" && <button type="button" aria-haspopup="dialog" onClick={() => setSettingsPage("通用")}
                className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-sm font-medium text-slate-400 hover:bg-slate-900 hover:text-slate-100">
                <Settings size={16} aria-hidden="true"/>设置
              </button>}
            </div>)}
          </nav>
        </div>

        <button className="flex items-center gap-2 border-t border-slate-800 px-2 pt-4 text-xs text-slate-400 hover:text-sky-300"
          aria-haspopup="dialog" onClick={() => setSettingsPage("通用")}>
          <ShieldCheck size={15}/>当前币种 <strong className="ml-auto text-sky-300">{state.currency}</strong>
        </button>
      </aside>

      {/* Main Content */}
      <main className="min-w-0 flex-1 overflow-y-auto p-4 lg:p-6 xl:p-7">
        <div className="max-w-[1480px] mx-auto">
          {error && <div role="alert" className="mb-4 rounded-lg bg-rose-950 p-3 text-rose-200">{error}
            {(!loaded || retrySettings) && <button className="ml-3 underline" disabled={saving}
              onClick={() => loaded ? persistState(current.current) : location.reload()}>重试</button>}
          </div>}
          {alerts.length > 0 && <div role="status" className="mb-4 rounded-lg bg-slate-900 border border-sky-900 p-3 text-sm">
            <div className="flex justify-between gap-3 text-sky-200">
              <button className="cursor-pointer text-left break-words" onClick={() => {setScope("全部"); setTab("watch");}}>{alerts[0]}</button>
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
                  credential={credential} openSettings={openSettings} onBusyChange={setMarketBusy}
                  now={now} watch={state.watchlist ?? []} target={state.target_discount}
                  unlockingToday={unlockingToday} openLedger={() => {setScope("今日解冻"); setTab("watch");}}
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
              <div hidden={tab !== "watch"}>
                <PageFrame><WatchView key={state.currency} currency={state.currency} now={now}
                  openSettings={openSettings} csEnabled={!!credential?.enabled} onBusyChange={setWatchBusy}
                  target={state.target_discount}
                  scope={scope} setScope={setScope}
                  renderLedger={renderLedger} onSale={handleLedgerChange} announceHits={announceHits}
                  settings={watch} openMonitoring={() => setSettingsPage("监控与通知")}
                  ledger={items} monitoring={monitoring} setMonitoring={setMonitoring}
                  notify={notify}
                  items={(state.watchlist ?? []).filter(i => i.currency === state.currency)}
                  change={rows => {
                    const latest = current.current;
                    const known = new Set(state.watchlist?.map(i => i.id));
                    const other = (latest.watchlist ?? []).filter(i => i.currency !== state.currency || !known.has(i.id));
                    persistState({ ...latest, watchlist: [...other, ...rows] });
                  }}
                /></PageFrame>
              </div>
              {(tab === "ledger" || visited.has("ledger")) && <div hidden={tab !== "ledger"} className="space-y-5">
                <PageFrame><SalesReview key={state.currency} now={Math.max(now, Date.now())} items={items} currency={state.currency} renderLedger={renderLedger}/></PageFrame>
              </div>}
              {tab === "plugins" && <PageFrame><PluginsView targetDiscount={state.target_discount} /></PageFrame>}
            </>
          )}
        </div>
      </main>
      {settingsPage && <SettingsDialog page={settingsPage} setPage={setSettingsPage}
        target={state.target_discount} onTarget={value=>void persistState({...current.current,target_discount:value})}
        credential={credential} onChange={setCredential} currency={state.currency} onCurrencyChange={handleCurrencyToggle}
        steam={steamControls} checking={watch.checking} intervalPicker={watch.intervalPicker}
        notifications={controls} backups={loaded ? <BackupSettings key={state.currency} items={items}
          currency={state.currency} onChange={handleLedgerChange}/> : <p>台账尚未载入</p>}
        busy={marketBusy || watchBusy} writing={saving || !loaded} close={() => setSettingsPage(null)}/>}
    </div>
  );
}
