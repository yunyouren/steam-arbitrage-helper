import React, { useRef, useState } from "react";
import type { CurrencyCode, LedgerItem } from "../types";
import { normalizeLedger } from "../utils/ledger";
import { formatMoney } from "../utils/steamFee";
import { ledgerBackups, readLedgerBackup, isTauriRuntime } from "../utils/tauriBridge";

export function BackupSettings({ items, currency, onChange }: {
  items: LedgerItem[];
  currency: CurrencyCode;
  onChange: (update: (items: LedgerItem[]) => LedgerItem[], restoring?: boolean) => Promise<boolean>;
}) {
  const [notice, setNotice] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<LedgerItem[] | null>(null);
  const [restoreError, setRestoreError] = useState("");
  const [pending, setPending] = useState<"restore" | null>(null);
  const writing = useRef(false);
  const [archives,setArchives]=useState<string[]>([]);
  const importVersion = useRef(0);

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
    setIncoming(null);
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
    reader.onerror = () => {
      if (version === importVersion.current) setNotice("无法读取备份文件");
    };
    reader.readAsText(file);
  };

  async function previewBackup(name:string){
    if(!name||writing.current)return;
    const version=++importVersion.current;
    setIncoming(null);
    try{
      const rows=normalizeLedger(await readLedgerBackup(name),currency).filter(i=>i.currency===currency);
      if(version!==importVersion.current||writing.current)return;
      if(!rows.length)throw new Error("此备份没有当前币种的记录");
      setIncoming(rows);
      setRestoreError("");
      setNotice(null);
    }catch(e){if(version===importVersion.current)setNotice(String(e));}
  }

  const confirmRestore = async () => {
    if (!incoming || writing.current) return;
    ++importVersion.current;
    writing.current = true;
    setPending("restore");
    setRestoreError("");
    setNotice(null);
    try {
      if (!await onChange(() => incoming,true)) {
        setRestoreError("台账未替换，预览已保留。请排除保存错误后重试。");
        return;
      }
      setIncoming(null);
      setNotice("已导入台账");
    } finally {
      writing.current = false;
      setPending(null);
    }
  };

  return <section className="space-y-4">
      <h3 className="font-semibold">{currency} 台账 · {items.length} 条记录</h3>
      <div className="flex flex-wrap gap-3">
        <button disabled={!!pending} className="rounded-md bg-sky-400 px-3 py-2 font-medium text-slate-950" onClick={handleExportJson}>备份台账 (.json)</button>
        <label className="cursor-pointer rounded-md bg-slate-800 px-3 py-2 hover:bg-slate-700">导入备份 (.json)
          <input type="file" disabled={!!pending} accept=".json" onChange={handleImportJson} className="sr-only"/>
        </label>
      </div>
      {notice && <p className="text-sm text-sky-300" role="status">{notice}</p>}
      {isTauriRuntime() && <details className="text-sm text-slate-300" onToggle={e=>{
        if(e.currentTarget.open)void ledgerBackups().then(setArchives).catch(err=>setNotice(String(err)));
      }}>
        <summary className="cursor-pointer text-sky-300">自动备份与恢复</summary>
        <p className="my-2 text-xs">保留近 30 天每日备份及期间最近 30 次台账变更前的记录。选择后先预览，确认后只替换当前币种。</p>
        <select className="rounded bg-slate-900 p-2" aria-label="选择台账备份" disabled={!!pending} value="" onChange={e=>void previewBackup(e.target.value)}>
          <option value="">{archives.length?"选择备份时间":"暂无备份"}</option>
          {archives.map(name=><option key={name} value={name}>{name.includes("-daily")?name.slice(0,10)+" · 每日备份":new Date(Number(name.slice(16,29))).toLocaleString("zh-CN")+" · 修改前"}</option>)}
        </select>
      </details>}
      {incoming && <div className="p-3 bg-amber-950 rounded-lg text-sm">
        <div className="mb-2 max-h-36 overflow-auto">{incoming.map(i=><div key={i.id}>{i.name || i.market_hash_name} ×{i.quantity} · {formatMoney(i.buy_price,currency)} · {i.status==="sold"?"已售":"未售"}</div>)}</div>
        将替换当前 {currency} 台账的全部记录，共导入 {incoming.length} 条。旧记录按当前币种和 10% 费率读取。
        <button className="ml-3 underline" disabled={!!pending} onClick={confirmRestore}>
          {pending === "restore" ? "正在替换…" : "确认替换"}
        </button>
        <button className="ml-3" disabled={!!pending} onClick={() => { ++importVersion.current; setIncoming(null); }}>取消</button>
        {restoreError && <p role="alert" className="mt-2 text-rose-300">{restoreError}</p>}
      </div>}
  </section>;
}
