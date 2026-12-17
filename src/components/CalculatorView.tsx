import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  PlusCircle,
  RefreshCw,
  Target,
} from "lucide-react";
import { CurrencyCode, GAME_PRESETS, LedgerItem } from "../types";
import {
  calcFromBuyerPrice,
  calcFromSellerReceives,
  formatMoney,
  parseSteamMarketUrl,
} from "../utils/steamFee";
import { fetchSteamMarketPrice } from "../utils/tauriBridge";
import type { TrialStart } from "../utils/market";
import { createTradeLedgerEntry, tradeMoney } from "../utils/tradeFlow";
import { isFreshQuote } from "../utils/watch";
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
  const [planDiscount, setPlanDiscount] = useState<string>((targetDiscount * 100).toFixed(0));

  const at = Math.max(now, Date.now());
  const buyStale = !!quote && (quote.buySourceAt
    ? providerFreshness(quote.buyFetched,quote.buySourceAt,at)!=="fresh" : !isFreshQuote(quote.buyFetched,at));
  const sellStale = sellFetched !== null && (sellSourceAt
    ? providerFreshness(sellFetched,sellSourceAt,at)!=="fresh" : !isFreshQuote(sellFetched,at));
  const buyNum = buyStale ? 0 : tradeMoney(buyPrice);
  const sellNum = sellStale ? 0 : tradeMoney(sellPrice);
  const orderExpired = !!orderQuote && providerFreshness(orderQuote.fetched_at,orderQuote.source_at,at)!=="fresh";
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

  const sellRatio = buyNum > 0 && sellBreakdown.sellerReceives > 0 ? buyNum / sellBreakdown.sellerReceives : 0;
  const orderRatio = buyNum > 0 && orderBreakdown.sellerReceives > 0 ? buyNum / orderBreakdown.sellerReceives : 0;
  const spreadRate =
    sellNum > 0 && orderNum > 0 ? Math.max(0, (sellNum - orderNum) / sellNum) : null;

  const targetWalletNum = parseFloat(targetWallet) || 0;
  const planDiscountNum = Math.min(99, Math.max(50, parseFloat(planDiscount) || 78)) / 100;
  const neededCash = targetWalletNum * planDiscountNum;
  const savedAmount = Math.max(0, targetWalletNum - neededCash);
  const suggestedSplit = targetWalletNum <= 150 ? 1 : targetWalletNum <= 400 ? 2 : 3;

  const handleParseInput = (val: string) => {
    setUrlOrName(val);
    setBuyOrderPrice(""); setOrderQuote(null);
    setSellFetched(null); setSellSourceAt(undefined);
    setSellPrice("");
    const parsed = parseSteamMarketUrl(val);
    if (parsed) {
      setAppid(parsed.appid);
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <Calculator className="w-5 h-5 text-sky-400" />
            精确挂刀计算器与预算规划
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            严格还原 Steam 官方阶梯手续费（5% Steam 费 + 10% 游戏费，分别取整最低 0.01）
          </p>
        </div>
      </div>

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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Inputs */}
        <div className="lg:col-span-5 bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-200">价格参数输入</h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">第三方购入平台</label>
              <select
                value={platform}
                onChange={(e) => { setPlatform(e.target.value); }} disabled={submitting}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
              >
                <option value="BUFF">网易 BUFF</option>
                <option>悠悠有品</option>
                <option>IGXE</option>
                <option>C5GAME</option>
                <option>CSFloat</option>
                <option>Skinport</option>
                <option>其他平台</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">游戏发行商税率</label>
              <select
                value={publisherRate}
                onChange={(e) => setPublisherRate(Number(e.target.value))}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
              >
                <option value={0.10}>10%（CS2 / Dota2 / TF2，共15%）</option>
                <option value={0.05}>5%（部分游戏，共10%）</option>
                <option value={0}>0%（仅 5% Steam 费）</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">
              买入单价 ({currency})
            </label>
            <input
              type="number"
              step="0.01"
              aria-label="买入单价"
              value={buyPrice} disabled={submitting}
              onChange={(e) => { setBuyPrice(e.target.value); }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base font-mono text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Steam 预计寄售价 ({currency})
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
                {orderQuote ? "CSQAQ 最高求购价" : "手填最高求购价"} ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                value={buyOrderPrice}
                onChange={(e) => {setBuyOrderPrice(e.target.value);setOrderQuote(null);}}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-base font-mono text-violet-300 focus:outline-none focus:border-violet-500"
              />
            </div>
          </div>

          {orderExpired && <p className="text-xs text-amber-300">最高求购已过期。返回行情重查或手填新报价，旧值不参与计算。</p>}
          {sellFetched && <p className={sellStale ? "text-xs text-amber-300" : "text-xs text-slate-400"}>
            {sellStale ? "Steam 报价已过期，请刷新或手填预计寄售价" : "Steam 报价：" + new Date(sellFetched).toLocaleString("zh-CN")}
          </p>}
          <label className="flex items-center gap-3 text-sm text-slate-300">已购数量
            <input type="number" min="1" step="1" value={quantity} disabled={submitting}
              onChange={e => { setQuantity(e.target.value); }}
              className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1" />
          </label>
          <button
            onClick={handleQuickAddLedger}
            disabled={!buyNum || !sellNum || !Number.isInteger(Number(quantity)) || Number(quantity) <= 0 || submitting || loadingPrice}
            className="disabled:opacity-45 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-medium text-sm transition cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            {submitting ? "正在保存…" : "记入台账并查看"}
          </button>
        </div>

        {/* Results */}
        <div className="lg:col-span-7 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Sell Order Ratio */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5">
              <div className="text-xs text-slate-400 mb-1">寄售挂刀比例（挂单慢卖）</div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-3xl font-bold font-mono ${
                    sellRatio > 0 && sellRatio <= targetDiscount
                      ? "text-emerald-400"
                      : sellRatio <= 0.85
                      ? "text-sky-400"
                      : "text-amber-400"
                  }`}
                >
                  {sellRatio > 0 ? sellRatio.toFixed(3) : "--"}
                </span>
                <span className="text-sm text-slate-400">
                  {sellRatio > 0 ? `(${(sellRatio * 10).toFixed(2)} 折)` : ""}
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800 text-xs space-y-1 text-slate-400">
                <div className="flex justify-between">
                  <span>预计到账（Steam 钱包）</span>
                  <span className="text-slate-100 font-mono font-semibold">
                    {formatMoney(sellBreakdown.sellerReceives, currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Steam 5% + 游戏费</span>
                  <span className="font-mono">
                    {formatMoney(sellBreakdown.steamFee, currency)} +{" "}
                    {formatMoney(sellBreakdown.publisherFee, currency)}
                  </span>
                </div>
              </div>
            </div>

            {/* Buy Order Ratio */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5">
              <div className="text-xs text-slate-400 mb-1">求购挂刀比例（按手填价）</div>
              <div className="flex items-baseline gap-2">
                <span
                  className={`text-3xl font-bold font-mono ${
                    orderRatio > 0 && orderRatio <= targetDiscount + 0.03
                      ? "text-violet-400"
                      : orderRatio <= 0.88
                      ? "text-sky-400"
                      : "text-amber-400"
                  }`}
                >
                  {orderRatio > 0 ? orderRatio.toFixed(3) : "--"}
                </span>
                <span className="text-sm text-slate-400">
                  {orderRatio > 0 ? `(${(orderRatio * 10).toFixed(2)} 折)` : ""}
                </span>
              </div>
              <div className="mt-3 pt-3 border-t border-slate-800 text-xs space-y-1 text-slate-400">
                <div className="flex justify-between">
                  <span>秒卖实得 Steam 余额</span>
                  <span className="text-slate-100 font-mono font-semibold">
                    {orderNum > 0 ? formatMoney(orderBreakdown.sellerReceives, currency) : "--"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>保本最低挂单价</span>
                  <span className="text-amber-300 font-mono font-semibold">
                    {formatMoney(breakEven.buyerPays, currency)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Spread & Health Bar */}
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {spreadRate === null ? null : spreadRate > 0.08 ? (
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              )}
              <div className="text-sm">
                <span className="text-slate-300 font-medium">买卖价差 (Spread)：</span>
                <span
                  className={`font-mono font-bold ${
                    spreadRate === null ? "text-slate-400" : spreadRate > 0.08 ? "text-amber-400" : "text-emerald-400"
                  }`}
                >
                  {spreadRate !== null ? `${(spreadRate * 100).toFixed(1)}%` : "--"}
                </span>
                <span className="text-xs text-slate-400 ml-2">
                  {spreadRate === null ? "填写寄售价和最高求购价后计算" : spreadRate > 0.08
                    ? "价差偏大，流动性可能较差或秒卖损耗高"
                    : "价差健康，挂单与秒卖差距较小"}
                </span>
              </div>
            </div>
            <div className="text-xs text-slate-400">
              目标折扣线：<span className="text-sky-400 font-mono">{(targetDiscount * 10).toFixed(1)} 折</span>
            </div>
          </div>
        </div>
      </div>

      {/* Target Wallet Budget Reverse Planner */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4">
          <Target className="w-4 h-4 text-sky-400" />
          <h3 className="text-sm font-semibold text-slate-100">目标余额预算反推（买游戏前规划）</h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div>
            <label className="block text-xs text-slate-400 mb-1">
              目标 Steam 余额 ({currency})
            </label>
            <input
              type="number"
              value={targetWallet}
              onChange={(e) => setTargetWallet(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">预期挂刀折扣 (%)</label>
            <input
              type="number"
              value={planDiscount}
              onChange={(e) => setPlanDiscount(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-slate-100"
            />
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-4 py-2.5">
            <div className="text-xs text-slate-400">预计需投入现金</div>
            <div className="text-lg font-bold font-mono text-sky-400">
              {formatMoney(neededCash, currency)}
            </div>
          </div>
          <div className="bg-slate-950/70 border border-slate-800 rounded-lg px-4 py-2.5">
            <div className="text-xs text-slate-400 flex items-center gap-1">
              比直充省下 <ArrowRight className="w-3 h-3" /> 建议拆分
            </div>
            <div className="text-lg font-bold font-mono text-emerald-400">
              {formatMoney(savedAmount, currency)}
              <span className="text-xs font-normal text-slate-400 ml-2">
                建议 {suggestedSplit} 件主流品
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Manual 7-Day Drop Stress Test */}
      <details className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
        <summary className="cursor-pointer text-sm font-semibold text-slate-200 select-none">
          手动 7 天跌价压力测试（离线参考）
        </summary>
        <div className="mt-3 overflow-x-auto">
          {buyNum > 0 && sellNum > 0 ? (
            <table className="w-full text-xs text-left">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2 pr-3">7 天后情景</th>
                  <th className="py-2 px-3">预计 Steam 卖价</th>
                  <th className="py-2 px-3">扣税实得</th>
                  <th className="py-2 pl-3">最终挂刀比例</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 font-mono">
                {[0, 3, 5, 10, 15].map((dropPct) => {
                  const futureSell = sellNum * (1 - dropPct / 100);
                  const futureNet = calcFromBuyerPrice(futureSell, publisherRate).sellerReceives;
                  const ratio = futureNet > 0 ? buyNum / futureNet : 0;
                  return (
                    <tr key={dropPct} className="hover:bg-slate-800/30">
                      <td className="py-2 pr-3 font-sans text-slate-300">
                        {dropPct === 0 ? "价格持平 (0%)" : `下跌 ${dropPct}%`}
                      </td>
                      <td className="py-2 px-3 text-slate-200">{formatMoney(futureSell, currency)}</td>
                      <td className="py-2 px-3 text-slate-200">{formatMoney(futureNet, currency)}</td>
                      <td
                        className={`py-2 pl-3 font-bold ${
                          ratio > 0 && ratio <= targetDiscount
                            ? "text-emerald-400"
                            : ratio <= 0.85
                            ? "text-sky-400"
                            : "text-amber-400"
                        }`}
                      >
                        {ratio > 0 ? `${ratio.toFixed(3)} (${(ratio * 10).toFixed(2)} 折)` : "--"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <p className="text-xs text-slate-400">在上方填入买入价与 Steam 寄售价后自动生成跌价情景表。</p>
          )}
        </div>
      </details>
    </div>
  );
};
