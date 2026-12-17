export type ChartPlatform = 1 | 2 | 3;
export type ChartMetric = "sell_price" | "buy_price" | "turnover_number";
export type ChartDays = 7 | 30 | 90 | 180;
export type ChartPoint = { at: number; value: number | null; quantity: number | null };
export interface ChartSeries {
  name: string; platform: ChartPlatform; metric: ChartMetric; days: ChartDays; points: ChartPoint[];
}

export const chartVenues = {
  1: { label: "BUFF", color: "#67e8f9" },
  2: { label: "悠悠有品", color: "#fbbf24" },
  3: { label: "Steam", color: "#c4b5fd" },
} as const;

// Retain extrema in chronological order. Missing points split the line, never
// becoming zeroes or a bridge across an unavailable interval.
export function reduceForPlot(points: readonly ChartPoint[], budget = 240) {
  if (points.length <= budget) return points;
  const size = Math.ceil(points.length / Math.max(1, Math.floor((budget-2) / 4)));
  const retained = new Set([0,points.length-1]);
  for (let start = 0; start < points.length; start += size) {
    let lo = -1, hi = -1;
    for (let i = start; i < Math.min(points.length, start + size); i++) {
      const value = points[i].value;
      if (value === null) continue;
      if (lo < 0 || value < points[lo].value!) lo = i;
      if (hi < 0 || value > points[hi].value!) hi = i;
    }
    for (const i of [lo,hi]) if (i >= 0) retained.add(i);
  }
  const reduced: ChartPoint[] = [];
  let previous = -1;
  for (const i of [...retained].sort((a,b)=>a-b)) {
    // Preserve a break between every pair of retained values separated by missing input.
    if (previous >= 0 && points[previous].value!==null && points[i].value!==null) {
      for (let j=previous+1;j<i;j++) {
        if (points[j].value===null) { reduced.push(points[j]); break; }
      }
    }
    reduced.push(points[i]);
    previous = i;
  }
  return reduced;
}

export function nearestTime(ts: readonly number[], wanted: number) {
  let i=0, j=ts.length-1;
  while (i < j) {
    const mid = (i+j)>>1;
    if (ts[mid] < wanted) i = mid + 1;
    else j = mid;
  }
  if (i > 0 && Math.abs(ts[i-1] - wanted) <= Math.abs(ts[i] - wanted)) return i-1;
  return i;
}

export function pathFor(points: readonly ChartPoint[], x: (t:number)=>number, y: (value:number)=>number) {
  let connected = false;
  const commands: string[] = [];
  for (const {at,value} of points) {
    if (value === null) { connected = false; continue; }
    commands.push((connected ? "L" : "M") + x(at).toFixed(2) + "," + y(value).toFixed(2));
    connected = true;
  }
  return commands.join(" ");
}
