export interface FeeBreakdown {
  buyerPays: number;
  sellerReceives: number;
  steamFee: number;
  publisherFee: number;
  totalFee: number;
  effectiveFeeRate: number;
}

/**
 * Steam official stepped fee calculation (exact integer-cent math).
 * Steam fee = max(1 cent, floor(received * 0.05))
 * Publisher fee = max(1 cent, floor(received * publisherRate)) if publisherRate > 0
 */
export function buyerPaysFromReceivedCents(
  receivedCents: number,
  publisherRate = 0.10
): { buyerCents: number; steamFeeCents: number; publisherFeeCents: number } {
  if (receivedCents <= 0) {
    return { buyerCents: 0, steamFeeCents: 0, publisherFeeCents: 0 };
  }
  const steamFeeCents = Math.max(1, Math.floor(receivedCents * 0.05));
  const publisherFeeCents =
    publisherRate > 0 ? Math.max(1, Math.floor(receivedCents * publisherRate)) : 0;
  return {
    buyerCents: receivedCents + steamFeeCents + publisherFeeCents,
    steamFeeCents,
    publisherFeeCents,
  };
}

export function sellerReceivesFromBuyerCents(
  buyerCents: number,
  publisherRate = 0.10
): { receivedCents: number; steamFeeCents: number; publisherFeeCents: number } {
  if (!Number.isSafeInteger(buyerCents) || buyerCents < (publisherRate > 0 ? 3 : 2)) {
    return { receivedCents: 0, steamFeeCents: 0, publisherFeeCents: 0 };
  }
  const totalRate = 0.05 + publisherRate;
  let guess = Math.max(1, Math.floor(buyerCents / (1 + totalRate)));

  while (buyerPaysFromReceivedCents(guess + 1, publisherRate).buyerCents <= buyerCents) {
    guess += 1;
  }
  while (guess > 1 && buyerPaysFromReceivedCents(guess, publisherRate).buyerCents > buyerCents) {
    guess -= 1;
  }

  const calc = buyerPaysFromReceivedCents(guess, publisherRate);
  const extra = Math.max(0, buyerCents - calc.buyerCents);
  return {
    receivedCents: guess,
    steamFeeCents: calc.steamFeeCents + extra,
    publisherFeeCents: calc.publisherFeeCents,
  };
}

export function calcFromBuyerPrice(buyerPrice: number, publisherRate = 0.10): FeeBreakdown {
  const buyerCents = Math.round(Math.max(0, buyerPrice) * 100);
  const { receivedCents, steamFeeCents, publisherFeeCents } = sellerReceivesFromBuyerCents(
    buyerCents,
    publisherRate
  );
  const totalFeeCents = steamFeeCents + publisherFeeCents;
  return {
    buyerPays: buyerCents / 100,
    sellerReceives: receivedCents / 100,
    steamFee: steamFeeCents / 100,
    publisherFee: publisherFeeCents / 100,
    totalFee: totalFeeCents / 100,
    effectiveFeeRate: buyerCents > 0 ? totalFeeCents / buyerCents : 0,
  };
}

export function calcFromSellerReceives(
  targetReceived: number,
  publisherRate = 0.10
): FeeBreakdown {
  const receivedCents = Math.round(Math.max(0, targetReceived) * 100);
  const { buyerCents, steamFeeCents, publisherFeeCents } = buyerPaysFromReceivedCents(
    receivedCents,
    publisherRate
  );
  const totalFeeCents = steamFeeCents + publisherFeeCents;
  return {
    buyerPays: buyerCents / 100,
    sellerReceives: receivedCents / 100,
    steamFee: steamFeeCents / 100,
    publisherFee: publisherFeeCents / 100,
    totalFee: totalFeeCents / 100,
    effectiveFeeRate: buyerCents > 0 ? totalFeeCents / buyerCents : 0,
  };
}

/**
 * Parse a Steam Community Market listing URL into { appid, marketHashName }.
 * Example: https://steamcommunity.com/market/listings/730/AK-47%20%7C%20Redline%20%28Field-Tested%29
 */
export function parseSteamMarketUrl(
  input: string
): { appid: number; marketHashName: string } | null {
  const trimmed = input.trim();
  const match = trimmed.match(/steamcommunity\.com\/market\/listings\/(\d+)\/([^?#]+)/i);
  if (!match) return null;
  const appid = Number(match[1]);
  try {
    const marketHashName = decodeURIComponent(match[2]).replace(/\/$/, "");
    if (!Number.isFinite(appid) || !marketHashName) return null;
    return { appid, marketHashName };
  } catch {
    return null;
  }
}

export function formatMoney(value: number, currency: "CNY" | "USD" = "CNY"): string {
  const sym = currency === "CNY" ? "¥" : "$";
  return `${sym}${value.toFixed(2)}`;
}

// Round required proceeds up to a full cent before applying the two stepped fees.
export function targetListingPrice(cost: number, target: number, rate: number) {
  if (!(cost > 0 && target > 0) || !Number.isFinite(cost / target)) return 0;
  const cents = Math.ceil(Math.round(cost * 100) / target - 1e-9);
  return calcFromSellerReceives(cents / 100, rate).buyerPays;
}
