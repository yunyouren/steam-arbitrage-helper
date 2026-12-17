import React, { useEffect, useRef, useState } from "react";
import { CurrencyCode, GAME_PRESETS, LedgerItem, MarketPriceResult, WatchItem } from "../types";
import { scheduleRefresh, checkWatchRoutes, fromHoldings, quoteFile, mergeWatch, rankWatch, refreshBatch,
  isSkinportCost, applySkinportCost, domesticTracking, trackDomestic, applyDomesticBook, listingFromBook, listingHistory, type DomesticPlatform, type WatchBasis } from "../utils/watch";
import type { Offer } from "../utils/market";
import { formatMoney } from "../utils/steamFee";
import { fetchSteamMarketPrice, skinportPrices, csqaqStatus, csqaqQuotes, csqaqWatchBook } from "../utils/tauriBridge";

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

function History({ item }: { item: WatchItem }) {
  const points = listingHistory(item);
  if (points.length < 2) return <p className="p-4 text-slate-400">至少刷新成功两次后显示趋势。</p>;
  const prices = points.map(p => p.price);
  const low = Math.min(...prices), high = Math.max(...prices);
  const start = Date.parse(points[0].time);
  const duration = Date.parse(points[points.length - 1].time) - start;
  const coords = points.map(p => ({
    x: 6 + 588 * (Date.parse(p.time) - start) / duration,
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
  const matched = useRef(new Set<string>());
  const running = useRef(false);
  const stop = useRef(false);
  const mounted = useRef(true);
  const rulesValid = Number(limit) > 0 && Number.isInteger(Number(volume)) && Number(volume) >= 0;
  useEffect(() => { matched.current.clear(); }, [limit, volume]);
  useEffect(() => {
    if (!monitoring || busy || !nextAt || !items.length) return;
    return scheduleRefresh(nextAt, () => refresh(items));
  }, [monitoring, busy, nextAt, items]);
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
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; stop.current = true; }; }, []);
  const ranked = rankWatch(items, now, basis);
  const meets = (r: number) => rulesValid && Number.isFinite(r) && r <= Number(limit);
  const visible = ranked.filter(row => (!only || meets(row.ratio)) &&
    (!Number(volume) || (row.listingFresh && (row.last?.volume ?? -1) >= Number(volume))));
  const money = (value: number) => formatMoney(value, currency);

  function add() {
    try {
      const next = mergeWatch(items, text, currency, game, rate, file ? "文件报价" : "手填");
      setFile(false);
      change(next);
      setMessage("已新增 " + (next.length-items.length) + " 件，同名同游戏的成本与费率已更新。请刷新行情。");
      setText("");
      setEditing(false);
    } catch (e) { setMessage(String(e)); }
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
    if (running.current || !batch.length) return;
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
        if (rulesValid) {
          for (const hit of checkWatchRoutes(next, stamp, Number(limit), Number(volume), matched.current))
            notify("刷新时达标　" + hit);
        }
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
        <button disabled={busy} className={button} onClick={() => setEditing(!editing)}>{editing ? "收起录入" : "添加 / 批量改价"}</button>
        {busy ? <button className={button} onClick={pause}>停止刷新</button>
          : <button className="bg-sky-400 text-slate-950 font-semibold py-2 px-4 text-sm rounded-md cursor-pointer disabled:opacity-40"
              disabled={!items.length} onClick={() => refresh(items)}>刷新全部 ({items.length})</button>}
      </div>
    </header>
    <section className="rounded-lg border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <strong className={monitoring ? "text-emerald-300" : "text-slate-200"}>{monitoring ? "自动监控中" : "定时监控"}</strong>
        <select className={field} aria-label="刷新周期" disabled={monitoring || busy} value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
          {[5,10,15,30,60].map(m => <option key={m} value={m}>每轮结束 {m} 分钟后</option>)}
        </select>
        <button className={button} disabled={!monitoring && (busy || !items.length || !rulesValid)}
          onClick={() => {
            if (monitoring) return pause();
            matched.current.clear();
            setMonitoring(true);
            refresh(items);
          }}>{monitoring ? "停止监控" : "立即开始监控"}</button>
        <button className={action+" ml-auto"} disabled={busy} onClick={importHoldings}>从台账添加持仓</button>
      </div>
      <p className="mt-2 text-xs leading-5 text-slate-400">
        {monitoring && !busy && nextAt > 0 && <span className="text-sky-300">下次查询 {new Date(nextAt).toLocaleTimeString("zh-CN")}　</span>}
        挂牌与最高求购分别提醒，缺价、过期或数据时间未知时不提醒。切换页面继续监控，切换币种或退出停止。持仓成本为导入时的加权均价，不随台账更新。
      </p>
    </section>
    {editing && <div className="rounded-xl bg-slate-900 p-4 space-y-3">
      <label className="block text-sm" htmlFor="watch-input">每行填写 Steam 市场链接或英文市场全名，空格或 Tab 后填写买入单价（{currency}）</label>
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
        <button className={button+" ml-auto"} disabled={busy || !text.trim()} onClick={add}>保存自选</button>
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
              <button className="font-semibold text-sm text-left cursor-pointer hover:text-sky-300" onClick={() => setExpanded(expanded === item.id ? "" : item.id)}>{item.name}</button>
              <div className="mt-1 text-slate-400">{GAME_PRESETS.find(g => g.appid === item.appid)?.label ?? item.appid} · {item.rate * 100}%</div>
              {item.error && <p className="mt-1 text-amber-300">{item.error}</p>}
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
                {Number.isFinite(listingRatio) ? (listingRatio*10).toFixed(2) + " 折" : listingFresh ? "待核买价" : "报价已失效"}
              </div>
              <div className="text-[11px] text-slate-400">{stamp(last.time)}</div>
            </> : "—"}</td>
            <td className="px-2 py-2">{bid ? <>
              <div>{money(bid.price)}</div><div>预计到手 {money(bidNet)}</div>
              <div className={meets(bidRatio) ? "text-emerald-300" : "text-slate-400"}>
                {Number.isFinite(bidRatio) ? (bidRatio*10).toFixed(2) + " 折" : "待核买价"}
              </div>
              <div className="text-[11px] text-slate-400">求购 {bid.quantity ?? "未知"} · {stamp(bid.source_at!)}</div>
            </> : <span className="text-slate-400">{domesticTracking(item) ? "暂无有效求购" : "—"}</span>}</td>
            <td className="px-2">{listingFresh ? last?.volume ?? "—" : "—"}</td>
            <td className="p-2"><div className="flex flex-wrap justify-end gap-2">
              {item.currency === "CNY" && item.appid === 730 && <select aria-label={item.name + " 跟踪平台"}
                className={field} disabled={busy} value={domesticTracking(item) ?? ""}
                onChange={e => changeDomestic(item, e.target.value as DomesticPlatform)}>
                <option value="" disabled>选择跟踪平台</option>
                <option value="BUFF">跟踪 BUFF</option><option value="悠悠有品">跟踪悠悠有品</option>
              </select>}
              <button className={action} onClick={() => setExpanded(expanded === item.id ? "" : item.id)}>{expanded === item.id ? "收起":"走势"}</button>
              <button disabled={busy} className={action} onClick={() => refresh([item])}>刷新</button>
              <button disabled={busy} className={action} onClick={() => {
                setFile(false); setText(item.name+" "+(item.cost > 0 ? item.cost : "")); setRate(item.rate); setGame(item.appid); setEditing(true);
              }}>{domesticTracking(item) ? "改为手填" : "改价"}</button>
              {remove === item.id ? <>
                <button disabled={busy} className="text-rose-300 cursor-pointer" onClick={() => { if (items.length === 1) pause(); change(items.filter(i => i.id !== item.id)); setRemove(""); }}>确认移除及清空历史</button>
                <button className={action} onClick={() => setRemove("")}>取消</button>
              </> : <button className={action} disabled={busy} onClick={() => setRemove(item.id)}>移除</button>}
            </div></td>
          </tr>
          {expanded === item.id && <tr><td colSpan={6} className="text-left"><History item={item}/></td></tr>}
        </React.Fragment>)}</tbody>
      </table>
      {!visible.length && <p className="text-center py-10 text-slate-400 text-sm">{items.length ? "没有符合条件的饰品，请调整筛选。" : "先添加饰品，再刷新报价。"}</p>}
    </div>
    <p className="text-xs text-slate-400 leading-6">按所选口径的买入价 ÷ Steam 预计到账排序。CNY 的 CS2 自选可跟踪 BUFF 或悠悠有品，需在行情大厅启用 CSQAQ；没有有效数据时不会改用另一平台。CSQAQ 源数据最多 15 分钟，非 CSQAQ 的 Steam 挂牌采样最多 10 分钟。手填或持仓成本不会自动改价。最低日成交量同时用于两种提醒，求购笔数不会当作成交量。</p>
  </div>;
}
