import { isSteamWalletCost, realizedTotals } from "../utils/ledger";
import React, { useMemo } from "react";
import { BarChart3, Calendar, CheckCircle2, Clock, Sparkles, TrendingDown } from "lucide-react";
import { CurrencyCode, LedgerItem } from "../types";
import { getUpcomingSteamSales } from "../utils/stats";
import { calcFromBuyerPrice, formatMoney } from "../utils/steamFee";

interface Props {
  items: LedgerItem[];
  currency: CurrencyCode;
}

export const DashboardView: React.FC<Props> = ({ items, currency }) => {
  const sales = useMemo(() => getUpcomingSteamSales(), []);

  const summary = useMemo(() => {
    let totalSpent = 0;
    let totalExpectedNet = 0;
    let lockedCount = 0;
    let readyCount = 0;

    const byGame = new Map<string, { spent: number; net: number; count: number }>();


    for (const it of items) {
      if(isSteamWalletCost(it))continue;
      const spent = it.buy_price * it.quantity;
      const refSell = it.sold_price ?? it.current_market_price ?? it.expected_sell_price;
      const netEach =
        it.sold_net_received ?? calcFromBuyerPrice(refSell, it.publisher_rate).sellerReceives;
      const net = netEach * it.quantity;

      totalSpent += spent;
      totalExpectedNet += net;

      if (it.status === "locked") lockedCount += 1;
      else if (it.status !== "sold") readyCount += 1;

      const prev = byGame.get(it.game_label) ?? { spent: 0, net: 0, count: 0 };
      byGame.set(it.game_label, {
        spent: prev.spent + spent,
        net: prev.net + net,
        count: prev.count + it.quantity,
      });
    }

    return {
      totalSpent,
      totalExpectedNet,
      ...realizedTotals(items),
      lockedCount,
      readyCount,
      byGame: Array.from(byGame.entries()).map(([label, v]) => ({
        label,
        ...v,
        ratio: v.net > 0 ? v.spent / v.net : 0,
      })),
    };
  }, [items]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-sky-400" />
          个人挂刀复盘与 Steam 大促窗口日历
        </h2>
        <p className="text-sm text-slate-400 mt-0.5">
          仅统计 {currency} 的现金买入记录，Steam 钱包买入另列台账。未售出与旧版待核实记录只参与估算。
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">累计投入本金</div>
          <div className="text-2xl font-bold font-mono text-slate-100 mt-1">
            {formatMoney(summary.totalSpent, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">共 {items.filter(i=>!isSteamWalletCost(i)).length} 笔挂刀记录</div>
        </div>

        <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">预计/实得 Steam 余额</div>
          <div className="text-2xl font-bold font-mono text-sky-400 mt-1">
            {formatMoney(summary.totalExpectedNet, currency)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            已核实到账 {formatMoney(summary.totalRealizedNet, currency)}
          </div>
        </div>

        <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1">
            <TrendingDown className="w-3.5 h-3.5 text-emerald-400" />
            已核实成交折扣
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-400 mt-1">
            {summary.overallRatio > 0 ? `${(summary.overallRatio * 10).toFixed(2)} 折` : "--"}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            已到账减买入成本 {formatMoney(summary.saved, currency)}
          </div>
        </div>

        <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400">当前持仓状态</div>
          <div className="flex items-baseline gap-3 mt-1">
            <span className="text-2xl font-bold font-mono text-amber-300">
              {summary.lockedCount}
              <span className="text-xs font-sans font-normal text-slate-400 ml-1">锁定中</span>
            </span>
            <span className="text-2xl font-bold font-mono text-emerald-400">
              {summary.readyCount}
              <span className="text-xs font-sans font-normal text-slate-400 ml-1">可上架</span>
            </span>
          </div>
        </div>
      </div>

      {/* Category Breakdown & Steam Sales Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-slate-900/80 border border-slate-800 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-3 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-sky-400" />
            按游戏汇总（含预计到账）
          </h3>
          {summary.byGame.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">
              录入挂刀记录后，这里会自动对比 CS2、TF2 钥匙、Dota 2 等品类的真实折扣表现。
            </div>
          ) : (
            <div className="space-y-3">
              {summary.byGame.map((g) => (
                <div
                  key={g.label}
                  className="bg-slate-950/70 border border-slate-800 rounded-lg p-3 flex items-center justify-between"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-100">{g.label}</div>
                    <div className="text-xs text-slate-400 font-mono mt-0.5">
                      投入 {formatMoney(g.spent, currency)} → 余额 {formatMoney(g.net, currency)} ({g.count} 件)
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="text-base font-bold text-emerald-400">
                      {(g.ratio * 10).toFixed(2)} 折
                    </div>
                    <div className="text-[11px] text-slate-500">比例 {g.ratio.toFixed(3)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-slate-900/80 border border-slate-800 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-3 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-sky-400" />
            Steam 四季大促倒计时（CS2 7 天窗口预警）
          </h3>
          <div className="space-y-2.5">
            {sales.map((s) => (
              <div
                key={s.name}
                className="bg-slate-950/70 border border-slate-800 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-100">{s.name}</div>
                  <div className="text-xs text-slate-400">
                    参考开促日期：约 {s.month} 月 {s.day} 日
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-bold font-mono text-sky-400">
                    {s.daysUntil <= 0 ? "大促进行中" : `还有 ${s.daysUntil} 天`}
                  </div>
                  <div
                    className={`text-[11px] flex items-center justify-end gap-1 mt-0.5 ${
                      s.cs2SafeWindow ? "text-emerald-400" : "text-amber-400"
                    }`}
                  >
                    {s.cs2SafeWindow ? (
                      <>
                        <CheckCircle2 className="w-3 h-3" /> CS2 7 天窗口充足
                      </>
                    ) : (
                      <>
                        <Clock className="w-3 h-3" /> 不足 8 天，建议改用 TF2 钥匙
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
