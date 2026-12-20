import { usePreference } from "./usePreference";
import { useEffect, useRef, useState } from "react";
import type { CurrencyCode, SteamOrderBook, WatchItem } from "../types";
import { createWatchItem, rankWatch, refreshWatchBid, steamLimited } from "../utils/watch";
import { csqaqBid, csqaqStatus, fetchSteamOrderBook, openSteamLoginWindow, type CsqaqCredentialStatus } from "../utils/tauriBridge";
import { formatMoney } from "../utils/steamFee";

export const bidSources = { steam: fetchSteamOrderBook, enabled: csqaqStatus, csqaq: csqaqBid };
const currencyNames: Record<number, string> = {1:"USD", 23:"CNY", 29:"HKD", 30:"TWD"};
const intervals = [5, 10, 15, 30, 60];

function bookLabel(book: SteamOrderBook) {
  return (book.signed_in_request ? "登录会话" : "匿名") + " · " + (currencyNames[book.currency] ?? book.currency);
}

// A diagnostic and a regular refresh share the same sources and Steam rate limit.
export function useWatchSettings(currency: CurrencyCode, items: WatchItem[], credential: CsqaqCredentialStatus | null, busy: boolean) {
  const [minutes, setMinutes] = usePreference<number>("interval", 10, v => intervals.includes(v));
  const [diagnosis, setDiagnosis] = useState("");
  const [checking, setChecking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(n => Math.max(0, n - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  const startCooldown = () => setCooldown(60);
  const lastBook = items.reduce<SteamOrderBook | undefined>((latest, item) => {
    const book = item.steam_book;
    return item.currency === currency && book && (!latest || Date.parse(book.fetched_at) > Date.parse(latest.fetched_at))
      ? book : latest;
  }, undefined);
  useEffect(() => { setDiagnosis(""); }, [currency, credential, lastBook?.fetched_at]);

  async function checkCurrency() {
    if (busy || checking || cooldown) return;
    setChecking(true);
    setDiagnosis("");
    try {
      const test = createWatchItem("Fever Case", currency, 730, 0.1);
      const item = await refreshWatchBid(test, bidSources, () => !mounted.current);
      if (steamLimited(item)) startCooldown();
      const { bid } = rankWatch([item], Date.now())[0];
      const book = item.steam_book;
      const source = book ? bookLabel(book) : "Steam 暂无报价";
      const result = bid ? (bid.directCurrency ? "Steam " : "CSQAQ ") + "最高求购 " + formatMoney(bid.price, currency)
        : item.book_error || (book?.bid_cents === 0 ? "暂无买单" : "暂无同币种求购，请核对 Steam 钱包币种");
      setDiagnosis(source + " · " + result);
    } catch (error) {
      if (String(error).includes("429")) startCooldown();
      setDiagnosis(String(error));
    } finally {
      setChecking(false);
    }
  }

  const intervalPicker = <select aria-label="刷新周期" title="每轮刷新结束后开始计时"
    className="cursor-pointer rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 hover:border-sky-600"
    value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
    {intervals.map(m => <option value={m} key={m}>{"每 " + m + " 分钟"}</option>)}
  </select>;

  const steamControls = <section aria-label="Steam 直查" className="space-y-2.5 border-b border-slate-800 pb-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Steam 直查</h3>
      <button type="button" disabled={checking || busy} className="text-xs text-sky-300 hover:underline disabled:opacity-50"
        onClick={() => {
          setDiagnosis("");
          void openSteamLoginWindow().catch(err => setDiagnosis(String(err)));
        }}>登录 / 切换 Steam</button>
    </div>
    <div className="flex items-center justify-between gap-3">
      <p className="break-words text-xs leading-5 text-slate-400" role="status">
        {checking ? "核对狂热武器箱最高求购…" : diagnosis || (lastBook
          ? <>最近直查 · {bookLabel(lastBook)}</> : "可用狂热武器箱验证求购币种。")}
      </p>
      <button type="button" disabled={busy || checking || !!cooldown} onClick={() => void checkCurrency()}
        title="用狂热武器箱验证求购币种"
        className="shrink-0 rounded-md bg-slate-800 px-3 py-2 text-xs text-sky-300 hover:bg-slate-700 disabled:opacity-50">
        {cooldown ? cooldown + " 秒后重试" : "验证 " + currency + " 求购"}
      </button>
    </div>
  </section>;
  return { steamControls, watch: { checking, cooldown, startCooldown, minutes, intervalPicker } };
}

export type WatchSettings = ReturnType<typeof useWatchSettings>["watch"];
