import React, { useEffect, useMemo, useRef, useState } from "react";
import { PlusCircle, RefreshCw } from "lucide-react";
import { CurrencyCode, GAME_PRESETS, LedgerItem } from "../types";
import {
  calcFromBuyerPrice,
  calcFromSellerReceives, targetListingPrice,
  formatMoney,
  parseSteamMarketUrl,
} from "../utils/steamFee";
import { fetchSteamMarketPrice } from "../utils/tauriBridge";
import type { TrialStart } from "../utils/market";
import { createTradeLedgerEntry, tradeMoney } from "../utils/tradeFlow";
import { isFreshQuote } from "../utils/watch";
import { currentBid } from "../utils/csqaq";
import { providerFreshness } from "../utils/quoteFreshness";

interface Props {
  currency: CurrencyCode;
  targetDiscount: number;
  now: number;
  trial: TrialStart | null;
  clearTrial: () => void;
  openMarket: () => void;
  onAddToLedger: (item: LedgerItem) => Promise<boolean>;
}

export const CalculatorView: React.FC<Props> = ({
  currency,
  targetDiscount,
  now, trial, clearTrial, openMarket,
  onAddToLedger,
}) => {
  const quote = trial && "buyPrice" in trial ? trial : null;
  const [urlOrName, setUrlOrName] = useState(trial?.name ?? "");
  const [appid, setAppid] = useState<number>(trial?.appid ?? 730);
  const [platform, setPlatform] = useState<string>(trial?.platform ?? "BUFF");
  const [buyPrice, setBuyPrice] = useState(quote ? quote.buyPrice.toFixed(2) : "");
  const [manualBuy, setManualBuy] = useState(false);
  const [sellPrice, setSellPrice] = useState(quote ? quote.sellPrice.toFixed(2) : "");
  const [sellFetched, setSellFetched] = useState(quote?.sellFetched ?? null);
  const [sellSourceAt, setSellSourceAt] = useState(quote?.sellSourceAt);
  const [quantity, setQuantity] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const savingRow = useRef(false);
  const [entryId] = useState(() => crypto.randomUUID());
  const firstSaveAt = useRef<number | null>(null);
  const [buyOrderPrice, setBuyOrderPrice] = useState(quote?.bid?.price.toFixed(2) ?? "");
  const [orderQuote, setOrderQuote] = useState(quote?.bid ?? null);
  const [publisherRate, setPublisherRate] = useState<number>(trial?.rate ?? 0.10);
  const [loadingPrice, setLoadingPrice] = useState(false);
  const [fetchMsg, setFetchMsg] = useState<string | null>(null);

  // Reverse budget planner
  const [targetWallet, setTargetWallet] = useState<string>("300");
  const [planDiscount, setPlanDiscount] = useState<string>(String(Number((targetDiscount * 10).toFixed(2))));

  const at = Math.max(now, Date.now());
  const buyStale = !manualBuy && !!quote && (quote.buySourceAt
    ? providerFreshness(quote.buyFetched,quote.buySourceAt,at)!=="fresh" : !isFreshQuote(quote.buyFetched,at));
  const sellStale = sellFetched !== null && (sellSourceAt
    ? providerFreshness(sellFetched,sellSourceAt,at)!=="fresh" : !isFreshQuote(sellFetched,at));
  const buyNum = buyStale ? 0 : tradeMoney(buyPrice);
  const sellNum = sellStale ? 0 : tradeMoney(sellPrice);
  const orderExpired = !!orderQuote && !currentBid(orderQuote,currency,at);
  const orderNum = orderExpired ? 0 : tradeMoney(buyOrderPrice);

  const sellBreakdown = useMemo(
    () => calcFromBuyerPrice(sellNum, publisherRate),
    [sellNum, publisherRate]
  );
  const orderBreakdown = useMemo(
    () => calcFromBuyerPrice(orderNum, publisherRate),
    [orderNum, publisherRate]
  );
  const breakEven = useMemo(
    () => calcFromSellerReceives(buyNum, publisherRate),
    [buyNum, publisherRate]
  );

  const units = Number(quantity);
  const validUnits = Number.isInteger(units) && units > 0 && units <= 4294967295;
  const money = (amount: number) => amount > 0 ? formatMoney(amount, currency) : "—";
  const total = (unit: number) => {
    const cents = Math.round(unit * 100) * units;
    return validUnits && Number.isSafeInteger(cents) ? cents / 100 : 0;
  };
  const listNet = total(sellBreakdown.sellerReceives);
  const bidCovered = !orderQuote || (orderQuote.quantity ?? 0) >= units;
  const bidNet = bidCovered ? total(orderBreakdown.sellerReceives) : 0;
  const delta = Math.round(listNet * 100) - Math.round(bidNet * 100);
  const routes = [
    { name: "Steam 挂牌", fee: sellBreakdown, net: listNet, covered: true },
    { name: "最高求购", fee: orderBreakdown, net: bidNet, covered: bidCovered },
  ];
  const targetWalletNum = tradeMoney(targetWallet);
  const discount = tradeMoney(planDiscount);
  const budgetValid = targetWalletNum > 0 && discount > 0 && discount <= 10;
  const neededCash = Math.round(Math.round(targetWalletNum * 100) * Math.round(discount * 100) / 1000) / 100;
  const targetPrice = targetListingPrice(buyNum,targetDiscount,publisherRate);
  useEffect(() => setPlanDiscount(String(Number((targetDiscount * 10).toFixed(2)))), [targetDiscount]);

  const handleParseInput = (val: string) => {
    setUrlOrName(val);
    setBuyOrderPrice(""); setOrderQuote(null);
    setSellFetched(null); setSellSourceAt(undefined);
    setSellPrice("");
    const parsed = parseSteamMarketUrl(val);
    if (parsed) {
      setAppid(parsed.appid);
      setPublisherRate(GAME_PRESETS.find(game => game.appid === parsed.appid)?.publisherRate ?? 0.10);
      setUrlOrName(parsed.marketHashName);
      setFetchMsg(`已自动识别市场物品：${parsed.marketHashName} (AppID: ${parsed.appid})`);
    }
  };

  const handleFetchPrice = async () => {
    const parsed = parseSteamMarketUrl(urlOrName);
    const hashName = parsed ? parsed.marketHashName : urlOrName.trim();
    const effectiveAppId = parsed ? parsed.appid : appid;
    if (!hashName) {
      setFetchMsg("请先粘贴 Steam 市场链接，或输入饰品英文市场全称");
      return;
    }
    setLoadingPrice(true);
    setFetchMsg(null);
    try {
      const res = await fetchSteamMarketPrice(effectiveAppId, hashName, currency, true);
      if (res.appid !== effectiveAppId || res.market_hash_name !== hashName ||
          res.currency !== (currency === "CNY" ? 23 : 1) || !res.lowest_price ||
          !isFreshQuote(res.fetched_at, Date.now())) {
        throw new Error("未取得对应饰品的有效 Steam 报价，未改动原输入");
      }
      setSellFetched(res.fetched_at); setSellSourceAt(undefined);
      setSellPrice(res.lowest_price.toFixed(2));
      setFetchMsg(
        `已拉取 ${res.from_cache ? "(本地缓存) " : ""}最低价 ${res.lowest_price_raw ?? "--"} | 中位价 ${res.median_price_raw ?? "--"} | 24h销量 ${res.volume ?? "--"}`
      );
    } catch (e) {
      setFetchMsg(String(e));
    } finally {
      setLoadingPrice(false);
    }
  };

  const handleQuickAddLedger = async () => {
    if (savingRow.current) return;
    setFetchMsg(null);
    const saveAt = Date.now();
    try {
      if(sellFetched&&sellSourceAt&&providerFreshness(sellFetched,sellSourceAt,saveAt)!=="fresh")
        throw new Error("Steam 源报价过期，请刷新后再记账");
      const entry = createTradeLedgerEntry({
        id: entryId, name: urlOrName, appid, currency, platform,
        actualBuy: tradeMoney(buyPrice), expectedSell: tradeMoney(sellPrice),
        quantity: Number(quantity), rate: publisherRate, boughtAt: firstSaveAt.current ?? saveAt,
        now: saveAt, confirmed: true, sellFetched,
      });
      firstSaveAt.current ??= saveAt;
      savingRow.current = true;
      setSubmitting(true);
      if (!(await onAddToLedger(entry))) setFetchMsg("未确认写入，请处理页面顶部的保存错误后重试。");
    } catch (error) {
      setFetchMsg(String(error));
    } finally {
      savingRow.current = false;
      setSubmitting(false);
    }
  };


  return (
    <div className="space-y-4">
      <h2 className="text-xl font-bold">挂刀计算器 <span className="text-sm text-slate-400">{currency}</span></h2>

      {trial && (
        <section aria-label="行情试算来源" className="rounded-xl border border-sky-500/30 bg-sky-950/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sky-100">{trial.label} · {trial.name}</strong>
            <button onClick={openMarket} className="text-sm text-sky-300 underline">返回行情</button>
          </div>
          {quote ? <p className="mt-2 text-xs text-slate-300">{currency} · {quote.platform} · 参考买价于 {new Date(quote.buyFetched).toLocaleString("zh-CN")}</p>
            : <p className="mt-2 text-xs text-slate-300">已带入饰品。输入你的买入价和预计卖出价即可试算。</p>}
          {buyStale && <p className="mt-2 text-sm text-amber-300">买入报价已过期。可清空报价手填，或填写实际付款金额后确认买入。</p>}
          {quote&&<button onClick={clearTrial} disabled={submitting} className="mt-2 text-xs text-slate-300 underline">清空并改用手填</button>}
        </section>
      )}

      {/* Steam URL / Quick Fetch bar */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          <select
            value={appid} disabled={loadingPrice || !!trial || submitting}
            onChange={(e) => {
              const id = Number(e.target.value);
              setAppid(id);
              setSellFetched(null); setSellSourceAt(undefined);
              setBuyOrderPrice(""); setOrderQuote(null);
              setSellPrice("");
              const p = GAME_PRESETS.find((g) => g.appid === id);
              if (p) setPublisherRate(p.publisherRate);
            }}
            className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-sky-500"
          >
            {GAME_PRESETS.map((g) => (
              <option key={g.appid} value={g.appid}>
                {g.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={urlOrName} disabled={loadingPrice || !!trial || submitting}
            onChange={(e) => handleParseInput(e.target.value)}
            placeholder="粘贴 Steam 市场链接，或输入英文全称（如 AK-47 | Redline (Field-Tested)）"
            className="flex-1 min-w-[240px] bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
          <button
            onClick={handleFetchPrice}
            disabled={loadingPrice || submitting}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-sm transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingPrice ? "animate-spin" : ""}`} />
            拉取 Steam 实时价
          </button>
        </div>
        {fetchMsg && (
          <div className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/20 rounded-lg px-3 py-2">
            {fetchMsg}
          </div>
        )}
      </div>

      {/* Main Calculator Grid */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
        {/* Inputs */}
        <div className="md:col-span-5 min-w-0 bg-slate-900/80 border border-slate-800 rounded-xl p-4 space-y-4">

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">第三方购入平台</label>
              <select
                value={platform}
                onChange={(e) => { setPlatform(e.target.value); }} disabled={submitting}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
              >
                <option value="BUFF">网易 BUFF</option>
                <option value="悠悠有品">悠悠有品</option>
                <option>IGXE</option>
                <option>C5GAME</option>
                <option>CSFloat</option>
                <option>Skinport</option>
                <option value="其他平台">其他平台</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">游戏发行商税率</label>
              <select
                value={publisherRate}
                onChange={(e) => setPublisherRate(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
              >
                <option value={0.10}>10%</option>
                <option value={0.05}>5%</option>
                <option value={0}>0%</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-slate-400">买入单价
            <input
              type="number"
              step="0.01"
              aria-label="买入单价"
              value={buyPrice} disabled={submitting}
              onChange={(e) => { setBuyPrice(e.target.value); setManualBuy(true); }}
              className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base font-mono text-slate-100 focus:outline-none focus:border-sky-500"
            />
            </label>
            <label className="text-xs text-slate-400">已购数量
              <input type="number" min="1" max="4294967295" step="1" aria-label="已购数量" value={quantity} disabled={submitting}
                onChange={e => setQuantity(e.target.value)}
                className="mt-1 w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base font-mono text-slate-100" />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Steam 挂牌
              </label>
              <input
                type="number"
                step="0.01"
                aria-label="预计寄售价"
                value={sellPrice} disabled={loadingPrice || submitting}
                onChange={(e) => { setSellPrice(e.target.value); setSellFetched(null); setSellSourceAt(undefined); }}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base font-mono text-emerald-300 focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                {orderQuote?.directCurrency ? "最高求购" : orderQuote ? "CSQAQ 最高求购价" : "手填最高求购价"}
              </label>
              <input
                type="number"
                step="0.01"
                aria-label="最高求购价" value={buyOrderPrice}
                disabled={submitting} onChange={(e) => {setBuyOrderPrice(e.target.value);setOrderQuote(null);}}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base font-mono text-violet-300 focus:outline-none focus:border-violet-500"
              />
            </div>
          </div>

          {orderExpired && <p className="text-xs text-amber-300">最高求购已过期。返回行情重查或手填新报价，旧值不参与计算。</p>}
          {sellFetched && <p className={sellStale ? "text-xs text-amber-300" : "text-xs text-slate-400"}>
            {sellStale ? "Steam 报价已过期，请刷新或手填预计寄售价" : "Steam 报价：" + new Date(sellFetched).toLocaleString("zh-CN")}
          </p>}
          {!validUnits && <p className="text-xs text-amber-300">请输入有效的正整数数量</p>}
          <div className="flex justify-between items-center text-sm text-slate-300">整批成本
            <strong className="text-lg tabular-nums text-white">{money(total(buyNum))}</strong>
          </div>
          <button
            onClick={handleQuickAddLedger}
            disabled={!buyNum || !sellNum || !validUnits || !sellBreakdown.sellerReceives || submitting || loadingPrice}
            className="disabled:opacity-45 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-medium text-sm transition cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            {submitting ? "正在保存…" : "记入台账并查看"}
          </button>
        </div>

        <section className="md:col-span-7 min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50 text-sm tabular-nums">
          <div className="overflow-x-auto">
            <table className="sales-table w-full text-right whitespace-nowrap">
              <thead className="bg-slate-900 text-slate-300">
                <tr><th>卖出试算</th>{routes.map(r => <th key={r.name}>{r.name}</th>)}</tr>
              </thead>
              <tbody>
                <tr><td>单件到手</td>{routes.map(r => <td key={r.name}>{money(r.fee.sellerReceives)}</td>)}</tr>
                <tr><td>卖出总价</td>{routes.map(r => <td key={r.name}>{r.covered ? money(total(r.fee.buyerPays)) : "—"}</td>)}</tr>
                <tr><td>预计总到账</td>{routes.map(r => <td className="text-sky-300 font-semibold" key={r.name}>{money(r.net)}</td>)}</tr>
                <tr><td>折扣</td>{routes.map(r => {
                  const ratio = buyNum && r.fee.sellerReceives ? buyNum / r.fee.sellerReceives : Infinity;
                  return <td key={r.name} className={ratio <= targetDiscount ? "text-emerald-300 font-semibold" : ""}>
                    {Number.isFinite(ratio) ? <>{(ratio*10).toFixed(2)} 折</> : "—"}
                  </td>;
                })}</tr>
              </tbody>
            </table>
          </div>
          <div className="space-y-3 border-t border-slate-800 p-4 text-xs text-slate-300">
            {listNet > 0 && bidNet > 0 && <div className="text-sm text-sky-200">
              {delta === 0 ? "两种方式到账相同" : <>{delta > 0 ? "挂牌预计多到账" : "求购预计多到账"} <strong>{money(Math.abs(delta)/100)}</strong></>}
            </div>}
            {orderNum > 0 && validUnits && !bidCovered && <p className="text-amber-300">
              {orderQuote?.quantity == null ? "深度未知" : <>买单不足 · {orderQuote.quantity} 件</>}<span> · 不估算整批求购到账</span>
            </p>}
            {orderNum > 0 && !orderQuote && <p className="text-slate-400">手填求购按整批成交估算，未核验买单数量。</p>}
            <div className="flex flex-wrap justify-between gap-2">
              <span>目标折扣 {Number((targetDiscount*10).toFixed(2))} 折</span>
              <span>达标最低挂牌价 <strong className="text-slate-100">{money(targetPrice)}</strong></span>
            </div>
            <details className="text-slate-400">
              <summary className="cursor-pointer text-sky-300">手续费与保本价</summary>
              <p className="mt-2">保本最低挂单价 {money(breakEven.buyerPays)}</p>
              {routes.map(r => r.fee.sellerReceives > 0 && <p className="mt-1" key={r.name}>{r.name} · Steam 5% + 游戏费 {formatMoney(r.fee.steamFee,currency)} + {formatMoney(r.fee.publisherFee,currency)}</p>)}
            </details>
          </div>
        </section>
      </div>

      <details className="bg-slate-900/60 border border-slate-800 rounded-xl p-4">
        <summary className="cursor-pointer text-sm font-semibold">目标余额预算反推</summary>
        <div className="grid grid-cols-1 md:grid-cols-4 mt-4 gap-4 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              目标 Steam 余额 ({currency})
            </label>
            <input
              type="number"
              min="0.01" step="0.01" value={targetWallet}
              onChange={(e) => setTargetWallet(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">预期折扣（折）</label>
            <input
              type="number"
              min="0.01" max="10" step="0.01" aria-label="预期折扣（折）" value={planDiscount}
              onChange={(e) => setPlanDiscount(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-slate-100"
            />
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-4 py-2.5">
            <div className="text-xs text-slate-400">预计需投入现金</div>
            <div className="text-lg font-bold font-mono text-sky-400">
              {budgetValid ? formatMoney(neededCash, currency) : "—"}
            </div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-4 py-2.5">
            <div className="text-xs text-slate-400 flex items-center gap-1">
              比直充省下
            </div>
            <div className="text-lg font-bold font-mono text-emerald-400">
              {budgetValid ? formatMoney(targetWalletNum-neededCash,currency) : "—"}
            </div>
          </div>
        </div>
      </details>
    </div>
  );
};
