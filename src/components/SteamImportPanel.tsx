import { reconcileInventory } from "../utils/portfolio";
import { useEffect,useMemo,useRef,useState } from "react";
import { ImageOff, LayoutGrid, List, ShieldAlert } from "lucide-react";
import type { CurrencyCode,LedgerItem } from "../types";
import { approvedItemImage } from "../utils/itemArt";
import { displayItemName } from "../utils/itemNames";
import { formatLocalUnlockTime, groupInventory, isSteamPluginExport, parseSteamPurchases, steamId, steamPurchaseEntry,
  type InventoryAsset, type InventoryGroup, type PurchasePreview } from "../utils/steamImport";
import { calcFromBuyerPrice, formatMoney } from "../utils/steamFee";
import { fetchSteamMarketPrice, openSteamLoginWindow, openSteamMarketHistory, readMySteamInventory, readPublicSteamInventory } from "../utils/tauriBridge";

function InvThumb({ src, alt, compact = false }: { src?: string | null; alt: string; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const safeUrl = useMemo(() => approvedItemImage(src), [src]);
  useEffect(() => {
    setFailed(false);
  }, [safeUrl]);
  if (!safeUrl || failed) {
    return (
      <span className={`flex items-center justify-center text-slate-600 ${compact ? "h-9 w-11" : "h-20 w-full"}`}>
        <ImageOff size={compact ? 15 : 22} aria-hidden="true" />
      </span>
    );
  }
  return (
    <img
      src={safeUrl}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={compact ? "h-9 w-11 shrink-0 object-contain" : "h-20 w-full object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.55)]"}
    />
  );
}

type Props={allLedger:LedgerItem[];currency:CurrencyCode;items:LedgerItem[];onPrefill:(group:InventoryGroup,quotedPrice?:number|null)=>void;
  onChange:(update:(rows:LedgerItem[])=>LedgerItem[])=>Promise<boolean>};

export function SteamImportPanel({allLedger,currency,items,onPrefill,onChange}:Props) {
  const [tab,setTab]=useState<"inventory"|"purchases">("inventory");
  const [showOtherImports,setShowOtherImports]=useState(false);
  const [profile,setProfile]=useState("");
  const [inventory,setInventory]=useState<InventoryAsset[]>([]);
  const [activeId,setActiveId]=useState("");
  const [invSource,setInvSource]=useState<"public"|"my">("my");
  const [next,setNext]=useState<string|null>(null);
  const [loaded,setLoaded]=useState(false);
  const [inventoryMsg,setInventoryMsg]=useState("");
  const [search,setSearch]=useState("");
  const [busy,setBusy]=useState(false);
  const invBusy=useRef(false);
  const [selectedInv,setSelectedInv]=useState<Set<string>>(()=>new Set());
  const [invQuotes,setInvQuotes]=useState<Record<string,{price:number|null;net:number;error?:string}>>({});
  const [valuing,setValuing]=useState(false);
  const [valueProgress,setValueProgress]=useState("");
  const [invLayout,setInvLayout]=useState<"grid"|"list">("grid");
  const stopValuing=useRef(false);
  useEffect(() => () => { stopValuing.current = true; }, []);
  const [mode,setMode]=useState<"steam"|"table">("steam");
  const [history,setHistory]=useState("");
  const [html,setHtml]=useState("");
  const [year,setYear]=useState("");
  const [preview,setPreview]=useState<PurchasePreview|null>(null);
  const [checked,setChecked]=useState<Set<string>>(new Set());
  const [purchaseMsg,setPurchaseMsg]=useState("");
  const [writing,setWriting]=useState(false);
  const [retry,setRetry]=useState<LedgerItem[]|null>(null);
  const saveLock=useRef(false);
  const [incomplete,setIncomplete]=useState(false);
  const groups=useMemo(()=>groupInventory(inventory),[inventory]);
  const uniqueItems=useMemo(()=>new Set(items.map(i=>i.id)),[items]);
  const choices=preview?.rows.filter(r=>!uniqueItems.has(r.id))??[];
  const [scope,setScope] = useState<"all"|"locked"|"ready"|"selected">("all");
  const differences=useMemo(()=>reconcileInventory(groups,allLedger),[groups,allLedger]);
  const groupKey = (g: InventoryGroup) => [g.name,g.trade_protected ? 1 : 0,g.unlock_at ?? ""].join("\x1f");
  const query = search.trim().toLowerCase();
  const matching = groups.filter(g => g.name.toLowerCase().includes(query) ||
    displayItemName(g.name, g.zh_name).toLowerCase().includes(query));
  const filters = [
    { key:"all", title:"全部库存", rows:matching },
    { key:"locked", title:"保护期", rows:matching.filter(g=>g.trade_protected) },
    { key:"ready", title:"可上架", rows:matching.filter(g=>g.marketable && !g.trade_protected) },
    { key:"selected", title:"已勾选", rows:matching.filter(g=>selectedInv.has(groupKey(g))) },
  ] as const;
  const list = filters.find(f=>f.key===scope)!.rows;
  const hiddenCount = selectedInv.size - list.filter(g=>selectedInv.has(groupKey(g))).length;

  async function loadInventory(more=false, modeOverride?: "public" | "my") {
    if (invBusy.current)return;
    setInventoryMsg("");
    const useMode = modeOverride ?? invSource;
    try{
      const id = useMode === "public" ? steamId(profile) : "__my__";
      if(more&&(id!==activeId||!next))throw new Error("来源已变更，请重新读取首页");
      invBusy.current=true;
      setBusy(true);
      setInvSource(useMode);
      if(!more){setScope("all");setSearch("");setValueProgress("");setInventory([]);setLoaded(false);setNext(null);setSelectedInv(new Set());setInvQuotes({});}
      const page = useMode === "my"
        ? await readMySteamInventory(more ? next : null)
        : await readPublicSteamInventory(id, more ? next : null);
      setInventory(old=>more?[...new Map([...old,...page.items].map(a=>[a.id,a])).values()]:page.items);
      setLoaded(true);
      setActiveId(id);
      const cap=(more?inventory.length:0)+page.items.length>=1000;
      setIncomplete(prev=>(more&&prev)||!!page.protected_incomplete||!!page.skipped||!!(cap&&page.next));
      setNext(cap?null:page.next);
      const protectedCount = page.items.filter(a => a.trade_protected).length;
      setInventoryMsg("本页读取 "+page.items.length+" 条库存"+(protectedCount?"（含 "+protectedCount+" 条 7 天保护期饰品）":"")+(page.skipped?"，跳过 "+page.skipped+" 条字段不完整的项目":"")+
        (page.total!=null?"，Steam 报告库存 "+page.total+" 条":"")+(cap?"。已到达本次预览上限。":"。库存不包含买入成本或购买日期。"));
    }catch(e){
      const msg = e instanceof Error ? e.message : String(e);
      if (useMode === "my" && (msg.includes("登录") || msg.includes("Cookie") || msg.includes("未检测"))) {
        setInventoryMsg("尚未检测到 Steam 登录态，已为你弹出官方扫码窗口；登录成功后请再点一次「一键读取我的库存」。");
        void openSteamLoginWindow().catch(() => {});
      } else {
        setInventoryMsg(msg);
      }
    }
    finally{invBusy.current=false;setBusy(false);}
  }

  const toggleInvItem = (name: string) => {
    setSelectedInv((prev) => {
      const n = new Set(prev);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });
  };

  const canValueOrLedger = (g: InventoryGroup) => g.marketable || !!g.trade_protected;
  async function runBatchValuation() {
    const targets = groups.filter((g) => canValueOrLedger(g) && selectedInv.has(groupKey(g)));
    const uniqueNames = [...new Set(targets.map((g) => g.name))];
    if (!uniqueNames.length) {
      setInventoryMsg("请先勾选至少一件可进市场或保护期内的饰品再估价。");
      return;
    }
    stopValuing.current = false;
    setValuing(true);
    setValueProgress(`准备估价 ${uniqueNames.length} 种饰品...`);
    let done = 0;
    for (const name of uniqueNames) {
      if (stopValuing.current) break;
      done += 1;
      setValueProgress(`正在估价 ${done} / ${uniqueNames.length}：${name}`);
      try {
        const res = await fetchSteamMarketPrice(730, name, currency, false);
        const price = res.lowest_price ?? res.median_price ?? null;
        const net = price ? calcFromBuyerPrice(price, 0.1).sellerReceives : 0;
        setInvQuotes((old) => ({
          ...old,
          [name]: { price, net, error: price ? undefined : "无有效报价" },
        }));
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setInvQuotes((old) => ({ ...old, [name]: { price: null, net: 0, error: msg } }));
        if (msg.includes("429")) {
          setInventoryMsg("Steam 触发限流 (429)，已暂停批量估价，请稍后继续。");
          break;
        }
      }
    }
    setValuing(false);
    setValueProgress(stopValuing.current ? "已停止批量估价" : `已完成 ${done} 种饰品估价`);
  }

  const valuationSummary = useMemo(() => {
    let pricedKinds = 0;
    let pricedQty = 0;
    let totalGross = 0;
    let totalNet = 0;
    for (const g of groups) {
      if (!selectedInv.has(groupKey(g))) continue;
      const q = invQuotes[g.name];
      if (q && q.price !== null && q.net > 0) {
        pricedKinds += 1;
        pricedQty += g.quantity;
        totalGross += q.price * g.quantity;
        totalNet += q.net * g.quantity;
      }
    }
    return { pricedKinds, pricedQty, totalGross, totalNet };
  }, [groups, selectedInv, invQuotes]);

  function clearPreview(){setPreview(null);setChecked(new Set());setPurchaseMsg("");}
  function buildPreview(nextHtml=html,nextText=history,nextMode=mode){
    if(retry)return;
    setChecked(new Set());
    try{
      const result=parseSteamPurchases({text:nextText,html:nextHtml,mode:nextMode,currency,year});
      setPreview(result);
      setPurchaseMsg(result.rows.length?"核对日期、币种与实际单价，再勾选仍要记台账的饰品。":
        "没有识别到确定的 CS2 买入记录。请选中包含 +、饰品、日期和价格的市场历史行；没显示年份时在上面补填。也可用表格格式。");
    }catch(e){setPreview(null);setPurchaseMsg(e instanceof Error?e.message:String(e));}
  }
  async function readPurchaseFile(file:File|undefined){
    if(!file||retry)return;
    if(file.size>1_000_000){setPurchaseMsg("请上传小于 1 MB 的页面或表格");return;}
    try {
      const text=await file.text();
      if(/\.html?$/i.test(file.name)){
        setMode("steam");setHtml(text);setHistory(""); buildPreview(text,"","steam");
      }else{
        setMode("table");setHtml("");setHistory(text);buildPreview("",text,"table");
      }
    }catch{setPurchaseMsg("读取文件失败");}
  }
  async function commit(){
    if(saveLock.current)return;
    const entries=retry??choices.filter(row=>checked.has(row.id)).map(steamPurchaseEntry);
    if(!entries.length)return;
    saveLock.current=true;setWriting(true);setPurchaseMsg("");
    try {
      const saved=await onChange(rows=>{
        const ids=new Set(rows.map(i=>i.id));
        return [...entries.filter((i)=>!ids.has(i.id)),...rows];
      });
      if(!saved){setRetry(entries);setPurchaseMsg("尚未确认写入。处理顶部的保存错误后，点击重试；不会重复插入。");return;}
      setRetry(null);setChecked(new Set());setPurchaseMsg("已确认 "+entries.length+" 条所选 Steam 记录保存到台账；已存在的记录未重复加入。");
    }catch(e){setRetry(entries);setPurchaseMsg(e instanceof Error?e.message:String(e));}
    finally{saveLock.current=false;setWriting(false);}
  }

  return <section aria-label="Steam 只读导入" className="space-y-3 rounded-xl border border-sky-700/40 bg-slate-900 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h3 className="text-sm font-semibold text-slate-100">我的 CS2 库存（含 7 天保护期）</h3>
        <p className="text-[11px] text-slate-400">支持私密库，未登录时点读取会自动弹扫码窗</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => { void openSteamLoginWindow().catch(e => setInventoryMsg(String(e))); }}
          className="text-xs text-slate-400 hover:text-sky-300 underline disabled:opacity-50">
          扫码/换号
        </button>
        <button type="button" disabled={busy} onClick={() => { setTab("inventory"); void loadInventory(false, "my"); }}
          className="rounded-lg bg-emerald-400 hover:bg-emerald-300 px-3.5 py-1.5 text-xs font-semibold text-emerald-950 disabled:opacity-50">
          {busy && invSource === "my" ? "读取中…" : "一键读取我的库存"}
        </button>
      </div>
    </div>
    {inventoryMsg&&<p role="status" className="text-xs text-sky-200">{inventoryMsg}</p>}
    {tab==="inventory"&&<>
      {loaded&&<>
        {invSource==="my" && (next||incomplete ?
          <p className="text-xs text-amber-300">库存未读全、保护期库存未核实或有跳过项目，暂不对账。</p> :
          <details className="rounded-lg border border-slate-700 p-3 text-sm">
            <summary className="cursor-pointer text-sky-300">库存与台账对账 · {differences.length} 种数量不符</summary>
            <p className="my-2 text-xs text-slate-400">仅比较本次读取的 CS2 库存与本机全部币种未售、未上架持仓。请核对账号，差异不会自动改账。</p>
            <div className="max-h-60 overflow-auto">{differences.map(r=><div key={r.name} className="flex justify-between gap-4 border-t border-slate-800 py-2">
              <span title={r.name}>{displayItemName(r.name,r.zh)}</span>
              <span className="whitespace-nowrap">库存 {r.actual} · 台账 {r.expected} · {r.actual>r.expected?"多":"少"} {Math.abs(r.actual-r.expected)}</span>
            </div>)}</div>
          </details>)}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {filters.map(f=><button key={f.key} type="button" aria-pressed={scope===f.key}
            onClick={()=>setScope(f.key)}
            className="rounded-md px-3 py-2 text-slate-300 bg-slate-900 aria-pressed:bg-sky-900 aria-pressed:text-sky-100">
            {f.title} <b className="ml-1 tabular-nums">{f.rows.length}</b>
          </button>)}
          {hiddenCount>0 && <span className="text-amber-300">另有 {hiddenCount} 组已选，计入批量估价</span>}
          {(search||scope!=="all") && <button className="ml-auto text-sky-300" type="button"
            onClick={()=>{setScope("all");setSearch("");}}>重置筛选</button>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input type="search" aria-label="筛选已读取的库存" value={search} onChange={e=>setSearch(e.target.value)}
            placeholder="在已读取的库存中搜索" className="min-w-44 flex-1 rounded border border-slate-700 bg-slate-950 p-2 text-sm"/>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <div className="inline-flex rounded border border-slate-700 overflow-hidden mr-1">
              <button type="button" aria-label="仓库网格视图" aria-pressed={invLayout === "grid"}
                onClick={() => setInvLayout("grid")}
                className={`px-2 py-1.5 flex items-center gap-1 ${invLayout === "grid" ? "bg-sky-500/20 text-sky-300" : "text-slate-400 hover:text-slate-200"}`}>
                <LayoutGrid size={13} />
              </button>
              <button type="button" aria-label="紧凑列表视图" aria-pressed={invLayout === "list"}
                onClick={() => setInvLayout("list")}
                className={`px-2 py-1.5 flex items-center gap-1 border-l border-slate-700 ${invLayout === "list" ? "bg-sky-500/20 text-sky-300" : "text-slate-400 hover:text-slate-200"}`}>
                <List size={13} />
              </button>
            </div>
            <button type="button" disabled={valuing} onClick={() => setSelectedInv(prev=>new Set([...prev,...list.filter(canValueOrLedger).map(groupKey)]))}
              className="rounded border border-slate-700 px-2.5 py-1.5 text-slate-300 hover:border-sky-500 disabled:opacity-40">
              选中当前可估价项
            </button>
            <button type="button" disabled={valuing} onClick={() => setSelectedInv(new Set())}
              className="rounded border border-slate-700 px-2.5 py-1.5 text-slate-300 hover:border-sky-500 disabled:opacity-40">
              全部取消
            </button>
            {valuing ? (
              <button type="button" onClick={() => { stopValuing.current = true; }}
                className="rounded-lg bg-rose-500/20 border border-rose-500/40 px-3 py-1.5 font-semibold text-rose-200">
                停止估价
              </button>
            ) : (
              <button type="button" disabled={selectedInv.size === 0} onClick={() => { void runBatchValuation(); }}
                className="rounded-lg bg-sky-400 hover:bg-sky-300 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-40">
                一键批量估价 ({selectedInv.size})
              </button>
            )}
          </div>
        </div>

        {(valueProgress || valuationSummary.pricedKinds > 0) && (
          <div className="rounded-lg border border-sky-700/40 bg-slate-950/80 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              {valueProgress && <div className="text-[11px] text-sky-300">{valueProgress}</div>}
              {valuationSummary.pricedKinds > 0 && (
                <div className="text-xs text-slate-300 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <span>已估价 <b>{valuationSummary.pricedKinds}</b> 种（共 <b>{valuationSummary.pricedQty}</b> 件）</span>
                  <span>挂牌总价：<span className="font-mono text-slate-200">{formatMoney(valuationSummary.totalGross, currency)}</span></span>
                  <span>
                    扣税预计到手余额：
                    <b className="font-mono text-base text-emerald-400 ml-1">
                      {formatMoney(valuationSummary.totalNet, currency)}
                    </b>
                  </span>
                </div>
              )}
            </div>
            <a href="https://steamcommunity.com/my/inventory/#730" target="_blank" rel="noreferrer"
              className="text-xs text-sky-300 underline shrink-0">
              去 Steam 库存卖出 ↗
            </a>
          </div>
        )}

        {invLayout === "grid" ? (
          <div className="max-h-[460px] overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2.5">
            {list.length ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(152px,1fr))] gap-2.5">
                {list.map((group) => {
                  const key = groupKey(group);
                  const q = invQuotes[group.name];
                  const isChecked = selectedInv.has(key);
                  const selectable = canValueOrLedger(group);
                  const accent = group.rarity_color ?? (group.trade_protected ? "#f59e0b" : "#475569");
                  return (
                    <div
                      key={key}
                      onClick={() => {
                        if (selectable && !valuing) toggleInvItem(key);
                      }}
                      title={group.unlock_hint ? `${group.name}\n${group.unlock_hint}` : group.name}
                      style={{ borderBottomColor: accent }}
                      className={`group relative flex flex-col justify-between rounded-lg border border-b-[3px] p-2 transition-colors ${
                        selectable ? "cursor-pointer" : "opacity-65 cursor-default"
                      } ${
                        isChecked
                          ? "border-sky-400/80 bg-sky-500/15 ring-1 ring-sky-400/60"
                          : group.trade_protected
                          ? "border-amber-500/40 bg-gradient-to-b from-amber-950/20 to-slate-950 hover:border-amber-400/70"
                          : "border-slate-800 bg-gradient-to-b from-slate-900/90 to-slate-950 hover:border-slate-600"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <div className="flex items-center gap-1 min-w-0">
                          {selectable ? (
                            <input
                              type="checkbox"
                              aria-label={`选择 ${group.name}`}
                              disabled={valuing}
                              checked={isChecked}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => toggleInvItem(key)}
                              className="accent-sky-400 cursor-pointer shrink-0"
                            />
                          ) : (
                            <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400">不可售</span>
                          )}
                          {group.trade_protected && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 border border-amber-500/40 px-1 py-0.5 text-[10px] text-amber-300 truncate">
                              <ShieldAlert size={10} className="shrink-0" />
                              保护期
                            </span>
                          )}
                        </div>
                        <span className="rounded bg-slate-950/90 border border-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 shrink-0">
                          ×{group.quantity}
                        </span>
                      </div>

                      <div className="my-1 flex items-center justify-center rounded bg-slate-950/50 py-1.5 px-1">
                        <InvThumb src={group.icon_url} alt={group.name} />
                      </div>

                      <div className="mt-1 space-y-1">
                        <div className="line-clamp-2 min-h-[2rem] text-[11px] leading-4 text-slate-200 break-words" title={group.name}>
                          {displayItemName(group.name, group.zh_name)}
                        </div>

                        {(group.unlock_at || group.unlock_hint) && (
                          <div className="text-[10px] text-amber-300/90 truncate" title={group.unlock_hint ?? group.unlock_at ?? undefined}>
                            {formatLocalUnlockTime(group.unlock_at, group.unlock_hint) ?? group.unlock_hint}
                          </div>
                        )}

                        {q && (
                          q.price !== null ? (
                            <div className="rounded bg-emerald-950/60 border border-emerald-700/40 px-1.5 py-1 font-mono text-[10px] leading-tight text-emerald-300">
                              <div>{formatMoney(q.price, currency)}</div>
                              <div className="text-emerald-400 font-semibold">实得 {formatMoney(q.net * group.quantity, currency)}</div>
                            </div>
                          ) : (
                            <div className="text-[10px] text-amber-300 truncate">{q.error ?? "估价失败"}</div>
                          )
                        )}

                        <div className="flex items-center justify-end pt-0.5">
                          <button
                            type="button"
                            disabled={!selectable}
                            title={!selectable ? "Steam 未标注该饰品可进市场" : undefined}
                            onClick={(e) => {
                              e.stopPropagation();
                              onPrefill(group, q?.price ?? null);
                            }}
                            className="text-[11px] text-sky-300 hover:text-sky-200 underline disabled:text-slate-600 disabled:no-underline"
                          >
                            带到台账
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="p-3 text-xs text-slate-400">没有可展示的饰品。</p>
            )}
          </div>
        ) : (
          <div className="max-h-72 overflow-auto rounded border border-slate-800">
            {list.length ? list.map((group) => {
              const key = groupKey(group);
              const q = invQuotes[group.name];
              const isChecked = selectedInv.has(key);
              const selectable = canValueOrLedger(group);
              return (
                <div
                  key={key}
                  style={{ borderLeftColor: group.rarity_color ?? (group.trade_protected ? "#f59e0b" : "#334155") }}
                  className={`flex flex-wrap items-center justify-between gap-2 border-b border-l-2 border-slate-800 p-2 text-xs ${isChecked ? "bg-sky-500/10" : ""}`}
                >
                  <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                    <input type="checkbox" disabled={!selectable || valuing} checked={isChecked}
                      onChange={() => toggleInvItem(key)} className="accent-sky-400 cursor-pointer" />
                    <InvThumb src={group.icon_url} alt={group.name} compact />
                    <span className="truncate" title={group.name}>
                      {displayItemName(group.name, group.zh_name)} · <b>{group.quantity}</b> 件
                    </span>
                    {group.trade_protected && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] text-amber-300 shrink-0">
                        <ShieldAlert size={10} /> 保护期
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-3 shrink-0">
                    {q && (
                      q.price !== null ? (
                        <span className="font-mono text-[11px] text-emerald-300">
                          {formatMoney(q.price, currency)} → 实得 {formatMoney(q.net * group.quantity, currency)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-amber-300">{q.error ?? "估价失败"}</span>
                      )
                    )}
                    <button disabled={!selectable} title={!selectable ? "Steam 未标注该饰品可进市场" : undefined}
                      onClick={() => onPrefill(group, q?.price ?? null)} className="text-sky-300 underline disabled:text-slate-500">带到台账</button>
                  </div>
                </div>
              );
            }) : <p className="p-3 text-xs text-slate-400">没有可展示的饰品。</p>}
          </div>
        )}
        {next&&<button disabled={busy} onClick={()=>{void loadInventory(true);}} className="text-xs text-sky-300 underline">读取下一页库存</button>}
      </>}
    </>}

    <details open={showOtherImports} onToggle={e => setShowOtherImports(e.currentTarget.open)}
      className="rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-2 text-xs text-slate-400">
      <summary className="cursor-pointer select-none hover:text-slate-200">
        其他导入方式（免登录查公开库 / Steam 市场购买记录）
      </summary>
      <div className="mt-3 space-y-3">
        <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();setTab("inventory");void loadInventory(false, "public");}}>
          <input aria-label="SteamID64 或数字个人资料链接" value={profile} disabled={busy}
            onChange={e=>{setProfile(e.target.value);setNext(null);setLoaded(false);setInventory([]);setInventoryMsg("");}}
            placeholder="输入 17 位 SteamID64 / 公开资料链接（仅查公开库，不含保护期）" className="min-w-56 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"/>
          <button disabled={busy||!profile.trim()} className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 disabled:opacity-50">
            {busy && invSource === "public" ? "读取中…" : "读取公开库"}
          </button>
        </form>
        <div className="border-t border-slate-800 pt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-300 font-medium">Steam 市场购买记录导入（HTML / TSV）</span>
            <button disabled={writing||!!retry} onClick={()=>{void openSteamMarketHistory().catch(e=>setPurchaseMsg(e instanceof Error?e.message:String(e)));}}
              className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-sky-300 disabled:opacity-50">
              打开 Steam 市场历史 ↗
            </button>
          </div>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label>输入格式<select value={mode} disabled={!!retry||writing} onChange={e=>{setMode(e.target.value as "steam"|"table");clearPreview();}}
          className="ml-1 rounded border border-slate-700 bg-slate-950 p-1.5"><option value="steam">Steam 市场历史</option><option value="table">表格两列以上（Tab 分隔）</option></select></label>
        <label>日期未显示年份时填<input type="number" min="2008" max="2100" value={year} disabled={!!retry||writing}
          onChange={e=>{setYear(e.target.value);clearPreview();}} placeholder="年份" className="ml-1 w-20 rounded border border-slate-700 bg-slate-950 p-1.5"/></label>
        <label className="text-sky-300 underline cursor-pointer">读取 HTML / TSV
          <input type="file" accept=".html,.htm,.tsv,.txt" className="sr-only" disabled={!!retry||writing}
            onChange={e=>{const file=e.target.files?.[0];e.target.value="";void readPurchaseFile(file);}}/>
        </label>
      </div>
      <textarea aria-label="粘贴 Steam 购买记录" value={history} disabled={!!retry||writing}
        onChange={e=>{setHistory(e.target.value);setHtml("");clearPreview();}}
        onPaste={e=>{
          const text=e.clipboardData.getData("text/plain");
          const plugin=isSteamPluginExport(text);
          const nextMode=plugin?"table":mode;
          const rich=nextMode==="steam"?e.clipboardData.getData("text/html"):"";
          if(!text&&!rich)return;
          e.preventDefault();
          setMode(nextMode);setHistory(text);setHtml(rich);buildPreview(rich,text,nextMode);
        }}
        rows={4} placeholder={mode==="table"?"日期<Tab>英文饰品名<Tab>实付单价<Tab>数量（可省）":"在此粘贴插件输出或复制的 Steam 市场历史，自动预览。"}
        className="w-full rounded border border-slate-700 bg-slate-950 p-2 text-sm"/>
      <div className="flex flex-wrap items-center gap-2">
        <button disabled={writing||!!retry||(!history&&!html)} onClick={()=>buildPreview()} className="rounded border border-sky-700 px-3 py-1.5 text-xs text-sky-200 disabled:opacity-50">解析并预览</button>
        <span className="text-xs text-slate-400">当前台账：{currency}。请核对 ¥／$ 符号与原账单币种，不自动换汇。</span>
      </div>
      {purchaseMsg&&<p role="status" className="text-xs text-sky-200">{purchaseMsg}</p>}
      {preview&&preview.rows.length>0&&<div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span>识别 {preview.rows.length} 条 · 跳过 {preview.skipped} 条 · 已存在 {preview.rows.length-choices.length} 条</span>
          <button className="text-sky-300 underline" disabled={writing||!!retry} onClick={()=>setChecked(new Set(choices.map(r=>r.id)))}>全选可导入项</button>
        </div>
        <div className="max-h-64 overflow-auto rounded border border-slate-800">
          <table className="w-full text-xs"><thead><tr className="text-left text-slate-400"><th className="p-2">选择</th><th>饰品</th><th>买入日</th><th>实付单价</th><th>数量</th></tr></thead>
            <tbody>{preview.rows.map(row=><tr key={row.id} className="border-t border-slate-800">
              <td className="p-2"><input type="checkbox" aria-label={"选择 "+row.name} checked={checked.has(row.id)}
                disabled={writing||!!retry||uniqueItems.has(row.id)} onChange={e=>setChecked(old=>{const n=new Set(old);if(e.target.checked)n.add(row.id);else n.delete(row.id);return n;})}/></td>
              <td>{row.name}{uniqueItems.has(row.id)&&<span className="ml-2 text-slate-500">已记录</span>}</td>
              <td>{row.day}</td><td>{formatMoney(row.price,currency)}</td><td>{row.quantity}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <button onClick={()=>{void commit();}} disabled={writing||(!retry&&!choices.some(row=>checked.has(row.id)))}
          className="rounded-lg bg-sky-400 px-3 py-2 text-xs font-semibold text-slate-950 disabled:opacity-50">
          {writing?"正在写入…":retry?"重试写入 Steam 记录":"仅导入勾选的 Steam 买入记录"}
        </button>
      </div>}
        </div>
      </div>
    </details>
  </section>;
}
