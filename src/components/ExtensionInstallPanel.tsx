import { useState } from "react";
import type { ExtensionPackage, SteamExtensionInfo } from "../types";
import { openExtensionDestination, openFolder, pickExtension, prepareExtension, prepareExtensionMarker } from "../utils/tauriBridge";
import { preparedRegistration } from "../utils/extensionInstall";

const page="chrome://extensions/";
const markerPage="https://store.steampowered.com/about/";
const action="rounded-md bg-slate-800 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-700 disabled:opacity-50";

export function ExtensionInstallPanel({connected, issue, extensions, refresh, candidate, adopt}:{
  connected:boolean; issue?:string|null; extensions:SteamExtensionInfo[];
  refresh:()=>Promise<void>;candidate:ExtensionPackage|null;adopt:(pack:ExtensionPackage|null)=>void;
}) {
  const [manualPath,setManualPath]=useState("");
  const [busy,setBusy]=useState(false);
  const [markerPath,setMarkerPath]=useState("");
  const [requestedPath,setRequestedPath]=useState("");
  const [markerSeen,setMarkerSeen]=useState(false);
  const [markerRestart,setMarkerRestart]=useState(false);
  const [note,setNote]=useState("");
  const [error,setError]=useState("");
  const isMarker=!!candidate&&candidate.path===markerPath;
  const registration=preparedRegistration(candidate?.path,extensions);
  const readyText=registration==="enabled"?"Steam 配置显示已启用；实际效果待验证":
    registration==="disabled"?"Steam 配置中已登记，但处于停用":
    registration==="registered"?"Steam 配置中已登记；启用状态未确认":
    requestedPath&&candidate?.path===requestedPath?"安装页已打开，等你在 Steam 中点击加载":"安装材料已准备，尚未确认安装";
  async function run(fn:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError("");setNote("");
    try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setBusy(false)}
  }
  const select=(folder:boolean)=>void run(async()=>{
    const path=await pickExtension(folder);
    if(path){setManualPath(path);adopt(null);adopt(await prepareExtension(path));}
  });

  return <section aria-label="从本地安装到 Steam" className="space-y-4 rounded-xl border border-sky-800/60 bg-slate-900 p-5">
    <div>
      <p className="text-xs font-semibold text-sky-300">安装到 Steam · 本地包</p>
      <h3 className="mt-1 text-lg font-semibold text-slate-100">从本地安装扩展</h3>
      <p className="mt-1 text-sm text-slate-400">先核对扩展和权限，再在 Steam 内置浏览器里确认。选包不会自动安装。</p>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className={action} disabled={busy} onClick={()=>select(false)}>选择 ZIP／CRX</button>
      <button className={action} disabled={busy} onClick={()=>select(true)}>选择扩展文件夹</button>
      <button className={action} disabled={busy} onClick={()=>void run(async()=>{
        const pack=await prepareExtensionMarker();setMarkerPath(pack.path);setMarkerSeen(false);setMarkerRestart(false);adopt(pack);
      })}>准备零后台的加载测试扩展</button>
    </div>
    <details className="text-xs text-slate-400">
      <summary className="cursor-pointer">手动填写路径</summary>
      <form className="mt-2 flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();void run(async()=>{adopt(null);adopt(await prepareExtension(manualPath));});}}>
        <input aria-label="扩展文件或目录完整路径" value={manualPath} onChange={e=>setManualPath(e.target.value)}
          className="min-w-52 flex-1 rounded bg-slate-950 px-2 py-2 text-slate-100" placeholder="本地文件或目录的完整路径"/>
        <button className={action} disabled={busy||!manualPath.trim()}>检查清单并准备</button>
      </form>
    </details>
    {candidate&&<div className="space-y-3 rounded-lg border border-slate-700 bg-slate-950/55 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong>{candidate.name}</strong>
        <span className="text-xs text-slate-400">v{candidate.version} · Manifest V{candidate.manifest_version}</span>
        {candidate.minimum_chrome_version&&<span className="text-xs text-slate-400">声明最低 Chromium {candidate.minimum_chrome_version}</span>}
      </div>
      {(candidate.crx_unverified||candidate.manifest_version===2)&&<p className="text-xs text-amber-200">
        {candidate.crx_unverified?"CRX 仅按本地包解开，未验证发布者签名。只继续安装信任的扩展。 ":""}
        {candidate.manifest_version===2?"此包为 MV2，当前 Steam 内置浏览器是否支持需实测。":""}
      </p>}
      <dl className="grid gap-2 text-xs sm:grid-cols-2">
        <div><dt className="text-slate-400">权限</dt><dd className="break-words">{candidate.permissions.join("、")||"未声明额外接口权限"}</dd></div>
        <div><dt className="text-slate-400">访问网站</dt><dd className="break-all">{candidate.sites.join("、")||"未声明网站范围"}</dd></div>
        {!!candidate.optional_permissions.length&&<div className="sm:col-span-2"><dt className="text-slate-400">可选权限</dt><dd className="break-all">{candidate.optional_permissions.join("、")}</dd></div>}
      </dl>
      <input aria-label="准备好的扩展目录" value={candidate.path} readOnly className="w-full rounded border border-slate-800 bg-slate-900 p-2 text-xs text-slate-300"/>
      <div className="flex flex-wrap gap-2">
        <button className={action} disabled={busy} onClick={()=>void run(async()=>{
          await navigator.clipboard.writeText(candidate.path);setNote("已复制扩展目录；尚未安装。");
        })}>复制目录</button>
        <button className={action} disabled={busy} onClick={()=>void run(async()=>{await openFolder(candidate.path);})}>定位目录</button>
        <button className={action} disabled={busy||!connected} onClick={()=>void run(async()=>{
          await openExtensionDestination(page);setRequestedPath(candidate.path);setNote("已在 Steam 打开扩展页，请手动确认加载。");
        })}>在 Steam 打开扩展页</button>
        <button className={action} disabled={busy} onClick={()=>void run(refresh)}>刷新 Steam 安装记录</button>
      </div>
      {!connected&&<p className="text-xs text-amber-200">{issue||"Steam 内置浏览器未连接，无法从助手打开扩展页。"} 如果 Steam 内确实提供可输入地址的浏览器，可在里面手动尝试 chrome://extensions/；请勿误装到 Edge 或 Chrome。</p>}
      <p className="text-xs text-slate-300">在 Steam 的扩展页打开「开发者模式 → 加载已解压的扩展程序」，选上面的目录。仅复制路径、打开网页或发现缓存都不代表安装完成。</p>
      <p role="status" className="text-sm font-semibold text-sky-200">{readyText}</p>
      {isMarker&&<div className="space-y-2 border-t border-slate-800 pt-3 text-xs text-slate-300">
        <p>验证用扩展只在 Steam 商店介绍页显示蓝色「Steam 扩展加载测试 · 已运行」标记，不读取账号数据。必须是在 Steam 客户端里看到。</p>
        <button className={action} disabled={busy||!connected} onClick={()=>void run(async()=>{
          await openExtensionDestination(markerPage);setNote("已打开验证页，在 Steam 内查看右下角标记。");
        })}>在 Steam 打开验证页</button>
        <p>直达不可用时，可在 Steam 内置浏览器里手动尝试打开 <code>{markerPage}</code>。</p>
        <label className="block"><input type="checkbox" checked={markerSeen} onChange={e=>{setMarkerSeen(e.target.checked);if(!e.target.checked)setMarkerRestart(false)}}/> 我在 Steam 内看到了标记</label>
        <label className="block"><input type="checkbox" disabled={!markerSeen} checked={markerRestart} onChange={e=>setMarkerRestart(e.target.checked)}/> 正常重启 Steam 后，标记仍然出现</label>
        {markerSeen&&<p role="status">{markerRestart?"你已核对：测试扩展在 Steam 内运行，且重启后仍生效。":"你已核对：测试扩展在 Steam 内运行，重启后的表现还没验证。"}</p>}
        <p className="text-slate-500">测试完成后可在 Steam 扩展页移除测试扩展。两项考察由你确认，不会自动勾选。</p>
      </div>}
    </div>}
    {error&&<p role="alert" className="text-xs text-rose-300">{error}</p>}
    {note&&<p role="status" className="text-xs text-sky-200">{note}</p>}
  </section>;
}
