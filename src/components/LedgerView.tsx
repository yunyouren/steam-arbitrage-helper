import { isSteamWalletCost, normalizeLedger, recordSale, timedStatus } from "../utils/ledger";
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
  Upload,
} from "lucide-react";
import { CurrencyCode, GAME_PRESETS, LedgerItem, LedgerStatus } from "../types";
import { calcFromBuyerPrice, formatMoney, parseSteamMarketUrl } from "../utils/steamFee";
import { exportIcsReminders, fetchSteamMarketPrice, fetchSteamOfficialHistory } from "../utils/tauriBridge";
import { forecastWeek } from "../utils/weekForecast";

interface Props {
  items: LedgerItem[];
  nowMs: number;
  currency: CurrencyCode;
  onChange: (update: (items: LedgerItem[]) => LedgerItem[]) => Promise<boolean>;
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

export const LedgerView: React.FC<Props> = ({ items, currency, onChange, nowMs }) => {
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
        ? `当前参考 Steam 现价 ${formatMoney(quotedPrice, currency)}，正在计算第 7 天到期预估价…`
        : "正在获取 Steam 历史并计算第 7 天到期预估价…"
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
        setSellEstimateHint(`参考 Steam 现价 ${formatMoney(livePrice, currency)}，正在计算第 7 天预估…`);
      }

      if (isLocked) {
        try {
          const hist = await fetchSteamOfficialHistory(730, item.name, 180);
          if (prefillSeq.current !== seq) return;
          const res = forecastWeek(
            { listing: hist.price_points, bid: [], volume: hist.volume_points },
            Date.now(),
            "listing"
          );
          if (res.forecast) {
            const f = res.forecast;
            if (!expectedSellTouched.current) {
              setExpectedSell(f.price.toFixed(2));
            }
            setSellEstimateHint(
              `第 7 天到期预估 ${formatMoney(f.price, currency)}（区间 ${formatMoney(f.low, currency)}~${formatMoney(f.high, currency)}）` +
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

  const [saleError, setSaleError] = useState("");
  const [sale, setSale] = useState<LedgerItem | null>(null);
  const [incoming, setIncoming] = useState<LedgerItem[] | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [pending, setPending] = useState<"restore" | "sale" | null>(null);
  const writing = useRef(false);
  const importVersion = useRef(0);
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
      setSaleError("");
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
        setNotice(`已更新 ${item.name} 实时价：${res.lowest_price_raw ?? res.lowest_price}`);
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

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `steam_ledger_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || writing.current) return;
    const version = ++importVersion.current;
    const reader = new FileReader();
    reader.onload = () => {
      if (writing.current || version !== importVersion.current) return;
      try {
        const parsed = JSON.parse(String(reader.result));
        const records = normalizeLedger(parsed, currency);
        if (!records.length || records.some(i => i.currency !== currency))
          throw new Error("请选择当前币种的非空台账");
        setIncoming(records);
        setRestoreError("");
        setNotice(null);
      } catch (err) {
        setNotice("导入失败：" + String(err));
      }
    };
    e.target.value = "";
    reader.readAsText(file);
  };

  const confirmRestore = async () => {
    if (!incoming || writing.current) return;
    ++importVersion.current;
    writing.current = true;
    setPending("restore");
    setRestoreError("");
    setNotice(null);
    try {
      if (!await onChange(() => incoming)) {
        setRestoreError("台账未替换，预览已保留。请排除保存错误后重试。");
        return;
      }
      setSale(null);
      setIncoming(null);
      setNotice("已导入台账");
    } finally {
      writing.current = false;
      setPending(null);
    }
  };

  const confirmSale = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!sale || writing.current) return;
    const data = new FormData(e.currentTarget);
    writing.current = true;
    setPending("sale");
    setSaleError("");
    setNotice(null);
    let validation = "";
    try {
      const saved = await onChange(rows => {
        try {
          const row = rows.find(item => item.id === sale.id);
          if (!row || row.quantity !== sale.quantity || timedStatus(row, nowMs).status !== sale.status
            || row.sold_at !== sale.sold_at || row.sold_price !== sale.sold_price
            || row.sold_net_received !== sale.sold_net_received || row.bought_at !== sale.bought_at) {
            throw new Error("原记录已更新，请取消后重新打开成交表单核对。");
          }
          const split = recordSale(row, Number(data.get("qty")), Number(data.get("price")),
            Number(data.get("net")), new Date(String(data.get("at"))).toISOString());
          return rows.flatMap(item => item.id === sale.id ? split : [item]);
        } catch (err) {
          validation = String(err);
          throw err;
        }
      });
      if (!saved) {
        setSaleError(validation || "成交未保存，填写内容已保留。请排除保存错误后重试。");
        return;
      }
      setSale(null);
      setNotice("已记录成交");
    } finally {
      writing.current = false;
      setPending(null);
    }
  };

  const sortedItems = [...items].sort((a, b) => {
    if (a.status === "sold" && b.status !== "sold") return 1;
    if (a.status !== "sold" && b.status === "sold") return -1;
    const ua = new Date(a.bought_at).getTime() + a.cooldown_days * 86400 * 1000;
    const ub = new Date(b.bought_at).getTime() + b.cooldown_days * 86400 * 1000;
    return ua - ub;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Clock className="w-5 h-5 text-sky-400" />
            7 天保护期台账与解冻倒计时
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
                  onClick={() => { setShowMoreMenu(false); handleExportJson(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-slate-800"
                >
                  <Download className="w-4 h-4 text-sky-400" />
                  备份台账 (.json)
                </button>
                <label className="w-full flex items-center gap-2 px-3 py-2 text-left text-slate-200 hover:bg-slate-800 cursor-pointer">
                  <Upload className="w-4 h-4 text-amber-400" />
                  导入备份 (.json)
                  <input
                    type="file"
                    disabled={!!pending}
                    accept=".json"
                    onChange={(e) => { setShowMoreMenu(false); handleImportJson(e); }}
                    className="hidden"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>

      {incoming && <div className="p-3 bg-amber-950 rounded-lg text-sm">
        将替换当前 {currency} 台账的全部记录，共导入 {incoming.length} 条。旧记录按当前币种和 10% 费率读取。
        <button className="ml-3 underline" disabled={!!pending} onClick={confirmRestore}>
          {pending === "restore" ? "正在替换…" : "确认替换"}
        </button>
        <button className="ml-3" disabled={!!pending} onClick={() => { ++importVersion.current; setIncoming(null); }}>取消</button>
        {restoreError && <p role="alert" className="mt-2 text-rose-300">{restoreError}</p>}
      </div>}
      {sale && <div className="fixed inset-0 z-50 grid place-items-center bg-black/60">
        <form className="w-96 rounded-xl bg-slate-900 p-6 space-y-4 border border-slate-700" onSubmit={confirmSale}>
          <h3 className="font-semibold break-words">记录成交 · {sale.name} ({currency})</h3>
          {[
            ["qty","成交数量",sale.quantity], ["price","成交单价",sale.sold_price ?? ""],
            ["net","单件实际到账",sale.sold_net_received ?? ""]
          ].map(([name,label,value]) => <label key={name} className="block text-sm">{label}
            <input required disabled={!!pending} name={String(name)} type="number" step={name === "qty" ? 1 : 0.01}
              min={name === "qty" ? 1 : 0.01} max={name === "qty" ? sale.quantity : undefined}
              readOnly={name === "qty" && sale.status === "sold"} defaultValue={value} className="block w-full rounded bg-slate-800 p-2"/>
          </label>)}
          <label className="block text-sm">本地成交时间<input required disabled={!!pending} type="datetime-local" step="0.001" name="at"
            className="block w-full rounded bg-slate-800 p-2"
            defaultValue={localTime(sale.sold_at)}/></label>
          {saleError && <div role="alert" className="text-sm text-rose-300">{saleError}</div>}
          <button disabled={!!pending} className="rounded bg-sky-600 px-4 py-2">{pending === "sale" ? "正在保存…" : "确认成交"}</button>
          <button type="button" className="ml-4" disabled={!!pending} onClick={() => { setSale(null); setSaleError(""); }}>取消</button>
        </form>
      </div>}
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
        <SteamImportPanel
          currency={currency}
          items={items}
          onPrefill={prefillInventory}
          onChange={onChange}
        />
      )}

      {/* List */}
      {sortedItems.length === 0 ? (
        <div className="bg-slate-900/60 border border-dashed border-slate-800 rounded-xl p-10 text-center text-slate-400 text-sm">
          还没有挂刀记录。点击右上角「记一笔挂刀」或在计算器里一键录入。
        </div>
      ) : (
        <div className="space-y-3">
          {sortedItems.map((item) => {
            const unlock = getUnlockInfo(item, nowMs);
            const livePrice = item.sold_price ?? item.current_market_price ?? item.expected_sell_price;
            const liveNet = item.sold_net_received ?? calcFromBuyerPrice(livePrice, item.publisher_rate).sellerReceives;
            const liveRatio = liveNet > 0 ? item.buy_price / liveNet : 0;
            const expectedNet = calcFromBuyerPrice(item.expected_sell_price, item.publisher_rate).sellerReceives;
            const expectedRatio = expectedNet > 0 ? item.buy_price / expectedNet : 0;

            return (
              <div
                key={item.id}
                className={`bg-slate-900/80 border rounded-xl p-4 transition ${
                  item.status === "sold"
                    ? "border-slate-800/70 opacity-75"
                    : unlock.unlocked
                    ? "border-emerald-500/40"
                    : "border-slate-800"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-medium">
                        {item.game_label}
                      </span>
                      <span className="font-semibold text-slate-100">{item.name}</span>
                      <span className="text-xs text-slate-400">
                        x{item.quantity} · {item.platform} · 发行商费率 {item.publisher_rate * 100}%
                        {item.sold_at && " · " + new Date(item.sold_at).toLocaleString("zh-CN")}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400 mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono">
                      <span>{isSteamWalletCost(item)?"钱包扣款":"买入"}: {formatMoney(item.buy_price, currency)}</span>
                      <span>购入日: {new Date(item.bought_at).toLocaleDateString("zh-CN")}</span>
                      <span>预期卖价: {item.expected_sell_price>0?formatMoney(item.expected_sell_price,currency):"—"}</span>
                      <span className="text-sky-300">
                        {item.status === "sold" ? (item.sold_at ? "成交价" : "旧估价·待核实") : "参考价"}: {livePrice>0?formatMoney(livePrice,currency):"—"}
                        {liveNet>0&&" (净到账 "+formatMoney(liveNet,currency)+")"}
                      </span>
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
                    <button
                      onClick={() => handleRefreshPrice(item)}
                      disabled={!!refreshingId || item.status === "sold"}
                      title="刷新 Steam 实时价"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${refreshingId === item.id ? "animate-spin" : ""}`}
                      />
                    </button>
                    {item.status === "sold" && <button className="text-xs text-sky-300" onClick={() => { setSaleError(""); setSale(item); }}>核对成交</button>}
                    <select
                      aria-label={item.name + " 状态"}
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
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          unlock.unlocked ? "bg-emerald-400" : "bg-sky-400"
                        }`}
                        style={{ width: `${unlock.progress}%` }}
                      />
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
