import React, { useEffect, useMemo, useRef, useState } from "react";
import { CurrencyCode, GAME_PRESETS, LedgerItem, MarketPriceResult, WatchItem } from "../types";
import { scheduleRefresh, checkWatchRoutes, checkWatchPrices, watchPriceAlerts, watchPriceHit,
  createWatchItem, fromHoldings, quoteFile, mergeWatch, rankWatch, refreshBatch,
  isSkinportCost, applySkinportCost, domesticTracking, trackDomestic, applyDomesticBook, listingFromBook, listingHistory, type DomesticPlatform, type WatchBasis } from "../utils/watch";
import type { Offer } from "../utils/market";
import { calcFromBuyerPrice, formatMoney } from "../utils/steamFee";
import { fetchSteamMarketPrice, skinportPrices, csqaqStatus, csqaqQuotes, csqaqWatchBook,
  fetchSteamOfficialHistory, isTauriRuntime, readMySteamInventory, sendDesktopNotification, type SteamOfficialHistory } from "../utils/tauriBridge";
import { groupInventory, type InventoryAsset } from "../utils/steamImport";
import { reduceForPlot, pathFor } from "../utils/csqaqHistory";
import { forecastWeek } from "../utils/weekForecast";
import { itemArt } from "../utils/itemArt";
import { displayItemName } from "../utils/itemNames";
import { ItemThumbnail } from "./ItemPicture";

interface Props {
  ledger: LedgerItem[];
  monitoring: boolean;
  setMonitoring: (active: boolean) => void;
  notify: (line: string) => void;
  items: WatchItem[];
  currency: CurrencyCode;
  now: number;
  target: number;
  change: (rows: WatchItem[]) => void;
}

const field = "bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-sm text-slate-100";
const button = "cursor-pointer rounded-md px-3 py-2 text-sm bg-slate-800 hover:bg-slate-700 disabled:opacity-40";
const action = "cursor-pointer text-sky-300 hover:underline disabled:opacity-40";
const stamp = (time: string) => new Date(time).toLocaleString("zh-CN", { hour12: false });
const popularCases = ["Revolution Case", "Dreams & Nightmares Case", "Kilowatt Case",
  "Recoil Case", "Fracture Case", "Snakebite Case"];
const historyRanges = [30, 90, 180] as const;
type HistoryDays = typeof historyRanges[number];

function LocalHistory({ item }: { item: WatchItem }) {
  const points = listingHistory(item);
  if (points.length < 2) return <p className="p-4 text-slate-400">至少刷新成功两次后显示趋势。</p>;
  const prices = points.map(p => p.price);
  const low = Math.min(...prices), high = Math.max(...prices);
  const start = Date.parse(points[0].time);
  const duration = Date.parse(points[points.length - 1].time) - start;
  const coords = points.map(p => ({
    x: 6 + 588 * (Date.parse(p.time) - start) / Math.max(1, duration),
    y: high === low ? 45 : 84 - 78 * (p.price - low) / (high - low),
  }));
  const delta = (prices[prices.length - 1] / prices[0] - 1) * 100;
  return <div className="px-5 py-4 bg-slate-950">
    <div className="flex flex-wrap gap-5 mb-2 text-slate-300">
      <span>本地采样 {points.length} 次</span>
      <span>最低 {formatMoney(low,item.currency)}</span><span>最高 {formatMoney(high,item.currency)}</span>
      <span>首尾变化 {delta.toFixed(2)}%</span>
    </div>
    <svg viewBox="0 0 600 90" className="w-full h-28" role="img" aria-label="按采集时间绘制的最低寄售价">
      {[6,45,84].map(y => <path key={y} d={`M6 ${y} H594`} stroke="#1e293b"/>)}
      <polyline points={coords.map(p => p.x + "," + p.y).join(" ")} stroke="#38bdf8" strokeWidth="2" fill="none"/>
      {coords.map((p,i) => <circle key={i} cx={p.x} cy={p.y} r="3" fill="#bae6fd">
        <title>{stamp(points[i].time)} · {formatMoney(prices[i],item.currency)}</title>
      </circle>)}
    </svg>
    <div className="flex justify-between text-slate-400"><span>{stamp(points[0].time)}</span><span>{stamp(points[points.length-1].time)}</span></div>
  </div>;
}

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

function History({ item }: { item: WatchItem }) {
  const [days, setDays] = useState<HistoryDays>(180);
  const [histories, setHistories] = useState<Partial<Record<HistoryDays, SteamOfficialHistory>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const history = histories[days];
  const forecastHistory = histories[180] ?? history;
  const result = useMemo(() => forecastHistory && forecastWeek(
    { listing: forecastHistory.price_points, bid: [], volume: forecastHistory.volume_points }, Date.now(), "listing"),
    [forecastHistory]);
  const officialMoney = (data: SteamOfficialHistory, value: number) =>
    data.currency_prefix + value.toFixed(2) + data.currency_suffix;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await fetchSteamOfficialHistory(item.appid, item.name, days);
      setHistories(old => ({ ...old, [days]: data }));
    } catch (err) { setError(String(err)); }
    finally { setLoading(false); }
  }

  return <div className="border-t border-slate-800 bg-slate-950">
    <LocalHistory item={item}/>
    <section className="space-y-3 border-t border-slate-800 px-5 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto text-sm font-semibold">Steam 官方历史走势与第 7 天预估</h3>
        <select aria-label="Steam 官方历史时间范围" className={field} value={days} disabled={loading}
          onChange={e => { setDays(Number(e.target.value) as HistoryDays); setError(""); }}>
          {historyRanges.map(range => <option key={range} value={range}>{range}天</option>)}
        </select>
        <button className={button} disabled={loading} onClick={load}>
          {loading ? "加载中…" : "加载 Steam 官方历史"}
        </button>
      </div>
      {error && <p role="status" className="text-amber-300">{error}</p>}
      {history && <OfficialChart history={history} money={value => officialMoney(history, value)}/>}
      {forecastHistory && result && <div className="rounded-md bg-slate-900 px-3 py-2 text-slate-300">
        {result.forecast ? <>
          <strong className="text-sky-300">第 7 天预估 {officialMoney(forecastHistory, result.forecast.price)}</strong>
          <span> · 区间 [{officialMoney(forecastHistory, result.forecast.low)}, {officialMoney(forecastHistory, result.forecast.high)}]</span>
          <span> · 预计到手 {officialMoney(forecastHistory, calcFromBuyerPrice(result.forecast.price, item.rate).sellerReceives)}</span>
        </> : <span>第 7 天暂无法预估 · {result.reason}</span>}
        <span className="ml-2 text-slate-400">基于 {forecastHistory.days} 天官方历史</span>
      </div>}
    </section>
  </div>;
}

export function WatchView({ items, currency, now, target, change, ledger, monitoring, setMonitoring, notify }: Props) {
  const [text, setText] = useState("");
  const [game, setGame] = useState(730);
  const [rate, setRate] = useState(0.1);
  const [limit, setLimit] = useState(String(target));
  const [only, setOnly] = useState(false);
  const [basis, setBasis] = useState<WatchBasis>("listing");
  const [volume, setVolume] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState("");
  const [remove, setRemove] = useState("");
  const [editing, setEditing] = useState(!items.length);
  const [minutes, setMinutes] = useState(10);
  const [nextAt, setNextAt] = useState(0);
  const [file, setFile] = useState(false);
  const [importing, setImporting] = useState(false);
  const [invPicker, setInvPicker] = useState<Array<{
    name: string;
    zh_name: string | null;
    quantity: number;
    trade_protected: boolean;
    icon_url: string | null;
  }> | null>(null);
  const [invSelected, setInvSelected] = useState<Set<string>>(() => new Set());
  const [invQuery, setInvQuery] = useState("");
  const [priceEditor, setPriceEditor] = useState("");
  const [sound, setSound] = useState(false);
  const [desktop, setDesktop] = useState(false);
  const [requestingPermission, setRequestingPermission] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const alertOptions = useRef({ sound: false, desktop: false });
  const importingInventory = useRef(false);
  const inventoryDestination = useRef({ items, change });
  const matched = useRef(new Set<string>());
  const running = useRef(false);
  const stop = useRef(false);
  const mounted = useRef(true);
  const rulesValid = Number(limit) > 0 && Number.isInteger(Number(volume)) && Number(volume) >= 0;
  const locked = busy || importing;
  useEffect(() => { inventoryDestination.current = { items, change }; }, [items, change]);
  useEffect(() => {
    for (const id of matched.current) {
      if (id.endsWith(":listing") || id.endsWith(":bid")) matched.current.delete(id);
    }
  }, [limit, volume]);
  useEffect(() => {
    if (!monitoring || locked || !nextAt || !items.length) return;
    return scheduleRefresh(nextAt, () => refresh(items));
  }, [monitoring, locked, nextAt, items]);
  function pause() {
    stop.current = true;
    setMonitoring(false);
    setNextAt(0);
    setMessage("已停止监控，本轮未完成的请求结果将忽略。");
  }

  function importHoldings() {
    const { added, conflicts } = fromHoldings(items, ledger, currency);
    if (added.length) {
      change([...items, ...added]);
      setEditing(false);
    }
    setMessage(`新增 ${added.length} 件，跳过 ${conflicts} 件费率冲突的饰品。仅添加尚未自选的未售持仓，不覆盖原成本。`);
  }

  async function importInventory() {
    if (running.current || importingInventory.current) return;
    importingInventory.current = true;
    setImporting(true);
    setMessage("正在读取 Steam CS2 库存…");
    try {
      let cursor: string | null = null;
      const cursors = new Set<string | null>();
      const assets: InventoryAsset[] = [];
      let unreadable = 0;
      do {
        if (cursors.has(cursor)) throw new Error("Steam 返回了重复的库存分页，请重试");
        cursors.add(cursor);
        const page = await readMySteamInventory(cursor);
        if (!mounted.current) return;
        assets.push(...page.items);
        unreadable += page.skipped;
        cursor = page.next;
      } while (cursor);
      const merged = new Map<string, { name: string; zh_name: string | null; quantity: number; trade_protected: boolean; icon_url: string | null }>();
      for (const group of groupInventory(assets)) {
        if (!group.marketable && !group.trade_protected) continue;
        const prev = merged.get(group.name);
        if (prev) {
          prev.quantity += group.quantity;
          prev.trade_protected ||= !!group.trade_protected;
          if (!prev.icon_url && group.icon_url) prev.icon_url = group.icon_url;
          if (!prev.zh_name && group.zh_name) prev.zh_name = group.zh_name;
        } else {
          merged.set(group.name, {
            name: group.name,
            zh_name: group.zh_name ?? null,
            quantity: group.quantity,
            trade_protected: !!group.trade_protected,
            icon_url: group.icon_url ?? null,
          });
        }
      }
      const list = [...merged.values()].sort((a, b) => {
        if (a.trade_protected !== b.trade_protected) return a.trade_protected ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      const { items: currentItems } = inventoryDestination.current;
      const watched = new Set(currentItems.filter(item => item.appid === 730 && item.currency === currency).map(item => item.name));
      // Pre-select only 7-day protected items that aren't already in watchlist; user can adjust before importing.
      const preselected = new Set(list.filter(g => g.trade_protected && !watched.has(g.name)).map(g => g.name));
      setInvPicker(list);
      setInvSelected(preselected);
      setInvQuery("");
      setMessage(
        list.length
          ? `已读取 ${list.length} 种可监控 CS2 饰品（请勾选需要加入自选的项目后点击确认导入）。` + (unreadable ? `另有 ${unreadable} 件无法识别。` : "")
          : "未找到可上架或处于 7 天交易保护期的 CS2 饰品。"
      );
    } catch (err) {
      if (mounted.current) setMessage("库存读取失败 · " + String(err));
    } finally {
      importingInventory.current = false;
      if (mounted.current) setImporting(false);
    }
  }

  function confirmInventoryImport() {
    if (!invPicker) return;
    const { items: currentItems, change: commitInventory } = inventoryDestination.current;
    const watched = new Set(currentItems.filter(item => item.appid === 730 && item.currency === currency).map(item => item.name));
    const chosen = invPicker.filter(g => invSelected.has(g.name) && !watched.has(g.name));
    if (!chosen.length) {
      setMessage("请至少勾选一件尚未在自选中的饰品。");
      return;
    }
    const added = chosen.map(g => ({
      ...createWatchItem(g.name, currency, 730, 0.1),
      zh_name: g.zh_name,
      icon_url: g.icon_url,
    }));
    commitInventory([...currentItems, ...added]);
    setInvPicker(null);
    setInvSelected(new Set());
    setMessage(`已从库存导入 ${added.length} 种饰品到自选，点击「刷新全部」即可获取最新行情。`);
  }

  async function toggleSound(enabled: boolean) {
    if (!enabled) {
      alertOptions.current.sound = false;
      setSound(false);
      return;
    }
    try {
      const context = audio.current ??= new AudioContext();
      await context.resume();
      if (!mounted.current) return;
      alertOptions.current.sound = true;
      setSound(true);
    } catch { setMessage("当前环境无法启用提示音。"); }
  }

  async function toggleDesktop(enabled: boolean) {
    if (!enabled) {
      alertOptions.current.desktop = false;
      setDesktop(false);
      return;
    }
    if (isTauriRuntime()) {
      setRequestingPermission(true);
      try {
        await sendDesktopNotification("Steam 挂刀助手", "桌面通知已开启，自选达标或到价时会在此提醒");
        if (!mounted.current) return;
        alertOptions.current.desktop = true;
        setDesktop(true);
        setMessage("已开启 Windows 桌面通知，并已发送一条测试提醒。");
      } catch (err) {
        if (mounted.current) setMessage("无法开启桌面通知 · " + String(err));
      } finally {
        if (mounted.current) setRequestingPermission(false);
      }
      return;
    }
    if (typeof Notification === "undefined") return;
    setRequestingPermission(true);
    try {
      const permission = Notification.permission === "default"
        ? await Notification.requestPermission() : Notification.permission;
      if (!mounted.current) return;
      alertOptions.current.desktop = permission === "granted";
      setDesktop(alertOptions.current.desktop);
      if (permission !== "granted") setMessage("未获得桌面通知权限。");
    } catch { setMessage("当前环境无法启用桌面通知。"); }
    finally { if (mounted.current) setRequestingPermission(false); }
  }

  function announceHits(hits: string[]) {
    for (const hit of hits) notify("刷新时达标　" + hit);
    if (!hits.length) return;
    const context = audio.current;
    if (alertOptions.current.sound && context?.state === "running") {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime;
      oscillator.frequency.setValueAtTime(660, start);
      oscillator.frequency.setValueAtTime(880, start + 0.08);
      gain.gain.setValueAtTime(0.12, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.25);
    }
    if (alertOptions.current.desktop) {
      if (isTauriRuntime()) {
        void sendDesktopNotification("Steam 挂刀助手 · 自选提醒", hits.join("\n")).catch(() => {});
      } else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try { new Notification("自选监控", { body: hits.join("\n") }); }
        catch { /* The app's alert feed remains available if the host rejects desktop delivery. */ }
      }
    }
  }

  function readQuotes(input: HTMLInputElement) {
    const selected = input.files?.[0];
    input.value = "";
    if (!selected) return;
    if (selected.size > 500000) return setMessage("文件过大，请按每批 100 条拆分");
    const reader = new FileReader();
    reader.onload = () => {
      try {
        setText(quoteFile(String(reader.result)));
        setFile(true);
        setMessage("已载入预览，请核对币种、游戏与费率后保存。");
      } catch (error) { setMessage(String(error)); }
    };
    reader.onerror = () => setMessage("无法读取报价文件");
    reader.readAsText(selected);
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop.current = true;
      if (audio.current) void audio.current.close().catch(() => {});
      audio.current = null;
    };
  }, []);
  const ranked = rankWatch(items, now, basis);
  const meets = (r: number) => rulesValid && Number.isFinite(r) && r <= Number(limit);
  const visible = ranked.filter(row => (!only || meets(row.ratio)) &&
    (!Number(volume) || (row.listingFresh && (row.last?.volume ?? -1) >= Number(volume))));
  const money = (value: number) => formatMoney(value, currency);

  function add() {
    try {
      const next = mergeWatch(items, text, currency, game, rate, file ? "文件报价" : "手填", !file);
      setFile(false);
      change(next);
      setMessage("已保存自选，新增 " + (next.length-items.length) + " 件。请刷新行情。");
      setText("");
      setEditing(false);
    } catch (e) { setMessage(String(e)); }
  }

  function removeItem(item: WatchItem) {
    if (items.length === 1) pause();
    for (const key of ["listing", "bid", "target_sell", "stop_loss"]) matched.current.delete(item.id + ":" + key);
    change(items.filter(row => row.id !== item.id));
    setRemove("");
    setMessage("已移除 " + item.name);
  }

  function savePrices(event: React.FormEvent<HTMLFormElement>, item: WatchItem) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const price = (key: string) => {
      const value = String(fields.get(key) ?? "").trim();
      return value ? Number(value) : null;
    };
    const cost = price("cost");
    const target_sell_price = price("target_sell_price");
    const stop_loss_price = price("stop_loss_price");
    if ([cost, target_sell_price, stop_loss_price].some(value =>
      value !== null && (!Number.isFinite(value) || value <= 0 || value >= 1e12))) {
      setMessage("请输入有效的正数价格，留空可清除提醒。");
      return;
    }
    const next = { ...item, target_sell_price, stop_loss_price };
    if (cost !== null && (cost !== item.cost || item.cost_source !== "手填")) {
      Object.assign(next, { cost, cost_source: "手填", cost_fetched_at: null, cost_error: null, watch_bid: null });
    }
    for (const { field, key } of watchPriceAlerts) {
      if ((item[field] ?? null) !== next[field]) matched.current.delete(item.id + ":" + key);
    }
    change(items.map(row => row.id === item.id ? next : row));
    setPriceEditor("");
    setMessage("已保存 " + item.name + " 的价格设置。");
  }

  function changeDomestic(item: WatchItem, platform: DomesticPlatform) {
    const next = trackDomestic(item, platform);
    if (next === item) return;
    matched.current.delete(item.id + ":listing");
    matched.current.delete(item.id + ":bid");
    change(items.map(row => row.id === item.id ? next : row));
    setMessage("已选择跟踪 " + platform + "。下一轮刷新时核验买价，不会沿用另一平台报价。");
  }

  async function refresh(batch: WatchItem[]) {
    if (running.current || importingInventory.current || !batch.length) return;
    running.current = true;
    stop.current = false;
    setBusy(true);
    let rows = items;
    let count = 0;
    let limited = false;
    let hasUsableBid = false;
    try {
      const skinportRows = batch.filter(isSkinportCost);
      let offers: Record<string, Offer> = {};
      if (skinportRows.length) {
        setMessage("正在获取 Skinport 可交易库存…");
        try {
          offers = await skinportPrices(currency, [...new Set(skinportRows.map(row => row.name))]);
        } catch {
          // Steam and fixed-cost rows can still refresh; never rank an unverified buy quote.
        }
        if (stop.current) return;
        const selected = new Set(skinportRows.map(row => row.id));
        const stamp = Date.now();
        rows = rows.map(row => selected.has(row.id) ? applySkinportCost(row, offers[row.name], stamp) : row);
      }
      const domesticNames = [...new Set(batch.filter(domesticTracking).map(row => row.name))];
      const available = new Map<string, { found: boolean; error?: string }>();
      if (domesticNames.length) {
        setMessage("正在核对 BUFF／悠悠有品报价来源…");
        let enabled = false;
        let statusError = "请先在行情大厅填入 CSQAQ 令牌";
        try { enabled = await csqaqStatus(); }
        catch (err) { statusError = String(err); }
        if (stop.current) return;
        for (let i = 0; i < domesticNames.length && !stop.current; i += 50) {
          const names = domesticNames.slice(i, i + 50);
          if (!enabled) {
            names.forEach(name => available.set(name, { found: false, error: statusError }));
            continue;
          }
          try {
            const ids = await csqaqQuotes(names);
            names.forEach(name => available.set(name, { found: Object.prototype.hasOwnProperty.call(ids, name) }));
          } catch (err) {
            names.forEach(name => available.set(name, { found: false, error: String(err) }));
          }
        }
      }
      const selected = new Set(batch.map(row => row.id));
      const listings = new Map<string, MarketPriceResult>();
      const result = await refreshBatch(rows.filter(row => selected.has(row.id)), async item => {
        setMessage("核对 " + (++count) + "/" + batch.length + "　" + item.name);
        if (!domesticTracking(item)) return fetchSteamMarketPrice(item.appid, item.name, currency, true);
        const listing = listings.get(item.id);
        if (!listing) throw new Error("CSQAQ 暂无有效 Steam 挂牌报价");
        return listing;
      }, next => {
        rows = rows.map(row => row.id === next.id ? next : row);
        limited = !domesticTracking(next) && !!next.error?.includes("429");
        const stamp = Date.now();
        hasUsableBid ||= Number.isFinite(rankWatch([next], stamp)[0].bidRatio);
        const hits = checkWatchPrices(next, stamp, matched.current);
        if (rulesValid) hits.push(...checkWatchRoutes(next, stamp, Number(limit), Number(volume), matched.current));
        announceHits(hits);
      }, () => stop.current, async item => {
        if (!domesticTracking(item)) return item;
        const entry = available.get(item.name);
        if (!entry?.found) return applyDomesticBook(item, null, Date.now(), entry?.error);
        setMessage("正在核验 " + item.name + " 的国内买价和 Steam 最高求购…");
        try {
          const book = await csqaqWatchBook(item.name);
          const checkedAt = Date.now();
          const listing = listingFromBook(item, book, checkedAt);
          if (listing) listings.set(item.id, listing);
          return applyDomesticBook(item, book, checkedAt);
        } catch (err) {
          return applyDomesticBook(item, null, Date.now(), String(err));
        }
      });
      if (stop.current) return;
      const domesticOnly = batch.length > 0 && batch.every(domesticTracking);
      if (limited || (result.failures === batch.length && !hasUsableBid && !domesticOnly)) {
        setMonitoring(false);
        setNextAt(0);
        notify(limited ? "Steam 限流，已停止刷新，请稍后重试" : "本轮全部失败，已停止刷新，请检查行情页");
      } else {
        setNextAt(Date.now() + minutes * 60000);
      }
      setMessage(`${result.done < batch.length ? "已停止" : "刷新结束"}，完成 ${result.done}/${batch.length}，失败 ${result.failures} 件。`);
    } finally {
      running.current = false;
      if (mounted.current) {
        // Commit collected rows together instead of rewriting the full state per quote.
        if (rows !== items) change(rows);
        setBusy(false);
      }
    }
  }

  return <div className="space-y-5 text-slate-200">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-bold">自选行情与排行 <span className="text-sm text-slate-400">{currency}</span></h2>
      <div className="flex gap-2">
        <button disabled={locked} className={button} onClick={() => setEditing(!editing)}>{editing ? "收起录入" : "添加 / 批量改价"}</button>
        {busy ? <button className={button} onClick={pause}>停止刷新</button>
          : <button className="bg-sky-400 text-slate-950 font-semibold py-2 px-4 text-sm rounded-md cursor-pointer disabled:opacity-40"
              disabled={locked || !items.length} onClick={() => refresh(items)}>刷新全部 ({items.length})</button>}
      </div>
    </header>
    <section className="rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <strong className={monitoring ? "text-emerald-300" : "text-slate-200"}>{monitoring ? "自动监控中" : "定时监控"}</strong>
        <select className={field} aria-label="刷新周期" disabled={monitoring || busy} value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
          {[5,10,15,30,60].map(m => <option key={m} value={m}>每轮结束 {m} 分钟后</option>)}
        </select>
        <button className={button} disabled={!monitoring && (locked || !items.length || !rulesValid)}
          onClick={() => {
            if (monitoring) return pause();
            for (const id of matched.current) {
              if (id.endsWith(":listing") || id.endsWith(":bid")) matched.current.delete(id);
            }
            setMonitoring(true);
            refresh(items);
          }}>{monitoring ? "停止监控" : "立即开始监控"}</button>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={sound} disabled={typeof AudioContext === "undefined"}
            onChange={e => void toggleSound(e.target.checked)}/>提示音
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={desktop} disabled={requestingPermission || (!isTauriRuntime() && typeof Notification === "undefined")}
            onChange={e => void toggleDesktop(e.target.checked)}/>桌面通知
        </label>
        <button className={action+" ml-auto"} disabled={locked} onClick={importHoldings}>从台账添加持仓</button>
        <button className={action} disabled={locked} onClick={() => void importInventory()}>
          {importing ? "正在导入库存…" : "从我的库存导入自选"}
        </button>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-400">
        {monitoring && !busy && nextAt > 0 && <span className="text-sky-300">下次查询 {new Date(nextAt).toLocaleTimeString("zh-CN")}　</span>}
        挂牌与最高求购分别提醒，缺价、过期或数据时间未知时不提醒。切换页面继续监控，切换币种或退出停止。持仓成本为导入时的加权均价，不随台账更新。
      </p>
    </section>
    {invPicker && (() => {
      const watchedSet = new Set(items.filter(i => i.appid === 730 && i.currency === currency).map(i => i.name));
      const qLower = invQuery.trim().toLowerCase();
      const filtered = invPicker.filter(g =>
        g.name.toLowerCase().includes(qLower) ||
        displayItemName(g.name, g.zh_name).toLowerCase().includes(qLower)
      );
      const selectedCount = invPicker.filter(g => invSelected.has(g.name) && !watchedSet.has(g.name)).length;
      return <div className="rounded-xl border border-sky-700/40 bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-slate-100">勾选要加入自选的 CS2 库存饰品（默认仅预选保护期饰品）</div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button type="button" className={button}
              onClick={() => setInvSelected(new Set(filtered.filter(g => g.trade_protected && !watchedSet.has(g.name)).map(g => g.name)))}>
              仅选保护期
            </button>
            <button type="button" className={button}
              onClick={() => setInvSelected(new Set(filtered.filter(g => !watchedSet.has(g.name)).map(g => g.name)))}>
              全选未添加
            </button>
            <button type="button" className={button} onClick={() => setInvSelected(new Set())}>清空</button>
            <button type="button" className={button} onClick={() => { setInvPicker(null); setInvSelected(new Set()); }}>取消</button>
            <button type="button" disabled={selectedCount === 0} onClick={confirmInventoryImport}
              className="rounded-md bg-sky-400 hover:bg-sky-300 px-3 py-2 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-40">
              确认导入 ({selectedCount})
            </button>
          </div>
        </div>
        <input value={invQuery} onChange={e => setInvQuery(e.target.value)}
          placeholder="搜索库存饰品名…" className={field + " w-full"} />
        <div className="max-h-64 overflow-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pr-1">
          {filtered.map(g => {
            const exists = watchedSet.has(g.name);
            const checked = !exists && invSelected.has(g.name);
            return <label key={g.name}
              className={`flex items-center gap-2.5 rounded-lg border p-2 text-xs transition-colors ${
                exists ? "border-slate-800 bg-slate-950/40 opacity-50 cursor-not-allowed"
                : checked ? "border-sky-500/70 bg-sky-500/10 cursor-pointer"
                : "border-slate-800 bg-slate-950/60 hover:border-slate-600 cursor-pointer"
              }`}>
              <input type="checkbox" disabled={exists} checked={checked}
                onChange={() => setInvSelected(prev => {
                  const next = new Set(prev);
                  if (next.has(g.name)) next.delete(g.name);
                  else next.add(g.name);
                  return next;
                })} className="accent-sky-400 shrink-0" />
              <ItemThumbnail source={itemArt(g.name, g.icon_url)} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-slate-100" title={g.name}>{displayItemName(g.name, g.zh_name)}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span>×{g.quantity}</span>
                  {g.trade_protected && <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">保护期</span>}
                  {exists && <span className="text-slate-500">已在自选</span>}
                </div>
              </div>
            </label>;
          })}
          {!filtered.length && <p className="col-span-full py-4 text-center text-xs text-slate-400">没有匹配的库存饰品。</p>}
        </div>
      </div>;
    })()}
    {editing && <div className="rounded-xl bg-slate-900 p-4 space-y-3">
      <div className="space-y-2">
        <p className="text-sm text-slate-300">热门挂刀箱子一键添加</p>
        <div className="flex flex-wrap gap-2">
          {popularCases.map(name => {
            const item = items.find(row => row.appid === 730 && row.currency === currency && row.name === name);
            return <button key={name} type="button" aria-pressed={!!item} disabled={locked}
              className={"rounded-full border px-3 py-1 text-xs disabled:opacity-40 " +
                (item ? "border-sky-600 bg-sky-950 text-sky-200" : "border-slate-700 text-slate-300 hover:border-sky-600")}
              onClick={() => {
                if (item) return removeItem(item);
                change([...items, createWatchItem(name, currency, 730, 0.1)]);
                setMessage("已添加 " + displayItemName(name) + "，请刷新行情。");
              }}>{item ? "✓ " : "+ "}{displayItemName(name)}</button>;
          })}
        </div>
      </div>
      <label className="block text-sm" htmlFor="watch-input">每行填写 Steam 市场链接或英文市场全名，可在空格或 Tab 后附买入单价（{currency}）。名称以空格加数字结尾时，请用市场链接。</label>
      <textarea id="watch-input" rows={3} className={field+" w-full font-mono"} value={text}
        onChange={e => { setText(e.target.value); setFile(false); }} placeholder={"Revolution Case  1.80\nFracture Case  2.35"}/>
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="cursor-pointer text-sky-300">预览 CSV / TSV
          <input type="file" className="hidden" accept=".csv,.tsv" onChange={e => readQuotes(e.currentTarget)}/>
        </label>
        <select aria-label="游戏" value={game} className={field} onChange={e => setGame(Number(e.target.value))}>
          {GAME_PRESETS.map(g => <option key={g.appid} value={g.appid}>{g.label}</option>)}
        </select>
        <select aria-label="发行商费率" value={rate} className={field} onChange={e => setRate(Number(e.target.value))}>
          {[0,0.05,0.1].map(r => <option key={r} value={r}>发行商费率 {r*100}%</option>)}
        </select>
        <span className="text-slate-400">链接自动识别游戏，整批使用所选费率</span>
        <button className={button+" ml-auto"} disabled={locked || !text.trim()} onClick={add}>保存自选</button>
      </div>
    </div>}
    {!rulesValid && <p className="text-amber-300 text-sm">请输入正数目标比例和非负整数成交量。</p>}
    <div role="status" className="text-sm text-sky-300 break-words">{message}</div>
    <div className="flex flex-wrap gap-4 text-xs items-center text-slate-300">
      <label>目标比例 <input className={field+" w-20"} type="number" step="0.01" min="0" disabled={busy} value={limit} onChange={e => setLimit(e.target.value)}/></label>
      <label className="flex gap-2"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)}/>仅看达标</label>
      <label>最低日成交量 <input className={field+" w-20"} type="number" min="0" placeholder="不限" disabled={busy} value={volume} onChange={e => setVolume(e.target.value)}/></label>
      <label>排行口径 <select aria-label="自选排行口径" className={field} value={basis} onChange={e => setBasis(e.target.value as WatchBasis)}>
        <option value="listing">Steam 挂牌</option><option value="bid">Steam 最高求购</option>
      </select></label>
      <span className="ml-auto text-emerald-300">{visible.filter(r => meets(r.ratio)).length} 件达标</span>
    </div>
    <div className="overflow-x-auto rounded-lg border border-slate-800">
      <table className="w-full text-right text-xs tabular-nums">
        <thead className="bg-slate-900 text-slate-400"><tr>
          {["饰品","买入","Steam 挂牌","Steam 最高求购","日成交量","操作"].map((h,i) =>
            <th key={h} className={"px-2 py-3 whitespace-nowrap font-medium "+(!i ? "text-left pl-4":"")}>{h}</th>)}
        </tr></thead>
        <tbody>{visible.map(({item,last,net,listingFresh,listingRatio,bid,bidNet,bidRatio,costStale}) => <React.Fragment key={item.id}>
          <tr className="border-t border-slate-800 hover:bg-slate-900/70">
            <td className="pl-4 py-4 text-left min-w-40 max-w-64 break-words">
              <div className="flex items-center gap-2">
                <ItemThumbnail source={itemArt(item.name, item.icon_url)}/>
                <div className="min-w-0">
                  {(() => {
                    const zh = displayItemName(item.name, item.zh_name);
                    return <>
                      <button className="font-semibold text-sm text-left cursor-pointer hover:text-sky-300" onClick={() => setExpanded(expanded === item.id ? "" : item.id)}>{zh}</button>
                      {zh !== item.name && <div className="text-[11px] text-slate-500 truncate" title={item.name}>{item.name}</div>}
                    </>;
                  })()}
                  <div className="mt-1 text-slate-400">{GAME_PRESETS.find(g => g.appid === item.appid)?.label ?? item.appid} · {item.rate * 100}%</div>
                  {item.error && <p className="mt-1 text-amber-300">{item.error}</p>}
                </div>
              </div>
            </td>
            <td className="px-2">{item.cost > 0 ? (costStale ? "上次 " : "") + money(item.cost) : "—"}
              <div className="text-[11px] text-slate-400">{isSkinportCost(item) ? "Skinport" : item.cost_source ?? "手填"}
                {item.cost_fetched_at ? " · " + stamp(item.cost_fetched_at) : ""}</div>
              {costStale && <div className="text-[11px] text-amber-300">{item.cost_error ?? "买入报价待核验"}，不参与排行</div>}
            </td>
            <td className="px-2 py-2">{last ? <>
              <div>{listingFresh ? "" : "上次 "}{money(last.price)}</div>
              {listingFresh && <div>预计到手 {money(net)}</div>}
              <div className={meets(listingRatio) ? "text-emerald-300" : "text-slate-400"}>
                {item.cost > 0 && net > 0 ? (item.cost / net * 10).toFixed(2) + " 折" : "待核买价"}
                {(!listingFresh || costStale) && <span className="ml-1 whitespace-nowrap rounded bg-amber-950 px-1 text-[10px] text-amber-300">已过期 · 需刷新</span>}
              </div>
              <div className="text-[11px] text-slate-400">{stamp(last.time)}</div>
            </> : "—"}
              <div className="mt-1 flex flex-wrap justify-end gap-1">
                {watchPriceAlerts.map(({ field, key, label, message }) => {
                  const threshold = item[field];
                  if (threshold == null) return null;
                  const hit = watchPriceHit(key, listingFresh ? last?.price : undefined, threshold);
                  const color = hit ? (key === "target_sell" ? "bg-emerald-950 text-emerald-300" : "bg-rose-950 text-rose-300")
                    : "bg-slate-800 text-slate-300";
                  return <button key={key} disabled={locked} className={color + " cursor-pointer rounded px-1.5 py-0.5 text-[10px]"}
                    onClick={() => setPriceEditor(item.id)}>{hit ? message : label} {money(threshold)}</button>;
                })}
              </div>
            </td>
            <td className="px-2 py-2">{bid ? <>
              <div>{money(bid.price)}</div><div>预计到手 {money(bidNet)}</div>
              <div className={meets(bidRatio) ? "text-emerald-300" : "text-slate-400"}>
                {Number.isFinite(bidRatio) ? (bidRatio*10).toFixed(2) + " 折" : "待核买价"}
              </div>
              <div className="text-[11px] text-slate-400">求购 {bid.quantity ?? "未知"} · {stamp(bid.source_at!)}</div>
            </> : <span className="text-slate-400">{domesticTracking(item) ? "暂无有效求购" : "—"}</span>}</td>
            <td className="px-2">{listingFresh ? last?.volume ?? "—" : "—"}</td>
            <td className="p-2"><div className="flex flex-wrap justify-end gap-2 whitespace-nowrap">
              <button disabled={locked} className={action} onClick={() => refresh([item])}>刷新</button>
              <button className={action} onClick={() => setExpanded(expanded === item.id ? "" : item.id)}>{expanded === item.id ? "收起":"走势"}</button>
              <a className={action} target="_blank" rel="noreferrer"
                href={"https://steamcommunity.com/market/listings/" + item.appid + "/" + encodeURIComponent(item.name)}>市场 ↗</a>
              <button className={action} disabled={locked} popoverTarget={"watch-actions-" + item.id}
                onClick={e => {
                  const menu = document.getElementById("watch-actions-" + item.id);
                  if (!menu) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  menu.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
                  const above = window.innerHeight - rect.bottom < 140;
                  menu.style.top = above ? "auto" : rect.bottom + 4 + "px";
                  menu.style.bottom = above ? window.innerHeight - rect.top + 4 + "px" : "auto";
                }}>更多 ▾</button>
              <div id={"watch-actions-" + item.id} popover="auto"
                className="fixed inset-auto m-0 space-y-1 rounded-lg border border-slate-700 bg-slate-900 p-2 text-left text-slate-100 shadow-xl">
                {item.currency === "CNY" && item.appid === 730 && (["BUFF", "悠悠有品"] as const).map(platform =>
                  <button key={platform} popoverTarget={"watch-actions-" + item.id} popoverTargetAction="hide"
                    className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-800 disabled:opacity-40"
                    disabled={locked || domesticTracking(item) === platform}
                    onClick={() => changeDomestic(item, platform)}>{platform === "BUFF" ? "跟踪 BUFF" : "跟踪悠悠有品"}</button>
                )}
                <button popoverTarget={"watch-actions-" + item.id} popoverTargetAction="hide"
                  className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-800"
                  disabled={locked} onClick={() => setPriceEditor(item.id)}>改价 / 目标价</button>
                <button popoverTarget={"watch-actions-" + item.id} popoverTargetAction="hide"
                  className="block w-full rounded px-3 py-1.5 text-left text-rose-300 hover:bg-slate-800"
                  disabled={locked} onClick={() => setRemove(item.id)}>移除</button>
              </div>
            </div></td>
          </tr>
          {remove === item.id && <tr><td colSpan={6} className="space-x-3 border-t border-slate-800 px-4 py-2">
            <button disabled={locked} className="text-rose-300 cursor-pointer" onClick={() => removeItem(item)}>确认移除及清空历史</button>
            <button className={action} onClick={() => setRemove("")}>取消</button>
          </td></tr>}
          {priceEditor === item.id && <tr><td colSpan={6} className="border-t border-slate-800 text-left">
            <form className="flex flex-wrap items-end gap-3 bg-slate-950 p-4" onSubmit={e => savePrices(e, item)}>
              <label className="grid gap-1">手填买入价（{currency}）
                <input name="cost" type="number" min="0.01" step="0.01" className={field+" w-32"}
                  placeholder={item.cost > 0 ? item.cost.toFixed(2) : "留空保持当前来源"}/>
              </label>
              {watchPriceAlerts.map(({ field: name, label }) => <label className="grid gap-1" key={name}>{label}（{currency}）
                <input name={name} type="number" min="0.01" step="0.01" className={field+" w-32"}
                  defaultValue={item[name] ?? ""} placeholder="留空关闭"/>
              </label>)}
              <button className={button} disabled={locked}>保存价格</button>
              <button className={button} type="button" onClick={() => setPriceEditor("")}>取消</button>
            </form>
          </td></tr>}
          {expanded === item.id && <tr><td colSpan={6} className="text-left"><History item={item}/></td></tr>}
        </React.Fragment>)}</tbody>
      </table>
      {!visible.length && <p className="text-center py-10 text-slate-400 text-sm">{items.length ? "没有符合条件的饰品，请调整筛选。" : "先添加饰品，再刷新报价。"}</p>}
    </div>
    <p className="text-xs text-slate-400 leading-6">按所选口径的买入价 ÷ Steam 预计到账排序。跟踪 BUFF 或悠悠有品需在行情大厅启用 CSQAQ。CSQAQ 报价有效期为 15 分钟，Steam 直采挂牌为 10 分钟。最低日成交量用于挂牌和求购的比例提醒。目标价和止损提醒按有效的 Steam 挂牌价判断。</p>
  </div>;
}
