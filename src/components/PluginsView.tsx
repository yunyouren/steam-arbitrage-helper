import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Globe,
  Play,
  Puzzle,
  RefreshCw,
  Sparkles,
  Zap,
} from "lucide-react";
import { ExtensionInstallPanel } from "./ExtensionInstallPanel";
import { extensionRecordLabel } from "../utils/extensionInstall";
import { ExtensionPackage, SteamEnvironmentInfo, SteamExtensionInfo } from "../types";
import {
  generateBuiltinExtension,
  getSteamEnvironment,
  launchSteamCefDebug,
  openFolder,
  openInSteam,
  scanSteamExtensions,
  openExtensionDestination,
  publishSteamStoreList,
  setSteamCefPort,
  prepareExtension,
} from "../utils/tauriBridge";

interface Props {
  targetDiscount: number;
}

const RECOMMENDED_EXTENSIONS = [
  {
    name: "SteamDB",
    tag: "史低/在线人数",
    desc: "在 Steam 商店页直接显示历史最低价、在线人数峰值与跨区价格参考。",
    storeUrl:
      "https://chromewebstore.google.com/detail/steamdb/kdbmhfkmnlmbkgbabkdealhhbfhlmmon",
  },
  {
    name: "Augmented Steam",
    tag: "商店增强",
    desc: "比价、史低、愿望单高亮、市场快捷入口，Steam 玩家装机必备。",
    storeUrl:
      "https://chromewebstore.google.com/detail/augmented-steam/dnhpnfgdlenaccegplpojghhmaamnnfp",
  },
  {
    name: "CSFloat Market Checker",
    tag: "CS2 磨损/模板",
    desc: "在 Steam 市场直接查看 CS2 饰品精确磨损值、模板编号与贴纸信息。",
    storeUrl:
      "https://chromewebstore.google.com/detail/csfloat-market-checker/jjicbefpemnphinccgikpdaagjebbnhg",
  },
  {
    name: "Steam Inventory Helper (SIH)",
    tag: "批量上架/估价",
    desc: "库存快速估价、一键按市场底价批量上架出售，大幅提升挂刀效率。",
    storeUrl:
      "https://chromewebstore.google.com/detail/steam-inventory-helper/cmeakgjggjdlcpncigglobpjbkabhmjl",
  },
  {
    name: "Tampermonkey (油猴)",
    tag: "万能脚本引擎",
    desc: "装完油猴后，即可在 Steam 内置浏览器运行任意 Greasy Fork 挂刀与比价脚本。",
    storeUrl:
      "https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo",
  },
  {
    name: "SteamPY / PY查价助手",
    tag: "CDKey / 代购比价",
    desc: "在 Steam 商店与愿望单直接查看 SteamPY 平台 CDKey 与代购价格，买游戏前顺手比价。",
    storeUrl: "https://chromewebstore.google.com/search/steampy",
  },
  {
    name: "PopUp 翻译",
    tag: "划词弹窗翻译",
    desc: "在 Steam 商店、英文评测与海外饰品站划词即弹出翻译气泡，轻量不挡视线。",
    storeUrl: "https://chromewebstore.google.com/search/popup%20translate",
  },
  {
    name: "CS2 Trader (开源)",
    tag: "开源库存/防骗",
    desc: "完全开源的 Steam 库存与报价增强，显示磨损、模板、冷却倒计时与骗子标记。",
    storeUrl: "https://chromewebstore.google.com/detail/cs2-trader-steam-trading/kaibcgikagnkfgjnibflebpldakfhfih",
  },
  {
    name: "BetterFloat (开源)",
    tag: "海外市场比价",
    desc: "逛 Skinport / CSFloat 时内联叠加 BUFF 参考价与贴纸溢价比例，开源安全。",
    storeUrl: "https://chromewebstore.google.com/detail/betterfloat/bphfhlfhnohppnleaehnlfigkkccpglk",
  },
  {
    name: "uBlock Origin Lite",
    tag: "MV3 广告拦截",
    desc: "轻量 Manifest V3 广告拦截，屏蔽第三方比价站弹窗与钓鱼广告，保护账号安全。",
    storeUrl: "https://chromewebstore.google.com/detail/ublock-origin-lite/ddkjiahejlhfcafbddmgiahcphecmpfh",
  },
];

const QUICK_LINKS = [
  { label: "chrome://extensions/", url: "chrome://extensions/" },
  { label: "Chrome 应用商店", url: "https://chromewebstore.google.com/" },
  { label: "Steam 社区市场", url: "https://steamcommunity.com/market/" },
  { label: "SteamPY", url: "https://steampy.com/" },
  { label: "SteamDB", url: "https://steamdb.info/" },
  { label: "CSQAQ 行情", url: "https://csqaq.com/" },
];

export const PluginsView: React.FC<Props> = ({ targetDiscount }) => {
  const [env, setEnv] = useState<SteamEnvironmentInfo | null>(null);
  const [extensions, setExtensions] = useState<SteamExtensionInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Quick URL opener inside Steam Chromium
  const [customUrl, setCustomUrl] = useState("");

  // Batch checkbox selection for recommended extensions
  const [selectedExts, setSelectedExts] = useState<string[]>([]);
  const [batchOpening, setBatchOpening] = useState(false);
  const [listUrl,setListUrl] = useState("");
  const [cefPortDraft,setCefPortDraft] = useState<string|null>(null);
  const [savingPort,setSavingPort] = useState(false);

  // Built-in MV3 extension
  const [builtinRatio, setBuiltinRatio] = useState((targetDiscount * 100).toFixed(0));
  const [candidate,setCandidate] = useState<ExtensionPackage|null>(null);
  const [installerTab,setInstallerTab] = useState<"local"|"store">("store");

  const refreshAll = async (propagate=false) => {
    setLoading(true);
    try {
      const [envInfo, extList] = await Promise.all([
        getSteamEnvironment(),
        scanSteamExtensions(),
      ]);
      setEnv(envInfo);
      setExtensions(extList);
    } catch (e) {
      setMsg(String(e));
      if(propagate)throw e;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshAll();
  }, []);

  const handleOpenInSteam = async (url: string, label: string) => {
    const targetUrl = url.trim();
    if (!targetUrl) return;
    try {
      const mode = await openInSteam(targetUrl);
      if (mode === "cdp_direct") {
        setMsg(`已在 Steam 内置 Chromium 浏览器中直接打开「${label}」！`);
      } else if (mode === "steam_store_fallback") {
        await navigator.clipboard?.writeText(targetUrl).catch(() => {});
        setMsg(
          `当前 Steam 直达模式未连接，已复制「${label}」链接。请先点击上方「重启 Steam 开启直达模式」，之后即可一键直接弹出窗口。`
        );
      } else {
        setMsg(`已调用 Steam 客户端打开「${label}」`);
      }
    } catch (e) {
      setMsg(String(e));
    }
  };

  const handleLaunchCefDebug = async () => {
    setRestarting(true);
    setMsg("正在检查本机端口，端口可用时才会重启 Steam…");
    try {
      const resultMsg = await launchSteamCefDebug();
      setMsg(resultMsg);
    } catch (e) {
      setMsg(String(e));
    } finally {
      await refreshAll();
      setRestarting(false);
    }
  };

  const portInput=cefPortDraft ?? String(env?.cdp_preferred_port ?? "");
  async function savePortPreference(raw:string){
    if(savingPort||restarting)return;
    const value=raw.trim();
    const port=value ? Number(value) : null;
    if(value && (!/^\d{4,5}$/.test(value) || port===null || port<1024 || port>65535 || port===18762)){
      setMsg("请输入 1024–65535 之间的整数；18762 保留给插件清单。留空为自动。");return;
    }
    setSavingPort(true);
    try{
      await setSteamCefPort(port);
      setCefPortDraft(port===null?"":String(port));
      await refreshAll(true);
      setMsg(port===null?"已恢复自动端口：先试 8080，被占用或保留时用 18080。没有重启 Steam。":
        "已保存自定义端口 "+port+"。如果尚未连接，请点「检查并开启直达模式」让 Steam 使用它。没有重启 Steam。");
    }catch(e){setMsg(String(e));}
    finally{setSavingPort(false)}
  }

  async function copyText(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMsg("已复制" + label + "。请粘贴到 Steam 独立浏览器的地址栏。");
    } catch {
      setMsg("无法自动复制，可手动复制：" + value);
    }
  }

  const handleOpenInstallPage = async (url:string,label:string) => {
    setMsg(null);
    try {
      await openExtensionDestination(url);
      setMsg("已在 Steam 中打开「"+label+"」，尚未安装。");
    } catch(e) {setMsg(String(e));}
  };

  const handleGenerateBuiltin = async () => {
    try {
      const value=Number(builtinRatio);
      const ratio=Math.min(99,Math.max(50,Number.isFinite(value)&&builtinRatio.trim()?value:targetDiscount*100))/100;
      const dir=await generateBuiltinExtension(ratio);
      setCandidate(await prepareExtension(dir));setInstallerTab("local");
      setMsg("内置扩展已准备。请在本地安装卡片核对权限并加载。");
      requestAnimationFrame(()=>document.getElementById("steam-installer")?.scrollIntoView({block:"start"}));
    } catch(e) {setMsg(String(e));}
  };

  const toggleExtSelect = (name: string) => {
    setSelectedExts((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  };

  const selectedPages = () => RECOMMENDED_EXTENSIONS.filter(e=>selectedExts.includes(e.name));

  async function publishList(targets: typeof RECOMMENDED_EXTENSIONS){
    const address=await publishSteamStoreList(targets.map(e=>({name:e.name,url:e.storeUrl})));
    setListUrl(address);
    try {
      await navigator.clipboard.writeText(address);
      return "已更新清单并复制地址。第一次请粘贴到 Steam 独立浏览器并收藏；以后刷新清单即可。";
    } catch {
      return "已更新清单。请复制下方地址到 Steam 独立浏览器，或刷新已有书签页。";
    }
  }

  async function updateStoreList(targets: typeof RECOMMENDED_EXTENSIONS) {
    if (!targets.length || batchOpening) return;
    setBatchOpening(true);
    try {setMsg(await publishList(targets));}catch(e){setMsg(String(e));}
    finally{setBatchOpening(false);}
  }

  async function sendStorePages(targets: typeof RECOMMENDED_EXTENSIONS) {
    if (!targets.length || batchOpening) return;
    setBatchOpening(true);
    const failed: typeof RECOMMENDED_EXTENSIONS = [];
    try {
      if(!env?.cdp_available){
        setMsg("直达不可用，没有打开 Edge。"+await publishList(targets));return;
      }
      setMsg("正在核对 Steam 中新开的商店页…");
      for (const ext of targets) {
        try { await openExtensionDestination(ext.storeUrl); }
        catch { failed.push(ext); }
      }
      const status="Steam 确认打开 "+(targets.length-failed.length)+" / "+targets.length+" 个商店页，尚未安装。";
      if(!failed.length){setMsg(status);return;}
      try{setMsg(status+" 未确认打开："+failed.map(e=>e.name).join("、")+"。"+await publishList(failed));}
      catch(e){setMsg(status+" 无法生成备用清单："+String(e));}
    }catch(e){setMsg(String(e));}finally{setBatchOpening(false);}
  }

  const isReady = Boolean(env?.cdp_available);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Puzzle className="w-5 h-5 text-sky-400" />
            Steam 客户端扩展安装
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            优先在 Steam 内置浏览器手动安装，无需连接直达模式。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => { void refreshAll(); }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            刷新
          </button>
        </div>
      </div>

      <section aria-labelledby="steam-extensions-launcher" className="space-y-3 rounded-xl border border-sky-700/50 bg-sky-950/35 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="steam-extensions-launcher" className="font-semibold text-slate-100">Steam 扩展页直达</h3>
            <p className="mt-1 text-xs text-slate-300">{isReady ? "已连接 127.0.0.1:"+(env?.cdp_port ?? 8080) : "当前未连接 Steam 内置浏览器。也可使用下面的手动教程。"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button disabled={!isReady||savingPort||restarting} onClick={()=>{void handleOpenInstallPage("chrome://extensions/","扩展管理");}} className="inline-flex items-center gap-2 rounded-lg bg-sky-400 px-3 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-45">
              <ExternalLink className="h-4 w-4"/>打开 Steam 扩展页
            </button>
            {!isReady&&<button disabled={restarting||savingPort||loading} onClick={handleLaunchCefDebug} className="rounded-lg bg-slate-800 px-3 py-2 text-xs disabled:opacity-45">{restarting?"正在连接 Steam…":"检查并开启直达模式"}</button>}
          </div>
        </div>
        <details className="text-xs text-slate-300">
          <summary className="cursor-pointer">直达端口：{env?.cdp_preferred_port ? "自定义 "+env.cdp_preferred_port : "自动（8080 / 18080）"}</summary>
          <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={e=>{e.preventDefault();void savePortPreference(portInput);}}>
            <label htmlFor="steam-cef-port">自定义端口</label>
            <input id="steam-cef-port" value={portInput} inputMode="numeric" maxLength={5} disabled={savingPort||restarting} placeholder="留空为自动" onChange={e=>setCefPortDraft(e.target.value)} className="w-32 rounded border border-slate-600 bg-slate-950 px-2 py-1.5 text-slate-100"/>
            <button disabled={savingPort||restarting} className="rounded bg-slate-800 px-3 py-1.5 disabled:opacity-50">保存端口</button>
            <button type="button" disabled={savingPort||restarting} onClick={()=>{void savePortPreference("");}} className="rounded border border-slate-700 px-3 py-1.5 disabled:opacity-50">恢复自动</button>
          </form>
          <p className="mt-2 text-slate-400">仅本机 127.0.0.1；端口 1024–65535，18762 留给插件清单。保存不重启 Steam；自定义时只尝试你选的端口。</p>
        </details>
        {!isReady&&env?.cdp_issue&&<p className="text-xs text-amber-200">{env.cdp_issue}</p>}
      </section>

      <section aria-labelledby="steam-install-guide" className="space-y-4 rounded-xl border border-sky-800/60 bg-slate-900/95 p-5">
        <div>
          <p className="text-xs font-semibold text-sky-300">推荐方式 · 不用重启 Steam</p>
          <h3 id="steam-install-guide" className="mt-1 text-lg font-semibold text-slate-100">Steam 扩展安装教程</h3>
        </div>
        <ol className="grid gap-3 text-sm text-slate-300 lg:grid-cols-3">
          <li className="rounded-lg border border-slate-800 bg-slate-950/45 p-3">
            <strong className="text-slate-100">1. 打开 Steam 独立浏览器</strong>
            <p className="mt-1">在 Steam 客户端的商店里，用鼠标中键点任意游戏封面。Steam 主窗口没有标签栏，先等单独的浏览器窗口弹出来。</p>
          </li>
          <li className="rounded-lg border border-slate-800 bg-slate-950/45 p-3">
            <strong className="text-slate-100">2. 进入扩展程序页</strong>
            <p className="mt-1">在新窗口顶部点<strong>「＋」→「扩展程序」</strong>（已收藏时可见）。没有书签，就在新窗口地址栏粘贴 <code className="text-sky-200">chrome://extensions/</code>。</p>
          </li>
          <li className="rounded-lg border border-slate-800 bg-slate-950/45 p-3">
            <strong className="text-slate-100">3. 从商店安装并查看状态</strong>
            <p className="mt-1">点左侧「Chrome 应用商店」，搜索扩展、核对发布者和权限，点「添加至 Chrome」。回「我的扩展程序」确认开关已启用。商店安装不用开开发者模式。</p>
          </li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <button onClick={()=>{ void handleOpenInSteam("steam://store/","Steam 商店"); }} className="rounded-md bg-sky-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-300">打开 Steam 商店</button>
          <button onClick={()=>{ void copyText("chrome://extensions/","扩展页地址"); }} className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 px-3 py-2 text-xs hover:border-sky-500"><Copy className="h-3.5 w-3.5"/>复制扩展页地址</button>
        </div>
        <p className="text-xs text-slate-400">这两个按钮不会替你安装扩展。装好后只要保持启用，通常不用每次打开扩展页。</p>
      </section>

      {msg && (
        <div role="status" className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/20 rounded-lg px-4 py-2.5 leading-relaxed">
          {msg}
        </div>
      )}

      <section id="steam-installer" aria-label="扩展安装来源" className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <button aria-pressed={installerTab==="local"} className="rounded-md border border-slate-700 px-4 py-2 text-sm aria-pressed:border-sky-400 aria-pressed:bg-sky-950" onClick={()=>setInstallerTab("local")}>准备本地扩展（可选）</button>
          <button aria-pressed={installerTab==="store"} className="rounded-md border border-slate-700 px-4 py-2 text-sm aria-pressed:border-sky-400 aria-pressed:bg-sky-950" onClick={()=>setInstallerTab("store")}>从商店选</button>
        </div>
        <div hidden={installerTab!=="local"}>
          <p className="mb-3 rounded-lg border border-amber-800/50 p-3 text-xs text-amber-200">本地安装取决于 Steam 版本。若「加载已解压」只允许选文件而不能选目录，不要改选 manifest.json；请改用上面的商店安装教程。</p>
          <ExtensionInstallPanel connected={isReady} issue={env?.cdp_issue} extensions={extensions} refresh={()=>refreshAll(true)} candidate={candidate} adopt={setCandidate}/>
        </div>
      </section>
      {/* Recommended Chrome Extensions with Batch Checkboxes */}
      <div hidden={installerTab!=="store"} className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              在 Steam 中打开商店页
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              启用直达后可在 Steam 内批量开页。没连接时用本机清单，不会转到 Edge。已勾选 <b className="text-sky-300">{selectedExts.length}</b> / {RECOMMENDED_EXTENSIONS.length} 个
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() =>
                setSelectedExts([
                  "SteamDB",
                  "Augmented Steam",
                  "CS2 Trader (开源)",
                  "SteamPY / PY查价助手",
                  "PopUp 翻译",
                ])
              }
              className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              挂刀精选
            </button>
            <button
              onClick={() => setSelectedExts(RECOMMENDED_EXTENSIONS.map((e) => e.name))}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              全选
            </button>
            <button
              onClick={() => setSelectedExts([])}
              className="text-xs px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              清空
            </button>
            <button
              onClick={() => { void sendStorePages(selectedPages()); }}
              disabled={batchOpening || selectedExts.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer shadow-sm shadow-sky-500/20"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              {batchOpening
                ? "正在批量打开..."
                : `在 Steam 打开所选 (${selectedExts.length})`}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button disabled={batchOpening||!selectedExts.length} onClick={()=>{void updateStoreList(selectedPages());}} className="rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-100 disabled:opacity-40">更新 Steam 插件清单</button>
        </div>
        {listUrl&&<div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-800 bg-sky-950/60 p-3 text-xs">
          <label htmlFor="steam-list-url" className="text-slate-200">Steam 插件清单地址</label>
          <input id="steam-list-url" readOnly value={listUrl} onFocus={e=>e.target.select()} className="min-w-56 flex-1 rounded bg-slate-950 p-2"/>
          <button className="rounded bg-slate-800 px-3 py-2" onClick={()=>{void copyText(listUrl,"Steam 插件清单地址");}}>复制清单地址</button>
          <p className="basis-full text-slate-400">保持挂刀助手运行。在 Steam 独立浏览器里收藏此页，以后更新清单后刷新即可。</p>
        </div>}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {RECOMMENDED_EXTENSIONS.map((ext) => {
            const checked = selectedExts.includes(ext.name);
            return (
              <div
                key={ext.name}
                onClick={() => toggleExtSelect(ext.name)}
                className={`border rounded-xl p-3.5 flex flex-col justify-between gap-3 transition cursor-pointer select-none ${
                  checked
                    ? "bg-sky-500/10 border-sky-500/50"
                    : "bg-slate-950/70 border-slate-800 hover:border-slate-700"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <label
                      className="flex items-center gap-2 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleExtSelect(ext.name)}
                        className="w-4 h-4 rounded accent-sky-500 cursor-pointer"
                      />
                      <span className="font-semibold text-sm text-slate-100">{ext.name}</span>
                    </label>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 shrink-0">
                      {ext.tag}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{ext.desc}</p>
                  <p className="mt-1 text-[11px] text-slate-500">{ext.storeUrl.includes("/search/") ? "链接打开商店搜索结果" : "链接打开商店详情页"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button disabled={batchOpening} onClick={(e) => {e.stopPropagation(); void sendStorePages([ext]);}}
                    className="flex-1 rounded-lg bg-sky-500/15 px-2 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25 disabled:opacity-40">
                    {isReady ? "在 Steam 打开" : "生成 Steam 清单"}
                  </button>
                  <button
                  onClick={(e) => {
                    e.stopPropagation();
                    void copyText(ext.storeUrl,"「"+ext.name+"」商店链接");
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 px-2 py-1.5 text-slate-200 text-xs font-medium hover:bg-slate-700"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  复制商店链接
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Built-in MV3 Arbitrage Extension (collapsible) */}
      <details className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <summary className="cursor-pointer text-sm text-sky-300 font-medium flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 inline" />
          高级：自研内置轻量挂刀扩展（Manifest V3, &lt;10KB）
        </summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <p className="text-xs text-slate-400 max-w-2xl">
            加载进 Steam 后，逛 Steam 社区市场商品页自动悬浮展示精确阶梯扣税实得价、买卖价差与建议最高买入价。是否能加载及重启后是否保留，以 Steam 实测为准。
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-slate-400">目标折扣(%)</label>
            <input
              type="number"
              value={builtinRatio}
              onChange={(e) => setBuiltinRatio(e.target.value)}
              className="w-16 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-sm font-mono text-slate-100"
            />
            <button
              onClick={handleGenerateBuiltin}
              className="px-3 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              准备内置扩展
            </button>
          </div>
        </div>
      </details>

      {/* Installed Extensions List */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">
            Steam 扩展配置与缓存（{extensions.length}）
          </h3>
          <button
            onClick={() => { void refreshAll(); }}
            className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            装完后点此刷新列表
          </button>
        </div>
        {extensions.length === 0 ? (
          <div className="text-xs text-slate-400 bg-slate-950/60 border border-dashed border-slate-800 rounded-lg p-5 text-center">
            未读到可用的 Steam 扩展配置或缓存。是否加载成功，以 Steam 扩展页和实际页面为准。
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {extensions.map((ext) => (
              <div key={ext.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 ${
                        ext.registered && ext.enabled === true ? "text-emerald-400" : "text-slate-500"
                      }`}
                    />
                    <span className="font-semibold text-sm text-slate-100">{ext.name}</span>
                    <span className="text-xs font-mono text-slate-400">v{ext.version}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {extensionRecordLabel(ext)}
                    </span>
                  </div>
                  {ext.description && (
                    <div className="text-xs text-slate-400 mt-1 truncate">{ext.description}</div>
                  )}
                </div>
                <button
                  onClick={() => openFolder(ext.path)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  定位目录
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <details className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <summary className="cursor-pointer text-sm text-slate-300">高级：Steam 直达与端口诊断（可选）</summary>
        <div className="space-y-2 pt-2">
      {/* Live Connection Status Banner */}
      <div
        className={`rounded-xl border px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
          isReady
            ? "bg-emerald-500/10 border-emerald-500/30"
            : "bg-amber-500/10 border-amber-500/30"
        }`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              isReady ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-amber-400"
            }`}
          />
          <div>
            <div className="text-sm font-semibold text-slate-100 flex items-center gap-2 flex-wrap">
              {isReady
                ? `Steam 内置浏览器直达已就绪 · ${env?.cdp_port ?? 8080}（当前在线 ${env?.cdp_target_count ?? 0} 个页面）`
                : "Steam 内置浏览器直达未连接"}
              <span className="text-xs font-normal px-2 py-0.5 rounded bg-slate-950/60 text-slate-300">
                扫描到的扩展条目：{extensions.length} 个
              </span>
            </div>
            {env?.cdp_issue && !isReady && <p role="status" className="mt-1 text-xs text-amber-200">{env.cdp_issue}</p>}
            <p className="mt-1 text-xs text-slate-400">常规安装不需要直达。如果安装教程可用，无需启用此模式。</p>
            {env?.extensions_dir && (
              <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <button
                  onClick={() => openFolder(env.extensions_dir!)}
                  className="text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" /> 打开扩展缓存目录
                </button>
              </div>
            )}
          </div>
        </div>

        <button
          onClick={handleLaunchCefDebug}
          disabled={restarting||savingPort}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
            isReady
              ? "bg-slate-800 hover:bg-slate-700 text-slate-200"
              : "bg-emerald-500 hover:bg-emerald-400 text-slate-950"
          }`}
        >
          <Play className={`w-3.5 h-3.5 ${restarting ? "animate-pulse" : ""}`} />
          {restarting
            ? "正在检查或连接 Steam…"
            : isReady
            ? "重新连接 / 重启 Steam"
            : "检查并开启直达模式"}
        </button>
      </div>


        </div>
      </details>
      {/* Quick Steam Chromium Launcher */}
      <details className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-3">
        <summary className="cursor-pointer text-xs text-slate-400">高级：内置浏览器快捷链接</summary>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-400 flex items-center gap-1 mr-1">
            <Zap className="w-3.5 h-3.5 text-sky-400" />
            Steam 内置浏览器快捷直达：
          </span>
          {QUICK_LINKS.map((q) => (
            <button
              key={q.url}
              onClick={() => handleOpenInSteam(q.url, q.label)}
              className="text-xs px-2.5 py-1 rounded-md bg-slate-800 hover:bg-sky-500/20 hover:text-sky-300 border border-slate-700/80 text-slate-200 transition cursor-pointer"
            >
              {q.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Globe className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && customUrl.trim()) {
                  handleOpenInSteam(customUrl, customUrl);
                }
              }}
              placeholder="输入任意网址（如 chrome://... 或商店/扩展链接）直接在 Steam 内置 Chromium 打开"
              className="w-full bg-slate-950 border border-slate-800 focus:border-sky-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 outline-none"
            />
          </div>
          <button
            onClick={() => handleOpenInSteam(customUrl, customUrl)}
            disabled={!customUrl.trim()}
            className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-sky-500 hover:text-slate-950 disabled:opacity-40 text-xs font-medium text-slate-200 transition cursor-pointer shrink-0"
          >
            在 Steam 中打开
          </button>
        </div>
      </details>
    </div>
  );
};
