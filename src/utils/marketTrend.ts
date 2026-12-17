import { compare, type Pair } from "./market";

export interface MarketSample { at: number; skinport: number; steam: number; net: number; ratio: number }
export type MarketTrends = Record<string, MarketSample[]>;
export const trendKey = (currency: string, name: string, platform = "Skinport") =>
  platform === "Skinport" ? currency + ":" + name : currency + ":" + platform + ":" + name;
const STORAGE = "steam-helper-market-trends-v1";

export function readTrends(): MarketTrends {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE) ?? "{}") as MarketTrends;
    return Object.fromEntries(Object.entries(raw).filter(([, rows]) => Array.isArray(rows))
      .map(([key, rows]) => [key, rows.filter(row => row &&
        [row.at, row.skinport, row.steam, row.net, row.ratio].every(n => typeof n === "number" && Number.isFinite(n) && n > 0))
        .sort((a,b) => a.at - b.at).slice(-240)]));
  } catch { return {}; }
}

export function storeTrends(trends: MarketTrends) {
  try { localStorage.setItem(STORAGE, JSON.stringify(trends)); }
  catch { /* Charts still work for this session. */ }
}

export function rememberScan(previous: MarketTrends, key: string, pair: Pair, now: number): MarketTrends {
  const prices = compare(pair, now);
  if (!pair.steam?.lowest_price || !pair.offer || !Number.isFinite(prices.ratio)) return previous;
  const at = Math.max(Date.parse(pair.steam.fetched_at), Date.parse(pair.offer.fetched));
  const rows = previous[key] ?? [];
  if (rows.length && rows[rows.length - 1].at >= at) return previous;
  const sample = { at, skinport: pair.offer.price, steam: pair.steam.lowest_price, net: prices.net, ratio: prices.ratio };
  return { ...previous, [key]: [...rows.slice(-239), sample] };
}

export function samplesInRange(samples: MarketSample[], now: number, days: number) {
  return samples.filter(point => point.at <= now && (days === 0 || point.at >= now - days * 86400000));
}

export function nearestSample(samples: MarketSample[], at: number) {
  return samples.reduce((best, sample, i) =>
    Math.abs(sample.at - at) < Math.abs(samples[best].at - at) ? i : best, 0);
}
