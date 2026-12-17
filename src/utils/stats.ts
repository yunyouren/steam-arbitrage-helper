import { calcFromBuyerPrice } from "./steamFee";

export interface RiskAssessment {
  sampleCount: number;
  mean: number;
  stdDev: number;
  min: number;
  max: number;
  cv: number; // Coefficient of Variation (stdDev / mean)
  percentile: number; // Where currentPrice sits in [min, max], 0..100
  spreadRate: number | null;
  liquidityLevel: "high" | "medium" | "low";
  riskLevel: "insufficient" | "low" | "medium" | "high";
  warnings: string[];
  stressTests: {
    dropPct: number;
    futureSellPrice: number;
    futureNetReceived: number;
    resultingRatio: number;
    stillWorthIt: boolean;
  }[];
}

export function analyzeSevenDayRisk(params: {
  buyPrice: number;
  currentSellPrice: number;
  currentBuyOrderPrice?: number | null;
  dailyVolume: number;
  recentPrices: number[];
  publisherRate?: number;
  tf2BenchmarkRatio?: number;
}): RiskAssessment {
  const {
    buyPrice,
    currentSellPrice,
    currentBuyOrderPrice,
    dailyVolume,
    recentPrices,
    publisherRate = 0.10,
    tf2BenchmarkRatio = 0.84,
  } = params;

  const valid = recentPrices.filter((n) => Number.isFinite(n) && n > 0);
  const series = valid.length >= 2 ? valid : [currentSellPrice];

  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  const variance =
    series.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / series.length;
  const stdDev = Math.sqrt(variance);
  const min = Math.min(...series);
  const max = Math.max(...series);
  const cv = mean > 0 ? stdDev / mean : 0;
  const percentile =
    max > min ? Math.min(100, Math.max(0, ((currentSellPrice - min) / (max - min)) * 100)) : 50;

  const spreadRate =
    currentBuyOrderPrice && currentSellPrice > 0
      ? Math.max(0, (currentSellPrice - currentBuyOrderPrice) / currentSellPrice)
      : null;

  const liquidityLevel: "high" | "medium" | "low" =
    dailyVolume >= 50 ? "high" : dailyVolume >= 15 ? "medium" : "low";

  const warnings: string[] = [];
  let riskScore = 0;

  if (liquidityLevel === "low") {
    riskScore += 3;
    warnings.push(`日成交量偏低 (${dailyVolume} 件/天)，7 天解冻后可能难以快速出货`);
  } else if (liquidityLevel === "medium") {
    riskScore += 1;
  }

  if (spreadRate !== null && spreadRate > 0.10) {
    riskScore += 3;
    warnings.push(`买卖价差高达 ${(spreadRate * 100).toFixed(1)}%，直接丢求购会大幅拉低折扣`);
  } else if (spreadRate !== null && spreadRate > 0.06) {
    riskScore += 1;
    warnings.push(`买卖价差为 ${(spreadRate * 100).toFixed(1)}%，建议挂寄售单而非直接秒卖`);
  }

  if (cv >= 0.08) {
    riskScore += 3;
    warnings.push(`近期波动率 CV=${(cv * 100).toFixed(1)}% 偏高，7 天锁定期存在明显跌价风险`);
  } else if (cv >= 0.04) {
    riskScore += 1;
  }

  const swingPct = mean > 0 ? (max - min) / mean : 0;
  if (valid.length >= 3 && swingPct >= 0.05 && percentile >= 85) {
    riskScore += 2;
    warnings.push(`当前价格处于样本区间 ${percentile.toFixed(0)}% 高位，警惕短期回调接盘`);
  }

  const insufficient = valid.length < 2 || currentSellPrice <= 0;
  if (insufficient) warnings.push("需提供有效寄售价和至少两个有效历史价格，暂不评级");
  const riskLevel: RiskAssessment["riskLevel"] =
    insufficient ? "insufficient" : riskScore >= 4 ? "high" : riskScore >= 2 ? "medium" : "low";

  const drops = [0, 3, 5, 10, 15];
  const stressTests = drops.map((dropPct) => {
    const futureSellPrice = currentSellPrice * (1 - dropPct / 100);
    const net = calcFromBuyerPrice(futureSellPrice, publisherRate).sellerReceives;
    const resultingRatio = net > 0 ? buyPrice / net : 9.99;
    return {
      dropPct,
      futureSellPrice,
      futureNetReceived: net,
      resultingRatio,
      stillWorthIt: resultingRatio < tf2BenchmarkRatio,
    };
  });

  return {
    sampleCount: valid.length,
    mean,
    stdDev,
    min,
    max,
    cv,
    percentile,
    spreadRate,
    liquidityLevel,
    riskLevel,
    warnings,
    stressTests,
  };
}

export interface SteamSaleEvent {
  name: string;
  month: number; // 1..12
  day: number;
  daysUntil: number;
  cs2SafeWindow: boolean; // true if >= 8 days before sale starts
}

/**
 * Approximate recurring Steam Seasonal Sales calendar for quick CS2 7-day lock planning.
 */
export function getUpcomingSteamSales(now = new Date()): SteamSaleEvent[] {
  const year = now.getFullYear();
  const baseEvents = [
    { name: "Steam 春季特卖", month: 3, day: 14 },
    { name: "Steam 夏季特卖", month: 6, day: 26 },
    { name: "Steam 秋季特卖", month: 11, day: 25 },
    { name: "Steam 冬季特卖", month: 12, day: 18 },
  ];

  const upcoming: SteamSaleEvent[] = baseEvents.map((ev) => {
    let target = new Date(year, ev.month - 1, ev.day);
    if (target.getTime() < now.getTime() - 86400 * 1000 * 7) {
      target = new Date(year + 1, ev.month - 1, ev.day);
    }
    const diffMs = target.getTime() - now.getTime();
    const daysUntil = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return {
      ...ev,
      daysUntil,
      cs2SafeWindow: daysUntil >= 8,
    };
  });

  upcoming.sort((a, b) => a.daysUntil - b.daysUntil);
  return upcoming;
}
