import { describe, expect, it } from "vitest";
import {
  calcFromBuyerPrice,
  calcFromSellerReceives,
  parseSteamMarketUrl, targetListingPrice,
} from "./steamFee";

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

it("finds the first cent that meets the requested discount after fees",()=>{
  expect(targetListingPrice(4.43,0.78,0.1)).toBe(6.52);
  for(const cost of [0.01,1.50,4.43,65.52]) for(const rate of [0,0.05,0.1]) for(const goal of [0.78,0.775,1]) {
    const price=targetListingPrice(cost,goal,rate);
    expect(cost/calcFromBuyerPrice(price,rate).sellerReceives).toBeLessThanOrEqual(goal+1e-12);
    expect(cost/calcFromBuyerPrice(price-0.01,rate).sellerReceives).toBeGreaterThan(goal);
  }
  expect(targetListingPrice(4.43,0,0.1)).toBe(0);
});
