import { itemArt } from "../utils/itemArt";
import { ItemThumbnail } from "./ItemPicture";
import type { WatchItem } from "../types";
import { useI18n } from "../i18n";
import { displayItemName } from "../utils/itemNames";
import { SaleDialog } from "./SaleDialog";
import { isSteamWalletCost, saleKey, salesByItem } from "../utils/ledger";
import { SteamImportPanel } from "./SteamImportPanel";
import { inferBoughtIsoFromUnlock, type InventoryGroup } from "../utils/steamImport";
import { tradeMoney } from "../utils/tradeFlow";
import React, { useRef, useState } from "react";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  MoreHorizontal,
  Package,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { CurrencyCode, GAME_PRESETS, LedgerItem, LedgerStatus } from "../types";
import { calcFromBuyerPrice, formatMoney, parseSteamMarketUrl } from "../utils/steamFee";
import { exportIcsReminders, fetchSteamMarketPrice, fetchSteamOfficialHistory, matchesHistoryCurrency } from "../utils/tauriBridge";
import { forecastWeek, beijingDay, dayLabel, DAY_MS } from "../utils/weekForecast";

interface Props {
  allLedger:LedgerItem[];
  batches: LedgerItem[];
  manage: boolean;
  openBackup: () => void;
  watch:WatchItem[];
  items: LedgerItem[];
  nowMs: number;
  currency: CurrencyCode;
  onChange: (update: (items: LedgerItem[]) => LedgerItem[], restoring?:boolean) => Promise<boolean>;
}

function localTime(iso?: string | null) {
  const date = iso ? new Date(iso) : new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 23);
}

function getUnlockInfo(item: LedgerItem, nowMs: number) {
  if (item.unlock_unverified) return {unlocked:false,label:"Steam 在库与解冻状态待核对",progress:0,unlockDate:null};
  const boughtMs = new Date(item.bought_at).getTime();
  const unlockMs = boughtMs + item.cooldown_days * 86400 * 1000;
  const remainMs = unlockMs - nowMs;
  const totalMs = Math.max(1, item.cooldown_days * 86400 * 1000);
  const progress =
    item.cooldown_days <= 0
      ? 100
      : Math.min(100, Math.max(0, ((nowMs - boughtMs) / totalMs) * 100));

  if (remainMs <= 0) {
    return { unlocked: true, label: "已解冻 · 可立即上架", progress: 100, unlockDate: new Date(unlockMs) };
  }
  const days = Math.floor(remainMs / (86400 * 1000));
  const hours = Math.floor((remainMs % (86400 * 1000)) / (3600 * 1000));
  const mins = Math.floor((remainMs % (3600 * 1000)) / (60 * 1000));
  return {
    unlocked: false,
    label: `剩余 ${days}天 ${hours}小时 ${mins}分`,
    progress,
    unlockDate: new Date(unlockMs),
  };
}

function SaleRows({ rows, currency, name, icon, verify }: {
  rows: LedgerItem[];
  currency: CurrencyCode;
  name: (item: LedgerItem) => string;
  icon: (item: LedgerItem) => string | null | undefined;
  verify: (item: LedgerItem) => void;
}) {
  const groups = salesByItem(rows);
  const money = (price: number, quantity = 1) => formatMoney(Math.round(price * 100) * quantity / 100, currency);
  return <div className="overflow-x-auto rounded-lg border border-slate-800">
    <table className="sales-table w-full text-right text-sm tabular-nums">
      <thead className="bg-slate-900 text-xs text-slate-400">
        <tr><th>饰品</th><th>数量</th><th>成交单价</th><th>卖出总价</th><th>实际到账</th><th>成交折扣</th><th>操作</th></tr>
      </thead>
      <tbody>{rows.map((item, index) => {
        const key = saleKey(item);
        const first = index === 0 || saleKey(rows[index - 1]) !== key;
        const group = first ? groups.get(key) : null;
        const gross = item.sold_at && item.sold_price;
        const net = item.sold_at && item.sold_net_received;
        const wallet = isSteamWalletCost(item);
        const time = item.sold_at && new Date(item.sold_at);
        const label = name(item);
        return <React.Fragment key={item.id}>
          {group && group.count > 1 && <tr className="bg-slate-900/60 text-xs text-slate-300">
            <td colSpan={7}>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <strong>{label} · 已确认 {group.units} 件</strong>
                <span>累计卖出总价 {formatMoney(group.grossCents/100, currency)}</span>
                <span className="text-emerald-300">累计到账 {formatMoney(group.netCents/100, currency)}</span>
              </div>
            </td>
          </tr>}
          <tr data-ledger-row={item.id} className="hover:bg-slate-900/40">
            <td>
              <div className="flex items-center gap-2">
                <ItemThumbnail name={item.market_hash_name || item.name} appid={item.appid} source={itemArt(item.market_hash_name, icon(item),item.appid)}/>
                <div>
                  <div className="max-w-56 truncate font-semibold" title={item.market_hash_name || item.name}>{label}</div>
                  <div className="mt-0.5 text-xs text-slate-400" title={time ? time.toLocaleString() : undefined}>
                    {time ? time.toLocaleDateString() : "待核实"} · {item.platform}
                  </div>
                </div>
              </div>
            </td>
            <td>{item.quantity}</td>
            <td>{gross ? money(gross) : "—"}</td>
            <td>{gross ? money(gross, item.quantity) : "—"}</td>
            <td className={net ? "font-semibold text-emerald-300" : "text-slate-500"}>{net ? money(net, item.quantity) : "—"}</td>
            <td className="text-sky-300">{wallet ? "钱包买入" : net && item.buy_price > 0
              ? (Math.round(item.buy_price*100)*10/Math.round(net*100)).toFixed(2)+" 折" : "—"}</td>
            <td><button className="text-xs text-sky-300 hover:underline" onClick={()=>verify(item)}>核对成交</button></td>
          </tr>
        </React.Fragment>;
      })}</tbody>
    </table>
  </div>;
}

export const LedgerView: React.FC<Props> = ({ items, batches, manage, openBackup, currency, onChange, nowMs,allLedger,watch }) => {
  const { locale } = useI18n();
  const catalog=new Map(watch.filter(w=>w.currency===currency).map(w=>[w.appid+":"+w.name,w]));
  const lookup=(item:LedgerItem)=>catalog.get(item.appid+":"+item.market_hash_name);
  const ledgerName = (item: LedgerItem) => {
    const hash = item.market_hash_name || item.name;
    return locale === "en" ? hash : displayItemName(hash, lookup(item)?.zh_name || item.name);
  };
  const [showForm, setShowForm] = useState(false);
  const [showSteam,setShowSteam] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showGameSettings, setShowGameSettings] = useState(false);
  const [fromInventory,setFromInventory]=useState(false);
  const [adding,setAdding]=useState(false);
  const buyPriceRef = useRef<HTMLInputElement>(null);
  const prefillSeq = useRef(0);
  const expectedSellTouched = useRef(false);
  const defaultPlatform = currency === "CNY" ? "网易 BUFF" : "Skinport";
  const [buyPriceMode, setBuyPriceMode] = useState<"total" | "unit">("total");
  const [sellEstimateHint, setSellEstimateHint] = useState<string>("");
  const prefillInventory=(item:InventoryGroup, quotedPrice?: number | null)=>{
    const seq = ++prefillSeq.current;
    expectedSellTouched.current = false;
    const inferredBoughtIso = inferBoughtIsoFromUnlock(item.unlock_at, item.unlock_hint, 7);
    const isLocked = !!item.trade_protected || !!inferredBoughtIso;
    setNameInput(item.name);
    setAppid(730);
    setPlatform((prev) => prev.trim() || defaultPlatform);
    setRate(.1);
    setQuantity(String(item.quantity));
    setBuyPriceMode(item.quantity > 1 ? "total" : "unit");
    setBuyPrice("");
    setExpectedSell(quotedPrice && quotedPrice > 0 ? quotedPrice.toFixed(2) : "");
    setSellEstimateHint(
      quotedPrice && quotedPrice > 0
        ? `当前参考 Steam 现价 ${formatMoney(quotedPrice, currency)}，正在核对解冻日估价…`
        : "正在核对 Steam 参考价…"
    );
    setBoughtAtLocal((inferredBoughtIso ? localTime(inferredBoughtIso) : localTime()).slice(0, 16));
    setCooldownDays(isLocked ? "7" : "0");
    setFromInventory(true);
    setShowForm(true);
    setNotice(
      inferredBoughtIso
        ? "已自动带入名称、数量、平台及反推买入时间（与 Steam 解封时刻一致），只需填购入总价即可保存。"
        : "已自动带入名称、数量、平台及当前时间，只需填购入总价即可保存。"
    );
    window.setTimeout(() => buyPriceRef.current?.focus(), 60);

    // Try Day-7 forecast from Steam official history first, falling back to live Steam price.
    void (async () => {
      let livePrice: number | null = quotedPrice && quotedPrice > 0 ? quotedPrice : null;
      if (livePrice === null) {
        try {
          const res = await fetchSteamMarketPrice(730, item.name, currency, false);
          const p = res.lowest_price ?? res.median_price;
          if (p && p > 0) livePrice = p;
        } catch {
          // ignore
        }
      }
      if (prefillSeq.current !== seq) return;
      if (livePrice !== null && !expectedSellTouched.current) {
        setExpectedSell(livePrice.toFixed(2));
        setSellEstimateHint(`参考 Steam 现价 ${formatMoney(livePrice, currency)}，正在核对解冻日估价…`);
      }

      if (isLocked) {
        try {
          const hist = await fetchSteamOfficialHistory(730, item.name, 180);
          if (prefillSeq.current !== seq) return;
          if (!matchesHistoryCurrency(hist, currency)) {
            setSellEstimateHint("官方历史币种不符或未知，未使用该历史估价。" +
              (livePrice ? "现价 " + formatMoney(livePrice, currency) : ""));
            return;
          }
          const now = Date.now();
          const unlockDay = beijingDay((inferredBoughtIso ? Date.parse(inferredBoughtIso) : now) + 7 * DAY_MS);
          const res = forecastWeek(
            { listing: hist.price_points, bid: [], volume: hist.volume_points },
            now,
            "listing", unlockDay
          );
          if (res.forecast) {
            const f = res.forecast;
            if (!expectedSellTouched.current) {
              setExpectedSell(f.price.toFixed(2));
            }
            setSellEstimateHint(
              `${dayLabel(f.targetDay)} 解冻日预估 ${formatMoney(f.price, currency)}（区间 ${formatMoney(f.low, currency)}~${formatMoney(f.high, currency)}）` +
                (livePrice ? ` · 现价 ${formatMoney(livePrice, currency)}` : "")
            );
            return;
          }
        } catch {
          // fall back to live price hint
        }
      }
      if (prefillSeq.current !== seq) return;
      setSellEstimateHint(
        livePrice !== null
          ? `参考 Steam 当前价 ${formatMoney(livePrice, currency)}`
          : ""
      );
    })();
  };
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const [sale, setSale] = useState<LedgerItem | null>(null);
  const [rate, setRate] = useState(0.1);
  const [removeId, setRemoveId] = useState("");

  // Add form state
  const [nameInput, setNameInput] = useState("");
  const [appid, setAppid] = useState<number>(730);
  const [platform, setPlatform] = useState(currency === "CNY" ? "网易 BUFF" : "Skinport");
  const [buyPrice, setBuyPrice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [expectedSell, setExpectedSell] = useState("");
  const [cooldownDays, setCooldownDays] = useState("7");
  const [boughtAtLocal, setBoughtAtLocal] = useState(() => localTime().slice(0, 16));

  const handleNameChange = (val: string) => {
    setNameInput(val);
    const parsed = parseSteamMarketUrl(val);
    if (parsed) {
      setAppid(parsed.appid);
      setNameInput(parsed.marketHashName);
      const preset = GAME_PRESETS.find((g) => g.appid === parsed.appid);
      if (preset) setCooldownDays(String(preset.defaultCooldown));
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if(adding)return;
    const rawMoney=tradeMoney(buyPrice), amount=Number(quantity);
    if(!rawMoney||!platform.trim()||!Number.isInteger(amount)||amount<=0||amount>10000){
      setNotice(buyPriceMode==="total"?"请填写实际购入平台、正数总价及有效件数":"请填写实际购入平台、正数单价及有效件数");return;
    }
    const unit = buyPriceMode === "total" ? Math.round((rawMoney / amount) * 10000) / 10000 : rawMoney;
    if (!(unit > 0)) {
      setNotice("均价过小，请检查购入总价与数量");return;
    }
    const preset = GAME_PRESETS.find((g) => g.appid === appid) ?? GAME_PRESETS[0];
    const cd = Math.max(0, parseInt(cooldownDays, 10) || 0);
    if (!nameInput.trim()) return setNotice("请填写饰品市场全名");
    if (!Number.isFinite(Date.parse(boughtAtLocal))) return setNotice("请填写购买时间");
    const boughtIso = new Date(boughtAtLocal).toISOString();
    const newItem: LedgerItem = {
      currency, publisher_rate: rate,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: nameInput.trim(),
      market_hash_name: nameInput.trim(),
      appid,
      game_label: preset.label,
      platform,
      buy_price: unit,
      quantity: amount,
      expected_sell_price: parseFloat(expectedSell) || 0,
      current_market_price: null,
      sold_price: null,
      sold_net_received: null,
      bought_at: boughtIso,
      cooldown_days: cd,
      status: cd > 0 ? "locked" : "ready",
      notes: fromInventory?"名称与数量来自 Steam 公开库存；实付及日期由你核对填写。":"",
    };
    setAdding(true);
    try {
      const saved=await onChange(rows => [newItem, ...rows]);
      if(!saved){setNotice("保存失败，输入已保留。请检查保存错误后重新提交。");return;}
    }
    catch (e) { return setNotice(String(e)); }
    finally {setAdding(false);}
    setFromInventory(false);
    setNameInput("");
    setBuyPrice("");
    setExpectedSell("");
    setSellEstimateHint("");
    expectedSellTouched.current = false;
    setBoughtAtLocal(localTime().slice(0, 16));
    setQuantity("1");
    setShowForm(false);
    setNotice("已录入新饰品");
  };

  const handleStatusChange = (id: string, status: LedgerStatus) => {
    if (status === "sold") {
      setSale(items.find(i => i.id === id) ?? null);
      return;
    }
    onChange(rows => rows.map(it => it.id === id
      ? { ...it, status, unlock_unverified: false, sold_price: null, sold_net_received: null, sold_at: null } : it));
  };

  const handleRefreshPrice = async (item: LedgerItem) => {
    if (!item.market_hash_name) return;
    setRefreshingId(item.id);
    setNotice(null);
    try {
      const res = await fetchSteamMarketPrice(item.appid, item.market_hash_name, currency, true);
      if (res.lowest_price) {
        const saved = await onChange(
          rows => rows.map((it) =>
            it.id === item.id ? { ...it, current_market_price: res.lowest_price } : it
          )
        );
        if (!saved) return setNotice("报价没有保存，请重新刷新。");
        setNotice(`已更新 ${ledgerName(item)} 实时价：${res.lowest_price_raw ?? res.lowest_price}`);
      }
    } catch (e) {
      setNotice(String(e));
    } finally {
      setRefreshingId(null);
    }
  };

  const handleExportIcs = async () => {
    try {
      const savedPath = await exportIcsReminders(items);
      setNotice(`已导出日历提醒文件到：${savedPath}（双击即可导入 Windows/手机日历）`);
    } catch (e) {
      setNotice(String(e));
    }
  };

  const reviewing = !manage && batches.length > 0 && batches.every(row => row.status === "sold");
  const sortedItems = [...batches].sort((a, b) => {
    if (a.status === "sold" && b.status !== "sold") return 1;
    if (a.status !== "sold" && b.status === "sold") return -1;
    if (reviewing) return saleKey(a).localeCompare(saleKey(b))
      || Date.parse(b.sold_at || b.bought_at) - Date.parse(a.sold_at || a.bought_at);
    const ua = new Date(a.bought_at).getTime() + a.cooldown_days * 86400 * 1000;
    const ub = new Date(b.bought_at).getTime() + b.cooldown_days * 86400 * 1000;
    return ua - ub;
  });

  return (
    <div className="space-y-5">
      {manage && <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Clock className="w-5 h-5 text-sky-400" />
            管理台账
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            当前台账 {currency} · 解冻时间为估算值。旧版记录按原全局币种及 10% 费率读取，请核对成交。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowSteam(x => !x)}
            aria-expanded={showSteam}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-semibold text-sm cursor-pointer transition-colors ${
              showSteam
                ? "bg-emerald-400 text-emerald-950"
                : "bg-sky-500 hover:bg-sky-400 text-slate-950"
            }`}
          >
            <Package className="w-4 h-4" />
            {showSteam ? "收起我的库存" : "读取我的库存"}
          </button>
          <button
            onClick={() => { setFromInventory(false); setShowForm((v) => !v); }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-900 hover:border-sky-500 text-slate-100 font-medium text-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            手动记一笔
          </button>
          <div className="relative">
            <button
              type="button"
              aria-expanded={showMoreMenu}
              onClick={() => setShowMoreMenu((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
              更多
              <ChevronDown className="w-3.5 h-3.5 opacity-70" />
            </button>
            {showMoreMenu && (
              <div className="absolute right-0 mt-1.5 w-44 rounded-lg border border-slate-700 bg-slate-900 shadow-xl py-1 z-30 text-sm">
                <button
                  type="button"
                  onClick={() => { setShowMoreMenu(false); handleExportIcs(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <CalendarPlus className="w-4 h-4 text-emerald-400" />
                  导出 .ics 解冻提醒
                </button>
                <button
                  type="button"
                  onClick={() => { setShowMoreMenu(false); openBackup(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Download className="w-4 h-4 text-sky-400" />
                  数据备份
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      </>}
      {sale && <SaleDialog rows={[sale]} name={ledgerName(sale)} onChange={onChange}
        close={saved=>{setSale(null); if(saved) setNotice("已记录成交");}}/>}
      {notice && (
        <div className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/20 rounded-lg px-3.5 py-2.5">
          {notice}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleAdd}
          className="bg-slate-900/90 border border-sky-500/30 rounded-xl p-5 grid grid-cols-1 md:grid-cols-4 gap-3.5"
        >
          <div className="md:col-span-4 flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-800/80">
            <span className="text-xs font-semibold text-slate-200">
              {fromInventory ? "从库存带入台账（填好购入总价即可保存）" : "手动记录一笔挂刀"}
            </span>
            <button
              type="button"
              onClick={() => setShowGameSettings((v) => !v)}
              className="text-[11px] text-slate-400 hover:text-sky-300"
            >
              {(GAME_PRESETS.find((g) => g.appid === appid)?.label ?? "CS2")} · 发行商费率 {Math.round(rate * 100)}%{" "}
              <span className="underline ml-1">{showGameSettings ? "收起" : "修改"}</span>
            </button>
          </div>
          {showGameSettings && (
            <div className="md:col-span-4 grid grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
              <div>
                <label className="block text-xs text-slate-400 mb-1">游戏分类</label>
                <select
                  value={appid}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setAppid(id);
                    const p = GAME_PRESETS.find((g) => g.appid === id);
                    if (p) setCooldownDays(String(p.defaultCooldown));
                  }}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-slate-100"
                >
                  {GAME_PRESETS.map((g) => (
                    <option key={g.appid} value={g.appid}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">发行商费率</label>
                <select
                  aria-label="发行商费率"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-slate-100"
                  value={rate}
                  onChange={e => setRate(Number(e.target.value))}
                >
                  {[0.1,0.05,0].map(r => <option key={r} value={r}>发行商费率 {r * 100}%</option>)}
                </select>
              </div>
            </div>
          )}
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">
              饰品英文名（或直接粘贴 Steam 市场链接）
            </label>
            <input
              required
              value={nameInput}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="AK-47 | Redline (Field-Tested)"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs text-slate-400 mb-1">购入平台</label>
            <input
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
            />
            <div className="mt-1.5 flex flex-wrap gap-1">
              {(currency === "CNY"
                ? ["网易 BUFF", "悠悠有品", "IGXE", "C5GAME", "Steam 市场"]
                : ["Skinport", "CSFloat", "BUFF163", "Steam Market"]
              ).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPlatform(p)}
                  className={`rounded px-1.5 py-0.5 text-[10px] border transition-colors ${
                    platform === p
                      ? "border-sky-500/70 bg-sky-500/20 text-sky-200"
                      : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-slate-400">
                {buyPriceMode === "total" ? `购入总价 (${currency})` : `购入单价 (${currency})`}
              </label>
              <div className="inline-flex rounded border border-slate-700 overflow-hidden text-[10px]">
                <button
                  type="button"
                  onClick={() => setBuyPriceMode("total")}
                  className={`px-1.5 py-0.5 ${buyPriceMode === "total" ? "bg-sky-500/25 text-sky-200" : "text-slate-400 hover:text-slate-200"}`}
                >
                  填总价
                </button>
                <button
                  type="button"
                  onClick={() => setBuyPriceMode("unit")}
                  className={`px-1.5 py-0.5 border-l border-slate-700 ${buyPriceMode === "unit" ? "bg-sky-500/25 text-sky-200" : "text-slate-400 hover:text-slate-200"}`}
                >
                  填单价
                </button>
              </div>
            </div>
            <input
              ref={buyPriceRef}
              type="number"
              step="0.01"
              required
              min="0.01"
              aria-label={buyPriceMode === "total" ? "实际购入总价" : "实际购入单价"}
              placeholder={buyPriceMode === "total" ? "填这批实付总金额" : "填每件实付金额"}
              value={buyPrice}
              onChange={(e) => setBuyPrice(e.target.value)}
              className="w-full bg-slate-950 border border-sky-500/50 rounded-lg px-3 py-2 text-sm font-mono text-slate-100 focus:border-sky-400 focus:outline-none"
            />
            {(() => {
              const v = parseFloat(buyPrice);
              const q = parseInt(quantity, 10);
              if (!(v > 0) || !(q > 0)) return null;
              return buyPriceMode === "total" ? (
                <div className="mt-1 text-[11px] text-slate-400 font-mono">
                  折合均价 {formatMoney(v / q, currency)} / 件
                </div>
              ) : q > 1 ? (
                <div className="mt-1 text-[11px] text-slate-400 font-mono">
                  合计总成本 {formatMoney(v * q, currency)}
                </div>
              ) : null;
            })()}
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">预期 Steam 卖价（单价 · 参考到期预估）</label>
            <input
              type="number"
              step="0.01"
              min="0"
              aria-label="预期 Steam 卖价"
              value={expectedSell}
              onChange={(e) => {
                expectedSellTouched.current = true;
                setExpectedSell(e.target.value);
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-slate-100"
            />
            {(() => {
              const p = parseFloat(expectedSell);
              const q = parseInt(quantity, 10);
              const netTotal = p > 0 && q > 0 ? calcFromBuyerPrice(p, rate).sellerReceives * q : 0;
              if (!sellEstimateHint && !(netTotal > 0)) return null;
              return (
                <div className="mt-1 text-[10px] leading-4 text-emerald-300/90 space-y-0.5">
                  {sellEstimateHint && <div>{sellEstimateHint}</div>}
                  {netTotal > 0 && (
                    <div className="font-mono text-emerald-400">
                      扣税预计实得总余额：{formatMoney(netTotal, currency)}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">数量 / 保护天数</label>
            <div className="flex gap-2">
              <input
                type="number"
                min="1"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-sm font-mono text-slate-100"
              />
              <input
                type="number"
                min="0"
                value={cooldownDays}
                onChange={(e) => setCooldownDays(e.target.value)}
                className="w-1/2 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-sm font-mono text-slate-100"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">买入时间</label>
            <input
              type="datetime-local"
              required
              aria-label="实际买入时间"
              value={boughtAtLocal}
              onChange={(e) => setBoughtAtLocal(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-sm text-slate-100"
            />
          </div>
          <div className="md:col-span-4 flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-lg bg-slate-800 text-slate-300 text-sm cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit" disabled={adding}
              className="px-5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              {adding ? "正在保存…" : "保存记录"}
            </button>
          </div>
        </form>
      )}

      {showSteam && (
        <SteamImportPanel allLedger={allLedger}
          currency={currency}
          items={items}
          onPrefill={prefillInventory}
          onChange={onChange}
        />
      )}

      {/* List */}
      {reviewing ? <SaleRows rows={sortedItems} currency={currency} name={ledgerName} icon={item=>lookup(item)?.icon_url}
        verify={item=>{ setSale(item); }}/>
        : sortedItems.length === 0 ? (
        <div className="bg-slate-900/60 border border-dashed border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">
          暂无交易记录
        </div>
      ) : (
        <div className="space-y-3">
          {sortedItems.map(item => {
            const unlock = getUnlockInfo(item, nowMs);
            const livePrice = item.sold_price ?? item.current_market_price ?? item.expected_sell_price;
            const liveNet = item.sold_net_received ?? calcFromBuyerPrice(livePrice, item.publisher_rate).sellerReceives;
            const liveRatio = liveNet > 0 ? item.buy_price / liveNet : 0;
            const expectedNet = calcFromBuyerPrice(item.expected_sell_price, item.publisher_rate).sellerReceives;
            const expectedRatio = expectedNet > 0 ? item.buy_price / expectedNet : 0;

            return (
              <div
                data-ledger-row={item.id} key={item.id}
                className="border-b border-slate-800 px-4 py-3 text-left">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-medium">
                        {item.game_label}
                      </span>
                      <ItemThumbnail name={item.market_hash_name || item.name} appid={item.appid} source={itemArt(item.market_hash_name,lookup(item)?.icon_url,item.appid)}/>
                      <span key={locale} className="font-semibold text-slate-100 break-words" title={item.market_hash_name || item.name}>
                        {ledgerName(item)}
                      </span>
                      <span className="text-xs text-slate-400">
                        x{item.quantity} · {item.platform} · 发行商费率 {item.publisher_rate * 100}%
                        {item.sold_at && " · " + new Date(item.sold_at).toLocaleString("zh-CN")}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono">
                      <span>{isSteamWalletCost(item)?"钱包扣款":"买入"}: {formatMoney(item.buy_price, currency)}</span>
                      <span>购入日: {new Date(item.bought_at).toLocaleDateString("zh-CN")}</span>
                      {!item.sold_at && <span>预期卖价: {item.expected_sell_price>0?formatMoney(item.expected_sell_price,currency):"—"}</span>}
                      <span className="text-sky-300">
                        {item.status === "sold" ? (item.sold_at ? "成交价" : "旧估价·待核实") : "参考价"}: {livePrice>0?formatMoney(livePrice,currency):"—"}
                        {liveNet>0&&" (净到账 "+formatMoney(liveNet,currency)+")"}
                      </span>
                      {item.sold_at && item.sold_price && item.sold_net_received && <>
                        <span className="text-slate-100">卖出总价 {formatMoney(Math.round(item.sold_price*100)*item.quantity/100,currency)}</span>
                        <span className="text-emerald-300">总到账 {formatMoney(Math.round(item.sold_net_received*100)*item.quantity/100,currency)}</span>
                      </>}
                      {isSteamWalletCost(item)?<span className="text-slate-500">钱包买入，不计现金挂刀</span>:<span
                        className={
                          liveRatio <= expectedRatio + 0.01 ? "text-emerald-400" : "text-amber-400"
                        }
                      >
                        挂刀比例: {liveRatio > 0 ? liveRatio.toFixed(3) : "--"} (原预期{" "}
                        {expectedRatio > 0 ? expectedRatio.toFixed(3) : "--"})
                      </span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {item.status !== "sold" && <button
                      onClick={() => handleRefreshPrice(item)}
                      disabled={!!refreshingId}
                      title="刷新 Steam 实时价"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${refreshingId === item.id ? "animate-spin" : ""}`}
                      />
                    </button>}
                    {item.status === "sold" && <button className="text-xs text-sky-300" onClick={() => { setSale(item); }}>核对成交</button>}
                    <select
                      aria-label={ledgerName(item) + " 状态"}
                      value={item.status}
                      onChange={(e) => handleStatusChange(item.id, e.target.value as LedgerStatus)}
                      className="bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      {!unlock.unlocked && <option value="locked">{item.unlock_unverified?"状态待核对":"保护期锁定中"}</option>}
                      {(unlock.unlocked||item.unlock_unverified) && <option value="ready">{item.unlock_unverified?"已核对：可上架":"已解锁待上架"}</option>}
                      <option value="listed">已上架出售中</option>
                      <option value="sold">已售出到账</option>
                    </select>
                    <button
                      onClick={() => {
                        if (removeId !== item.id) return setRemoveId(item.id);
                        onChange(rows => rows.filter(x => x.id !== item.id));
                        setRemoveId("");
                      }}
                      title="删除记录"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      {removeId === item.id && "确认删除"}<Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* 7-Day Cooldown Progress */}
                {item.status !== "sold" && (
                  <div className="mt-3 pt-3 border-t border-slate-800/80">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span
                        className={`flex items-center gap-1 font-medium ${
                          unlock.unlocked ? "text-emerald-400" : "text-amber-300"
                        }`}
                      >
                        {unlock.unlocked ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        {unlock.label}
                      </span>
                      <span className="text-slate-500">
                        解冻时间：{unlock.unlockDate?.toLocaleString("zh-CN")??"待在 Steam 核对"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
