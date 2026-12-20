import { ExternalLink, Settings, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { csqaqLinks, csqaqSetToken, isTauriRuntime, openCsqaqPage, type CsqaqCredentialStatus } from "../utils/tauriBridge";
import { type Locale, useI18n } from "../i18n";
import type { CurrencyCode } from "../types";

const pages = ["通用", "行情来源", "监控与通知", "数据备份"] as const;
export type SettingsPage = typeof pages[number];

interface Props {
  page: SettingsPage;
  setPage: (page: SettingsPage) => void;
  currency: CurrencyCode;
  target: number;
  onTarget: (value: number) => void;
  onCurrencyChange: (currency: CurrencyCode) => void;
  steam: ReactNode;
  checking: boolean;
  intervalPicker: ReactNode;
  notifications: ReactNode;
  backups: ReactNode;
  writing: boolean;
  credential: CsqaqCredentialStatus | null;
  onChange: (value: CsqaqCredentialStatus) => void;
  busy: boolean;
  close: () => void;
}

export function SettingsDialog({ page, setPage, currency, target, onTarget, onCurrencyChange, notifications,
  steam, checking, intervalPicker, backups, writing, credential, onChange, busy, close }: Props) {
  const { locale, setLocale } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [discount, setDiscount] = useState(String(Number((target * 10).toFixed(2))));
  const [remember, setRemember] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const enabled = credential?.enabled;
  const canRemember = !!credential?.can_remember;
  const locked = !credential || busy || checking || saving;
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
    if (page === "行情来源") input.current?.focus({preventScroll:true});
  }, [page]);
  useEffect(() => {
    setRemember(canRemember && (!enabled || !!credential?.remembered));
  }, [credential]);

  function dismiss() {
    if (saving) return;
    dialog.current?.close();
    close();
  }

  async function save(clear = false) {
    if (locked) return;
    const token = clear ? null : input.current?.value.trim() ?? "";
    setMessage("");
    setError("");
    if (token === "") {
      setError("请输入 CSQAQ API 令牌");
      input.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await csqaqSetToken(token, canRemember && remember);
      if (input.current) input.current.value = "";
      onChange(result);
      setMessage(result.enabled ? "令牌已更新，刷新报价时会验证权限。" : "已清除令牌。");
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  function link(page: keyof typeof csqaqLinks, label: string) {
    return <a href={csqaqLinks[page]} target="_blank" rel="noopener noreferrer"
      className="inline-flex items-center gap-1 text-sky-300 hover:underline" onClick={event => {
        if (!isTauriRuntime()) return;
        event.preventDefault();
        setError("");
        void openCsqaqPage(page).catch(err => setError(String(err)));
      }}>{label}<ExternalLink size={13} aria-hidden="true"/></a>;
  }

  return <dialog ref={dialog} aria-labelledby="settings-title"
    className="m-auto w-[min(530px,92vw)] max-h-[90vh] overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 text-sm text-slate-100 shadow-2xl backdrop:bg-slate-950/75"
    onCancel={e => { e.preventDefault(); dismiss(); }}
    onClick={e => { if (e.target === e.currentTarget) dismiss(); }}>
    <div>
      <header className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <h2 id="settings-title" className="flex items-center gap-2 text-base font-semibold">
          <Settings size={17} className="text-sky-400" aria-hidden="true"/>设置
        </h2>
        <button aria-label="关闭设置" title="关闭设置" disabled={saving} onClick={dismiss}
          className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"><X size={17}/></button>
      </header>
      <nav aria-label="设置分类" className="flex flex-wrap gap-x-4 border-b border-slate-800 px-5 text-sm">
        {pages.map(name => <button key={name} type="button" disabled={saving} aria-pressed={name === page}
          className="border-b-2 border-transparent px-1 py-3 text-slate-400 hover:text-white aria-pressed:border-sky-400 aria-pressed:text-sky-300"
          onClick={() => setPage(name)}>{name}</button>)}
      </nav>
      {page === "行情来源" ? <form className="space-y-3.5 px-5 py-4" onSubmit={e => { e.preventDefault(); void save(); }}>
        <fieldset disabled={saving} className="min-w-0">{steam}</fieldset>
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-semibold">CSQAQ 只读报价</h3>
          <span className={enabled ? "text-xs text-sky-300" : "text-xs text-slate-400"}>
            {!credential ? "读取中…" : credential.storage_error ? "读取失败" : !enabled ? "未配置"
              : credential.remembered ? "已记住令牌" : "仅本次启用"}
          </span>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="text-slate-300" htmlFor="csqaq-token">API 令牌</label>
            {link("site", "获取令牌 / 绑定 IP")}
          </div>
          <input ref={input} id="csqaq-token" type="password" autoComplete="off" spellCheck={false}
            disabled={saving} aria-label="CSQAQ API 令牌" aria-describedby="csqaq-help"
            placeholder={enabled ? "填写新令牌以替换当前令牌" : "粘贴 CSQAQ API 令牌"}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm placeholder:text-slate-500"/>
          <label className="inline-flex items-center gap-2 text-xs text-slate-300">
            <input type="checkbox" checked={canRemember && remember} disabled={!canRemember || saving}
              onChange={e => setRemember(e.target.checked)}/>在此电脑记住令牌
          </label>
        </div>
        <p id="csqaq-help" className="text-xs leading-5 text-slate-400">
          登录 CSQAQ 后，点击头像查看 ApiToken，并将本机公网 IP 加入白名单。 {link("guide", "接入指南")}
        </p>
        {(error || credential?.storage_error) ? <p role="alert" className="break-words text-xs text-amber-300">{error || credential?.storage_error}</p>
          : (message || busy) && <p role="status" className="text-xs text-sky-200">{message || "报价刷新中，请稍后保存。"}</p>}
        <div className="flex items-center justify-end gap-3 border-t border-slate-800 pt-4">
          {(enabled || credential?.storage_error) && <button type="button" disabled={locked} onClick={() => void save(true)}
            className="mr-auto text-xs text-rose-300 hover:underline disabled:opacity-50">清除令牌</button>}
          <button type="button" disabled={saving} onClick={dismiss} className="rounded-md bg-slate-800 px-4 py-2 hover:bg-slate-700">关闭</button>
          <button disabled={locked} className="rounded-md bg-sky-400 px-4 py-2 font-semibold text-slate-950 hover:bg-sky-300 disabled:opacity-50">
            {saving ? "保存中…" : enabled ? "更新令牌" : "保存并启用"}
          </button>
        </div>
      </form> : <div className="space-y-5 p-5">
        {page === "通用" ? <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <span className="text-sm text-slate-300">界面语言</span>
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
              {(
                [
                  { code: "zh-CN", label: "简体中文" },
                  { code: "zh-TW", label: "繁體中文" },
                  { code: "en", label: "English" },
                ] as { code: Locale; label: string }[]
              ).map(({ code, label }) => (
                <button
                  key={code} aria-pressed={locale === code}
                  onClick={() => setLocale(code)}
                  className={`px-3 py-1.5 rounded-md cursor-pointer transition ${
                    locale === code
                      ? "bg-sky-500 text-slate-950 font-semibold"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <form className="space-y-1.5 px-1" onSubmit={e=>{
            e.preventDefault();
            if(!writing && !busy && Number(discount)>0 && Number(discount)<=10) onTarget(Math.round(Number(discount)*100)/1000);
          }}>
            <div className="flex items-center justify-between text-sm">
              <label htmlFor="default-discount">全局目标折扣</label>
              <div className="flex items-center gap-2">
                <input id="default-discount" type="number" min="0.01" max="10" step="0.01" required
                  className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1.5"
                  value={discount} onChange={e=>setDiscount(e.target.value)}/>折
                <button className="rounded bg-sky-400 px-3 py-1.5 font-semibold text-slate-950 disabled:opacity-50"
                  disabled={busy || writing || Number(discount)===Number((target*10).toFixed(2))}>应用</button>
              </div>
            </div>
            <p className="text-xs text-slate-400">用于排行、计算器和持仓监控，两个币种共用。</p>
          </form>
          <div className="flex items-center justify-between px-1">
            <span className="text-sm text-slate-300">分币种台账</span>
            <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
              {(["CNY", "USD"] as const).map((c) => (
                <button
                  key={c} aria-pressed={currency === c} disabled={writing || busy || checking}
                  onClick={() => onCurrencyChange(c)}
                  className={`px-3 py-1.5 rounded-md cursor-pointer transition ${
                    currency === c
                      ? "bg-sky-500 text-slate-950 font-semibold"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <p className="px-1 text-xs text-slate-400">各币种独立统计，不换汇。切换币种会停止监控。</p>
        </div> : page === "监控与通知" ? <>
          <section className="space-y-2.5 border-b border-slate-800 pb-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-semibold">刷新周期</h3>
              {intervalPicker}
            </div>
            <p className="text-xs leading-5 text-slate-400">每轮刷新结束后开始计时。在持仓页开启自动监控后生效。</p>
          </section>
          {notifications}
        </> : backups}
        <div className="flex justify-end border-t border-slate-800 pt-4">
          <button type="button" onClick={dismiss} className="rounded-md bg-slate-800 px-4 py-2 hover:bg-slate-700">关闭</button>
        </div>
      </div>}
    </div>
  </dialog>;
}
