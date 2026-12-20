import { saveThumbnail } from "../utils/thumbCache";
import { usePreference } from "./usePreference";
import { SaleDialog, type QuickSale, type SaveLedger } from "./SaleDialog";
import { ChevronDown, Ellipsis, Plus, RefreshCw, Search, Settings } from "lucide-react";
import { HoldingCell, HoldingsSummary, ListingTrend, QuoteStatus } from "./WatchMetrics";
import { useI18n } from "../i18n";
import { batchesForScope, portfolioSnapshot, holdingSaleTotals } from "../utils/portfolio";
import { popularCases, isFreshQuote, steamLimited, supportsCsqaqBid } from "../utils/watch";
import { bidSources, type WatchSettings } from "./useWatchSettings";
import { BookStatus } from "./BookStatus";
import React, { useEffect, useRef, useState } from "react";
import { CurrencyCode, GAME_PRESETS, LedgerItem, MarketPriceResult, WatchItem } from "../types";
import { selectVisibleInventory, scheduleRefresh, checkWatchRoutes, checkWatchPrices, watchPriceAlerts, watchPriceHit,
  syncHoldings, watchPositions, inWatchScope, watchResults, needsQuoteRetry, createWatchItem, fromHoldings, quoteFile, mergeWatch, rankWatch, refreshBatch,
  isSkinportCost, applySkinportCost, domesticTracking, trackDomestic, applyDomesticBook, listingFromBook, listingHistory, type DomesticPlatform, type WatchBasis } from "../utils/watch";
import type { Offer } from "../utils/market";
import { formatMoney, targetListingPrice } from "../utils/steamFee";
import { fetchSteamMarketPrice, skinportPrices, csqaqStatus, csqaqQuotes, csqaqWatchBook,
  readMySteamInventory } from "../utils/tauriBridge";
import { groupInventory, type InventoryAsset } from "../utils/steamImport";
import { ItemHistory } from "./ItemHistory";
import { itemArt } from "../utils/itemArt";
import { displayItemName } from "../utils/itemNames";
import { ItemThumbnail } from "./ItemPicture";

interface Props {
  scope: string;
  openSettings: () => void;
  csEnabled: boolean;
  onBusyChange: (busy: boolean) => void;
  setScope: (scope: string) => void;
  onSale: SaveLedger;
  renderLedger: (rows: LedgerItem[], manage?: boolean) => React.ReactNode;
  ledger: LedgerItem[];
  monitoring: boolean;
  setMonitoring: (active: boolean) => void;
  notify: (line: string) => void;
  openMonitoring: () => void;
  settings: WatchSettings;
  announceHits: (hits: string[]) => void;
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
// Native popovers stay above the scrolling table. Fit the menu on the roomier side of its trigger.
function placeMenu(event: React.MouseEvent<HTMLButtonElement>) {
  const trigger = event.currentTarget;
  const menu = document.getElementById(trigger.getAttribute("popovertarget") ?? "");
  if (!menu) return;
  const rect = trigger.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom;
  const above = below < 340 && rect.top > below;
  menu.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
  menu.style.top = above ? "auto" : rect.bottom + 4 + "px";
  menu.style.bottom = above ? window.innerHeight - rect.top + 4 + "px" : "auto";
  menu.style.maxHeight = Math.max(0, (above ? rect.top : below) - 12) + "px";
}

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

export function WatchView({ scope, setScope, renderLedger, onSale, items, currency, now, target, change, ledger, monitoring, setMonitoring, notify,
  openSettings, csEnabled, openMonitoring, settings, announceHits, onBusyChange }: Props) {
  const { checking, cooldown, startCooldown, minutes, intervalPicker } = settings;
  const [text, setText] = useState("");
  const [game, setGame] = useState(730);
  const [rate, setRate] = useState(0.1);
  const { locale } = useI18n();
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [quick, setQuick] = useState<QuickSale | null>(null);
  const defaultDiscount = String(Number((target * 10).toFixed(2)));
  const [discount, setDiscount] = useState(defaultDiscount);
  useEffect(()=>setDiscount(defaultDiscount),[defaultDiscount]);
  const limit = Number((Number(discount) / 10).toFixed(6));
  const [only, setOnly] = usePreference<boolean>("watch-only-"+currency,false);
  const [basis, setBasis] = usePreference<WatchBasis>("watch-basis-"+currency,"listing", v=>v==="listing" || v==="bid");
  const volumeKey = "watch-min-volume-" + currency;
  const [volume, setVolume] = useState(() => {
    try { return localStorage.getItem(volumeKey) ?? ""; } catch { return ""; }
  });
  const [filterVolume, setFilterVolume] = usePreference<boolean>("watch-volume-filter-"+currency,true);
  useEffect(() => {
    if (!Number.isInteger(Number(volume)) || Number(volume) < 0) return;
    try { localStorage.setItem(volumeKey, volume); } catch { /* Keep the in-session rule. */ }
  }, [volume, volumeKey]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [expanded, setExpanded] = useState("");
  const [remove, setRemove] = useState("");
  const [editing, setEditing] = useState(false);
  const [finishedAt, setFinishedAt] = useState(0);
  const nextAt = finishedAt ? finishedAt + minutes * 60000 : 0;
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
  const importingInventory = useRef(false);
  const inventoryDestination = useRef({ items, change });
  const matched = useRef(new Set<string>());
  const running = useRef(false);
  const stop = useRef(false);
  const mounted = useRef(true);
  const rulesValid = Number.isFinite(limit) && limit > 0 && limit <= 1 && Number.isInteger(Number(volume)) && Number(volume) >= 0;
  useEffect(() => { onBusyChange(busy || importing); }, [busy, importing, onBusyChange]);
  const failed=items.filter(needsQuoteRetry);
  const watchedKeys = new Set(items.map(i => i.appid+":"+i.name));
  const locked = busy || importing || checking;
  useEffect(() => { inventoryDestination.current = { items, change }; }, [items, change]);
  useEffect(() => {
    for (const id of matched.current) {
      if (id.endsWith(":listing") || id.endsWith(":bid")) matched.current.delete(id);
    }
  }, [limit, volume]);
  useEffect(() => {
    if (cooldown || !monitoring || locked || !nextAt || !items.length) return;
    return scheduleRefresh(nextAt, () => refresh(items));
  }, [monitoring, locked, nextAt, items, cooldown]);
  function pause() {
    stop.current = true;
    setMonitoring(false);
    setFinishedAt(0);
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
      for (const group of list) {
        if (group.icon_url && watched.has(group.name)) saveThumbnail("730:"+group.name,group.icon_url);
      }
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
    if (!invPicker || running.current || importingInventory.current) return;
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
    };
  }, []);
  const batches = batchesForScope(ledger, scope, now);
  const positions = watchPositions(batches, currency);
  const allPositions = scope === "可出售" ? watchPositions(ledger, currency) : positions;
  // Tab-specific cost and fee projections must never replace the monitored item.
  const originals = batches === ledger ? null : new Map(items.map(item => [item.id, item]));
  const ranked = rankWatch(batches === ledger ? items : syncHoldings(items, batches), now, basis);
  const summary = portfolioSnapshot(ledger, ranked, currency, now);
  const valuation = batches === ledger ? summary : portfolioSnapshot(batches, ranked, currency, now);
  const exceptionTab = scope === "待补行情" || scope === "今日解冻";
  const applyVolume = filterVolume && !exceptionTab;
  const inScope = (key: string, rows: LedgerItem[]) => scope === "今日解冻" ? summary.dueItems.has(key)
    : scope === "待补行情" ? summary.missingQuotes.has(key) : inWatchScope(scope, rows);
  useEffect(() => {
    if (scope === "待补行情" || scope === "今日解冻") {
      setQuery("");
    }
  }, [scope]);
  const search = query.trim().toLowerCase();
  const matches = (name: string, zh?: string | null) => !search || name.toLowerCase().includes(search)
    || displayItemName(name, zh).toLowerCase().includes(search);
  const unmatched = (only && !exceptionTab) || (applyVolume && Number(volume) > 0) ? [] : [...positions].flatMap(([key,pos]) =>
    !watchedKeys.has(key) && inScope(key, pos.rows) && pos.rows.some(r => matches(r.market_hash_name, r.name))
      ? pos.rows : []);
  const scoped = ranked.filter(({item}) => {
    const batches = positions.get(item.appid+":"+item.name)?.rows ?? [];
    return inScope(item.appid+":"+item.name, batches) && (matches(item.name, item.zh_name) || batches.some(r => matches(item.name, r.name)));
  });
  const results = watchResults(scoped, basis, limit, Number(volume), only && !exceptionTab, applyVolume);
  const { visible } = results;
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

  function changeDomestic(item: WatchItem, platform: DomesticPlatform | null) {
    const next = trackDomestic(item, platform);
    if (next === item) return;
    matched.current.delete(item.id + ":listing");
    matched.current.delete(item.id + ":bid");
    change(items.map(row => row.id === item.id ? next : row));
    setMessage(!platform ? "已切换到 Steam 盯盘，不再使用国内平台买价。" : "已选择跟踪 " + platform + "。下一轮刷新时核验买价，不会沿用另一平台报价。");
  }

  async function refresh(batch: WatchItem[]) {
    if (cooldown || checking || running.current || importingInventory.current || !batch.length) return;
    running.current = true;
    stop.current = false;
    setBusy(true);
    let rows = items;
    let count = 0;
    let retryCount = 0;
    const batchHits: string[] = [];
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
      let status: Promise<boolean> | undefined;
      const hasCsqaq = () => status ??= csqaqStatus();
      if (domesticNames.length) {
        setMessage("正在核对 BUFF／悠悠有品报价来源…");
        let enabled = false;
        let statusError = "请先在设置中启用 CSQAQ 只读报价";
        try { enabled = await hasCsqaq(); }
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
        // A ledger save can complete while the market request is in flight.
        if (next.cost_source==="台账同步") {
          const current=inventoryDestination.current.items.find(row=>row.id===next.id);
          if (current) next={...next,cost:current.cost,cost_error:current.cost_error,rate:current.rate};
        }
        rows = rows.map(row => row.id === next.id ? next : row);
        if (needsQuoteRetry(next)) retryCount++;
        limited = steamLimited(next);
        const stamp = Date.now();
        hasUsableBid ||= Number.isFinite(rankWatch([next], stamp)[0].bidRatio);
        const hits = checkWatchPrices(next, stamp, matched.current);
        if (rulesValid) hits.push(...checkWatchRoutes(next, stamp, limit, Number(volume), matched.current));
        for (const hit of hits) notify("刷新时达标　" + hit);
        batchHits.push(...hits);
      }, () => stop.current, async item => {
        if (!domesticTracking(item)) return item;
        const entry = available.get(item.name);
        if (!entry?.found) return applyDomesticBook(item, null, Date.now(), entry?.error);
        setMessage("正在核验 " + item.name + " 的国内买价和 Steam 挂牌…");
        try {
          const book = await csqaqWatchBook(item.name);
          const checkedAt = Date.now();
          const listing = listingFromBook(item, book, checkedAt);
          if (listing) listings.set(item.id, listing);
          return applyDomesticBook(item, book, checkedAt);
        } catch (err) {
          return applyDomesticBook(item, null, Date.now(), String(err));
        }
      }, { ...bidSources, enabled: hasCsqaq });
      if (stop.current) return;
      const domesticOnly = batch.length > 0 && batch.every(domesticTracking);
      if (limited) startCooldown();
      if (limited || (result.failures === batch.length && !hasUsableBid && !domesticOnly)) {
        setMonitoring(false);
        setFinishedAt(0);
        notify(limited ? "Steam 限流，已停止刷新，请稍后重试" : "本轮全部失败，已停止刷新，请检查行情页");
      } else {
        setFinishedAt(Date.now());
      }
      setMessage(result.done === batch.length && !retryCount ? "刷新结束" : `${result.done < batch.length ? "已停止" : "刷新结束"}，完成 ${result.done}/${batch.length}，需重试 ${retryCount} 件。`);
    } finally {
      running.current = false;
      if (mounted.current) {
        // Commit collected rows together instead of rewriting the full state per quote.
        if (rows !== items) change(rows);
        setBusy(false);
        if (!stop.current) announceHits(batchHits);
      }
    }
  }

  return <div className="watch-view space-y-4 text-slate-200">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-xl font-bold">持仓与监控 <span className="text-sm text-slate-400">{currency}</span></h2>
      <div className="flex flex-wrap items-center gap-2">
        {scope !== "管理台账" && <>
          <button disabled={locked} className={button+" inline-flex items-center gap-1"} popoverTarget="watch-add" onClick={placeMenu}>
            <Plus size={15} aria-hidden="true"/>添加<ChevronDown size={14} aria-hidden="true"/>
          </button>
          <div popover="auto" id="watch-add" className="watch-menu">
            <button disabled={locked} popoverTarget="watch-add" popoverTargetAction="hide"
              onClick={() => {setEditing(true);setInvPicker(null);}}>添加 / 批量改价</button>
            <button disabled={locked} popoverTarget="watch-add" popoverTargetAction="hide"
              onClick={importHoldings}>从台账添加持仓</button>
            <button disabled={locked} popoverTarget="watch-add" popoverTargetAction="hide"
              onClick={() => {setEditing(false);void importInventory();}}>从我的库存导入自选</button>
          </div>
        </>}
        <button className={button} onClick={() => setScope(scope==="管理台账"?"全部":"管理台账")}>
          {scope==="管理台账"?"返回监控":"管理台账"}
        </button>
        {busy ? <button className={button} onClick={pause}>停止刷新</button>
          : scope !== "管理台账" && <button
              className="inline-flex items-center gap-2 rounded-md bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-40"
              disabled={locked || !!cooldown || !items.length} onClick={() => refresh(items)}>
              <RefreshCw size={15} aria-hidden="true"/>刷新全部 ({items.length})
            </button>}
      </div>
    </header>
    {scope==="管理台账" ? <React.Fragment key="manage">{renderLedger(ledger,true)}</React.Fragment> : <>
    {quick && <SaleDialog rows={quick.rows} name={quick.name} quick={quick} onChange={onSale}
      close={saved=>{ setQuick(null); if(saved) setMessage("已记录成交"); }}/>}
    <HoldingsSummary showReady={()=>{setScope("可出售");setOnly(false);setFilterVolume(false);setQuery("");}} summary={summary} valuation={valuation} scope={scope} now={now} currency={currency}/>
    <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-slate-800">
      <nav className="flex flex-wrap gap-1 text-sm" aria-label="持仓筛选">
        {["全部","全部持仓","保护期中","今日解冻","可出售","待补行情","仅关注"].map(label =>
          <button key={label} aria-pressed={scope===label} onClick={()=>setScope(label)}
            className="watch-tab border-b-2 border-transparent px-2 py-2.5 text-slate-400 hover:text-slate-100 aria-pressed:border-sky-400 aria-pressed:text-sky-300">
            {label==="全部持仓"?"持仓":label}
            {label==="今日解冻" && !!summary.today && <small className="ml-1 text-amber-300">{summary.today} 件</small>}
            {label==="待补行情" && !!summary.missingQuotes.size && <small className="ml-1 text-amber-300">{summary.missingQuotes.size}</small>}
          </button>)}
      </nav>
      <div className="ml-auto flex items-center gap-2 py-1 text-xs">
        <button role="switch" aria-checked={monitoring} className="flex items-center gap-2 disabled:opacity-50"
          title={monitoring && !busy && nextAt ? "下次查询 " + new Date(nextAt).toLocaleTimeString("zh-CN") : undefined}
          disabled={!monitoring && (locked || !!cooldown || !items.length || !rulesValid)}
          onClick={() => {
            if (monitoring) return pause();
            for (const id of matched.current) {
              if (id.endsWith(":listing") || id.endsWith(":bid")) matched.current.delete(id);
            }
            setMonitoring(true);
            refresh(items);
          }}>
          自动监控
          <span className={"inline-flex w-8 rounded-full p-0.5 "+(monitoring?"justify-end bg-sky-500":"bg-slate-600")}>
            <span className="size-3.5 rounded-full bg-white"/>
          </span>
        </button>
        {intervalPicker}
        <button type="button" className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-sky-300"
          aria-label="监控与通知" title="监控与通知" aria-haspopup="dialog" onClick={openMonitoring}>
          <Settings size={16} aria-hidden="true"/>
        </button>
      </div>
    </div>
    {message && <div role="status" className="text-xs text-sky-300 break-words">{message}</div>}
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
              onClick={() => setInvSelected(prev => selectVisibleInventory(prev, filtered, watchedSet, "protected"))}>
              仅选保护期
            </button>
            <button type="button" className={button}
              onClick={() => setInvSelected(prev => selectVisibleInventory(prev, filtered, watchedSet, "all"))}>
              全选未添加
            </button>
            <button type="button" className={button} onClick={() => setInvSelected(prev => selectVisibleInventory(prev, filtered, watchedSet, "none"))}>清空当前结果</button>
            <button type="button" className={button} onClick={() => { setInvPicker(null); setInvSelected(new Set()); }}>取消</button>
            <button type="button" disabled={locked || selectedCount === 0} onClick={confirmInventoryImport}
              className="rounded-md bg-sky-400 hover:bg-sky-300 px-3 py-2 text-xs font-semibold text-slate-950 cursor-pointer disabled:opacity-40">
              确认导入 ({selectedCount})
            </button>
          </div>
        </div>
        {qLower && <p className="text-xs text-sky-300">批量选择仅影响搜索结果。已选 {selectedCount} 种，含搜索结果外的 {selectedCount - filtered.filter(g => invSelected.has(g.name) && !watchedSet.has(g.name)).length} 种。</p>}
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
              <ItemThumbnail name={g.name} source={itemArt(g.name, g.icon_url)} />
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
        <div className="flex items-center justify-between">
          <p className="text-sm text-slate-300">热门挂刀箱子一键添加</p>
          <button className={action+" text-sm"} onClick={()=>setEditing(false)}>收起录入</button>
        </div>
        <p className="text-xs text-slate-400">未填成本时默认监控 Steam 挂牌价，无需令牌。需要国内买价时，在「更多」中选择跟踪平台。</p>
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
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
      <label className="relative">
        <Search size={15} aria-hidden="true" className="absolute top-1/2 left-2.5 -translate-y-1/2 text-slate-400"/>
        <input type="search" aria-label="搜索饰品" placeholder="搜索饰品" value={query} onChange={e=>setQuery(e.target.value)}
          className={field+" w-44 pl-8 xl:w-56"}/>
      </label>
      <label className="flex items-center gap-1.5">目标折扣
        <input className={field+" w-20"} type="number" step="0.01" min="0.01" max="10" disabled={busy} value={discount}
          aria-label="目标折扣" onChange={e => setDiscount(e.target.value)}/>折
      </label>
      {Number(discount)!==Number(defaultDiscount) && <button disabled={busy} className={action} onClick={()=>setDiscount(defaultDiscount)}>恢复默认 {defaultDiscount} 折</button>}
      <label className="flex items-center gap-1.5"><input type="checkbox" disabled={exceptionTab} checked={only && !exceptionTab} onChange={e => setOnly(e.target.checked)}/>仅看达标</label>
      <button aria-expanded={showFilters} className="inline-flex items-center gap-1 hover:text-sky-300 aria-expanded:text-sky-300"
        onClick={()=>setShowFilters(!showFilters)}>
        {showFilters?"收起筛选":"更多筛选"}{!showFilters && Number(volume)>0 && " (1)"}<ChevronDown size={14} aria-hidden="true"/>
      </button>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {cooldown>0 && <span className="text-amber-300">Steam 限流 · {cooldown} 秒后重试</span>}
        {rulesValid && !busy && <QuoteStatus results={results}/>}
        {!!failed.length && <button className={action} disabled={locked||!!cooldown} onClick={()=>refresh(failed)}>重试失败项 ({failed.length})</button>}
      </div>
    </div>
    {showFilters && <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
      <label>最低日成交量 <input className={field+" w-20"} type="number" min="0" placeholder="不限" disabled={busy} value={volume} onChange={e => { setVolume(e.target.value); setFilterVolume(true); }}/></label>
      {Number(volume)>0 && scope !== "待补行情" && scope !== "今日解冻" && <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={filterVolume} onChange={e => setFilterVolume(e.target.checked)}/>隐藏低成交量
      </label>}
      <span className="text-slate-400">成交量门槛用于达标和提醒</span>
      <button className={action} disabled={busy} onClick={()=>{setQuery("");setOnly(false);setFilterVolume(false);}}>清空筛选</button>
    </div>}
    {!rulesValid && <p className="text-amber-300 text-sm">请输入 0 到 10 之间的有效折扣和非负整数成交量。</p>}
    <div className="watch-scroll overflow-x-auto rounded-lg border border-slate-800">
      <table className="w-full text-right text-[13px] tabular-nums">
        <thead className="bg-slate-900 text-xs text-slate-300"><tr>
          <th className="text-left">饰品</th><th>持仓</th><th>买入</th>
          {(["listing","bid"] as const).map(route => <th key={route} scope="col">
            <button className="watch-basis" aria-pressed={basis===route} onClick={()=>setBasis(route)}
              title="按此报价排序和筛选达标饰品">
              {route==="listing" ? "Steam 挂牌" : "最高求购"}
            </button>
          </th>)}
          <th>挂牌到手</th><th>求购到手</th>
          <th title="近 7 天内本地挂牌报价的首尾变化">
            <span className="watch-trend-title">近 7 日挂牌</span><span className="watch-trend-short">7 日</span>
          </th>
          <th>操作</th>
        </tr></thead>
        <tbody>{visible.map(row => {
          const {item,last,net,listingFresh,listingRatio,bid,bidNet,bidRatio,bidExpired,costStale} = row;
          const original = originals?.get(item.id) ?? item;
          const key = item.appid+":"+item.name;
          const position = positions.get(key);
          const listingTotals = position && holdingSaleTotals(position.rows, row, "listing");
          const bidTotals = position && holdingSaleTotals(position.rows, row, "bid");
          const name = locale === "en" ? item.name : displayItemName(item.name, item.zh_name);
          const sellable = position?.rows.filter(r=>r.status==="ready" && !r.unlock_unverified)
            .sort((a,b)=>Date.parse(a.bought_at)-Date.parse(b.bought_at)) ?? [];
          const goal = rulesValid && !costStale ? targetListingPrice(item.cost,limit,item.rate) : 0;
          const gap = goal && listingFresh ? Math.round((goal-last.price)*100) : null;
          const difference = listingTotals && bidTotals ? Math.round((listingTotals.net-bidTotals.net)*100) : null;
          const menu = "watch-actions-" + item.id;
          const toggle = () => setExpanded(expanded === item.id ? "" : item.id);
          const foreignBook = item.steam_book && isFreshQuote(item.steam_book.fetched_at, now)
            && item.steam_book.currency !== (currency==="CNY"?23:1);
          const bidSource = bid?.directCurrency ? "Steam 直查" : "CSQAQ";
          const configError = [item.book_error, item.cost_error].find(error =>
            error?.includes("CSQAQ") && /未授权|令牌|请先在设置/.test(error));
          const configLink = configError && <button className="watch-bid-error text-xs text-amber-300 hover:underline"
            title={configError} aria-haspopup="dialog" onClick={openSettings}>
            {configError.includes("未授权") ? "未授权 · 去设置" : "令牌异常 · 去设置"}
          </button>;
          const bidHint = bid ? bidSource + " · 求购 " + (bid.quantity ?? "未知") + " · " + stamp(bid.source_at!)
            : configError || item.book_error || (foreignBook && supportsCsqaqBid(item)
              ? "Steam 返回外币。请核对钱包币种，或在设置中启用 CSQAQ 只读报价。" : undefined);
          const meetsVolume = !Number(volume) || (listingFresh && (last.volume ?? -1) >= Number(volume));
          const proceeds = (unit: number, ratio: number, total: typeof listingTotals, depth?: string) => (
            <td className="watch-net">
              {unit > 0 ? money(unit) : "—"}
              {total && <div className="watch-total text-[11px] text-sky-300">总到账 {money(total.net)}</div>}
              {depth && <div className="text-[11px] text-slate-400">{depth}</div>}
              {Number.isFinite(ratio) && <div className={rulesValid && meetsVolume && ratio <= limit
                ? "font-semibold text-emerald-300" : "text-slate-400"}>{(ratio*10).toFixed(2)} 折</div>}
            </td>
          );
          return <React.Fragment key={item.id}>
          <tr className="watch-row border-t border-slate-800 hover:bg-slate-900/70">
            <td className="watch-name text-left">
              <div className="flex items-center gap-2.5">
                <ItemThumbnail name={item.name} appid={item.appid} source={itemArt(item.name, item.icon_url,item.appid)}/>
                <div className="min-w-0">
                  <button className="block max-w-full truncate text-left text-sm font-semibold hover:text-sky-300"
                    title={name} aria-expanded={expanded===item.id} onClick={toggle}>{name}</button>
                  {name !== item.name && <div className="truncate text-[11px] text-slate-400" title={item.name}>{item.name}</div>}
                  {item.error && <p className="max-w-48 truncate text-xs text-amber-300" title={item.error}>{item.error}</p>}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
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
            <td>{scope === "可出售" && position ? <>
              <div className="text-emerald-300">可出售 {position.units}</div>
              <div className="text-[11px] text-slate-400">持仓 {allPositions.get(key)?.units} 件</div>
            </> : <HoldingCell position={position} now={now}/>}</td>
            <td>
              <div className={costStale?"text-slate-400":""}>{item.cost > 0 ? (costStale ? "上次 " : "") + money(item.cost) : "—"}</div>
              {costStale && bid && configLink ? <div>{configLink}</div> : costStale ? <div className="max-w-24 truncate text-[11px] text-amber-300" title={item.cost_error ?? "买入报价待核验"}>
                {item.cost_error ?? "买入报价待核验"}</div>
                : <div className="text-[11px] text-slate-400" title={item.cost_fetched_at ? stamp(item.cost_fetched_at) : undefined}>
                  {domesticTracking(item) || (isSkinportCost(item) ? "Skinport" : item.cost_source ?? "手填")}
                </div>}
            </td>
            <td title={listingFresh && last.volume != null ? "日成交 "+last.volume.toLocaleString() : undefined}>
              {last ? <>
                <div className={listingFresh?"":"text-slate-400"}>{listingFresh ? "" : "上次 "}{money(last.price)}</div>
                {listingTotals ? <div className="watch-total text-[11px] text-slate-300">总价 {money(listingTotals.gross)}</div>
                  : listingFresh && last.volume != null && <div className="text-[11px] text-slate-400">日成交 {last.volume.toLocaleString()}</div>}
              </> : "—"}
              {goal > 0 && <div className="text-[11px] text-slate-400" title="达到目标折扣所需的最低挂牌价">目标 {money(goal)}</div>}
            </td>
            <td title={bidHint}>
              {bid ? <>
                <div><span>{money(bid.price)}</span></div>
                <div className="watch-total text-[11px] text-slate-400">
                  {!bid.directCurrency && <span className="watch-bid-source mr-1 text-[10px] text-sky-300">CSQAQ</span>}
                  {bidTotals ? <span className="text-slate-300">总价 {money(bidTotals.gross)}</span>
                    : <>求购 {bid.quantity ?? "未知"}</>}
                </div>
              </> : configLink ? configLink : (item.book_error || foreignBook) && !steamLimited(item) ? <div className="watch-bid-error text-xs">
                <div className="text-amber-300">{item.book_error?.includes("CSQAQ") ? "CSQAQ 暂无报价"
                  : foreignBook ? (currency === "CNY" ? "暂无人民币求购" : "暂无美元求购") : "求购查询失败"}</div>
                <button className={action} aria-haspopup="dialog" onClick={openSettings}>去设置</button>
              </div>
                : bidExpired ? <span className="text-xs text-slate-400">求购已过期</span>
                : item.steam_book?.bid_cents===0
                  ? <span className="text-xs text-slate-400">暂无买单</span> : "—"}
            </td>
            {proceeds(listingFresh ? net : 0, listingRatio, listingTotals)}
            {proceeds(bidNet, bidRatio, bidTotals, position && bid && !bidTotals
              ? bid.quantity == null ? "深度未知" : "买单不足" : undefined)}
            <td><ListingTrend item={item} now={now} fresh={listingFresh}/></td>
            <td>{sellable.length>0 && <button className="mb-1 text-xs font-semibold text-emerald-300 hover:underline"
              onClick={()=>setQuick({name,rows:sellable,source:basis==="bid"?"最高求购":"Steam 挂牌",
                price:basis==="bid" ? bid?.price : listingFresh ? last.price : undefined,
                depth:basis==="bid" ? bid?.quantity : undefined})}>登记出售</button>}
            <div className="watch-actions flex justify-end gap-2.5 whitespace-nowrap text-xs">
              <button disabled={locked||!!cooldown} className={action} title="刷新" onClick={() => refresh([original])}>
                <RefreshCw size={15} aria-hidden="true"/><span>刷新</span>
              </button>
              <button className={action} aria-expanded={expanded===item.id} onClick={toggle}>{expanded === item.id ? "收起":"详情"}</button>
              <button className={action} title="更多" popoverTarget={menu} onClick={placeMenu}>
                <Ellipsis size={17} aria-hidden="true"/><span>更多 ▾</span>
              </button>
              <div id={menu} popover="auto" className="watch-menu">
                <a target="_blank" rel="noreferrer" onClick={e=>e.currentTarget.parentElement?.hidePopover()}
                  href={"https://steamcommunity.com/market/listings/" + item.appid + "/" + encodeURIComponent(item.name)}>市场 ↗</a>
                {position && !domesticTracking(item) && <button className="block px-3 py-1.5"
                  popoverTarget={menu} popoverTargetAction="hide" disabled={locked}
                  onClick={()=>change(items.map(w=>w.id===item.id?{...w,cost:item.cost, cost_source:item.cost_source==="台账同步"?"手填":"台账同步",cost_fetched_at:null,cost_error:null}:w))}>
                  {item.cost_source==="台账同步"?"锁定当前成本":"使用台账均价"}</button>}
                {domesticTracking(item) && <button popoverTarget={menu} popoverTargetAction="hide"
                  className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-800 disabled:opacity-40"
                  disabled={locked} onClick={() => changeDomestic(original, null)}>改为 Steam 盯盘</button>}
                {item.currency === "CNY" && item.appid === 730 && (["BUFF", "悠悠有品"] as const).map(platform =>
                  <button key={platform} popoverTarget={menu} popoverTargetAction="hide"
                    className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-800 disabled:opacity-40"
                    disabled={locked || domesticTracking(item) === platform}
                    onClick={() => changeDomestic(original, platform)}>{platform === "BUFF" ? "跟踪 BUFF" : "跟踪悠悠有品"}</button>
                )}
                <button popoverTarget={menu} popoverTargetAction="hide"
                  className="block w-full rounded px-3 py-1.5 text-left hover:bg-slate-800"
                  disabled={locked} onClick={() => setPriceEditor(item.id)}>改价 / 目标价</button>
                <button popoverTarget={menu} popoverTargetAction="hide"
                  className="block w-full rounded px-3 py-1.5 text-left text-rose-300 hover:bg-slate-800"
                  disabled={locked} onClick={() => setRemove(item.id)}>移除</button>
              </div>
            </div></td>
          </tr>
          {remove === item.id && <tr><td colSpan={9} className="space-x-3 border-t border-slate-800 px-4 py-2">
            <button disabled={locked} className="text-rose-300 cursor-pointer" onClick={() => removeItem(item)}>确认移除及清空历史</button>
            <button className={action} onClick={() => setRemove("")}>取消</button>
          </td></tr>}
          {priceEditor === item.id && <tr><td colSpan={9} className="border-t border-slate-800 text-left">
            <form className="flex flex-wrap items-end gap-3 bg-slate-950 p-4" onSubmit={e => savePrices(e, original)}>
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
          {expanded === item.id && <tr><td colSpan={9} className="text-left">
            <div className="flex flex-wrap items-center gap-5 border-t border-slate-800 px-5 py-3 text-xs text-slate-400">
              {goal>0 && <div>达标最低挂牌价 {money(goal)}
                {gap!==null && <div className={gap>0?"text-amber-300":"text-emerald-300"}>
                  {gap>0 ? <>还差 {money(gap/100)}</> : "已达到目标价"}
                </div>}
              </div>}
              {difference!==null && <div className="text-sky-300">
                {difference===0 ? "两种方式到账相同" : <>{difference>0 ? "挂牌预计多到账" : "求购预计多到账"} {money(Math.abs(difference)/100)}</>}
              </div>}
              <div>{GAME_PRESETS.find(g => g.appid === item.appid)?.label ?? item.appid} · {item.rate * 100}%</div>
              {last && <div>
                <div>Steam 挂牌 {money(last.price)} · {stamp(last.time)}</div>
                {listingFresh ? <div>预计到手 {money(net)}{Number.isFinite(listingRatio) && " · "+(listingRatio*10).toFixed(2)+" 折"} · 日成交 {last.volume ?? "—"}</div> : "已过期 · 需刷新"}
              </div>}
              {bid && <div>
                <div>{bidSource} · 最高求购 {money(bid.price)} × {bid.quantity ?? "未知"} · {stamp(bid.source_at!)}</div>
                <div>预计到手 {money(bidNet)}{Number.isFinite(bidRatio) && " · "+(bidRatio*10).toFixed(2)+" 折"}</div>
              </div>}
              {(!bid || bid.directCurrency) && <BookStatus book={item.steam_book} error={item.book_error} now={now} matched={!!bid?.directCurrency}/>}
              {!bid && item.steam_book && bidHint && bidHint !== item.cost_error && <div className="text-amber-300">{bidHint}</div>}
              {item.cost_fetched_at && <div>买入报价 · {stamp(item.cost_fetched_at)}</div>}
              {(item.error || item.cost_error) && <div className="break-all text-amber-300">{item.error} {item.cost_error}</div>}
            </div>
            {position && renderLedger(position.rows)}
            <div className="border-t border-slate-800 px-4 py-3">
              <ItemHistory name={item.name} appid={item.appid} currency={currency} item={item}
                label={displayItemName(item.name, item.zh_name)} enabled={csEnabled} openSettings={openSettings}>
                <LocalHistory item={item}/>
              </ItemHistory>
            </div></td></tr>}
        </React.Fragment>})}</tbody>
      </table>
      {!visible.length && !unmatched.length && <p className="text-center py-10 text-slate-400 text-sm">
        {scope === "今日解冻" && !summary.today ? "今天没有即将解冻的持仓。"
          : scope === "待补行情" && !summary.missingQuotes.size ? "暂无需要补充行情的持仓。"
          : items.length || ledger.length ? "没有符合条件的饰品，请调整筛选。" : "先添加饰品，再刷新报价。"}
      </p>}
    </div>
    {!!unmatched.length && <section><h3 className="text-sm text-amber-300">未关联行情的持仓</h3>{renderLedger(unmatched)}</section>}
    <details className="text-xs text-slate-400 leading-6">
      <summary className="cursor-pointer hover:text-sky-300">排行与提醒规则</summary>
      <p>挂牌和求购分别显示到手价和折扣。点击报价表头切换达标筛选与排序。</p>
      <p>可出售、保护期中、今日解冻仅计算相应批次的金额与台账均价。其余页面按全部未售数量估算。总到账按各批次费率逐件扣费。最高求购数量不足或未知时，不显示按该价卖出全部持仓的总额。</p>
      <p>顶部可售件数、持仓件数和最近解冻始终统计当前币种全部未售批次。预计到账和综合折扣只包含有现金成本和有效挂牌价的批次。进度条对应最近解冻的一批，时间为估算值。近 7 日走势按本地同来源挂牌记录的首尾价格计算，灰色表示最后报价已失效。</p>
      <p>挂牌与最高求购分别提醒，缺价、过期或数据时间未知时不提醒。切换页面继续监控，切换币种或退出停止。台账同步按未售持仓更新均价，手填成本可锁定买价。</p>
      <p>最高求购优先用 Steam 同币种报价。CS2 人民币求购缺失、过期或币种不符时，自动使用已启用的 CSQAQ 只读报价，不换汇。可在「设置」的「行情来源」中配置令牌。</p>
      <p>Steam 直查报价有效期为 10 分钟。CSQAQ 报价须在 10 分钟内获取、15 分钟内更新。最低日成交量用于挂牌和求购的折扣提醒。目标价和止损提醒按有效的 Steam 挂牌价判断。</p>
    </details>
    </>}
  </div>;
}
