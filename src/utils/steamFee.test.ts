import { describe, expect, it } from "vitest";
import {
  calcFromBuyerPrice,
  calcFromSellerReceives,
  parseSteamMarketUrl,
} from "./steamFee";
import { analyzeSevenDayRisk } from "./stats";

describe("Steam exact stepped fee calculation", () => {
  it("calculates 100 CNY net received as 115 CNY buyer price", () => {
    const fwd = calcFromSellerReceives(100, 0.10);
    expect(fwd.buyerPays).toBe(115);
    expect(fwd.steamFee).toBe(5);
    expect(fwd.publisherFee).toBe(10);

    const rev = calcFromBuyerPrice(115, 0.10);
    expect(rev.sellerReceives).toBe(100);
  });

  it("handles minimum 1-cent fee floors cleanly", () => {
    const fwd = calcFromSellerReceives(0.01, 0.10);
    expect(fwd.buyerPays).toBe(0.03);
    const rev = calcFromBuyerPrice(0.03, 0.10);
    expect(rev.sellerReceives).toBe(0.01);
  });

  it("parses Steam Community Market listing URLs", () => {
    const parsed = parseSteamMarketUrl(
      "https://steamcommunity.com/market/listings/730/AK-47%20%7C%20Redline%20%28Field-Tested%29"
    );
    expect(parsed).toEqual({
      appid: 730,
      marketHashName: "AK-47 | Redline (Field-Tested)",
    });
  });
});

describe("7-day risk & stress test analyzer", () => {
  it("flags low liquidity and high volatility items", () => {
    const res = analyzeSevenDayRisk({
      buyPrice: 75,
      currentSellPrice: 115,
      currentBuyOrderPrice: 95,
      dailyVolume: 4,
      recentPrices: [80, 95, 120, 88, 115],
    });
    expect(res.riskLevel).toBe("high");
    expect(res.warnings.length).toBeGreaterThanOrEqual(2);
    expect(res.stressTests[0].resultingRatio).toBeCloseTo(0.75, 2);
  });

  it("marks liquid stable items as low risk", () => {
    const res = analyzeSevenDayRisk({
      buyPrice: 78,
      currentSellPrice: 115,
      currentBuyOrderPrice: 111,
      dailyVolume: 320,
      recentPrices: [113, 114, 115, 114.5, 115],
    });
    expect(res.riskLevel).toBe("low");
  });
});
