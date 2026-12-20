import type { ChartPoint } from "./csqaqHistory";

export const DAY_MS = 86_400_000;
const EIGHT_HOURS = 8 * 3600_000;
const WINDOW = 28;
const MIN_DAYS = 21;
const MIN_ORIGINS = 8;

export type WeekRoute = "listing" | "bid";
export type WeekModel = "flat" | "trend" | "volume" | "orderBook";
export type WeekHistory = {
  listing: readonly ChartPoint[];
  bid: readonly ChartPoint[];
  volume: readonly ChartPoint[];
};
export type DaySeries = Map<number, number>;
export type WeekForecast = {
  route: WeekRoute; anchorDay: number; targetDay: number; anchorPrice: number;
  price: number; low: number; high: number;
  model: WeekModel; candidate: WeekModel; fallback: boolean;
  days: number; volumeDays: number; peerDays: number; medianVolume: number|null;
  selectionCases: number; calibrationCases: number; holdoutCases: number; covered: number;
  testedMae: number; baselineMae: number;
};
export type ForecastResult = { forecast: WeekForecast; reason?: never } |
  { forecast: null; reason: string };

export const beijingDay = (ms: number) => Math.floor((ms + EIGHT_HOURS) / DAY_MS);
export const dayLabel = (day: number) => new Date(day * DAY_MS).toISOString().slice(0,10);
const median = (values: number[]) => {
  const a = [...values].sort((x,y)=>x-y);
  if (!a.length) return null;
  const mid = Math.floor(a.length/2);
  return (a[mid] + a[Math.floor((a.length-1)/2)])/2;
};
const clamp = (x: number, low: number, high: number) => Math.max(low,Math.min(high,x));

export function dailySeries(points: readonly ChartPoint[], today: number, count = false): DaySeries {
  const byDay = new Map<number, ChartPoint>();
  for (const point of points) {
    if (!Number.isSafeInteger(point.at)) continue;
    const day = beijingDay(point.at);
    if (day >= today || day < today - 180 || (byDay.get(day)?.at ?? -Infinity) > point.at) continue;
    byDay.set(day,point);
  }
  return new Map([...byDay.entries()].flatMap(([day,{value}])=>
    value!==null && Number.isFinite(value) && value<1e12 &&
      (count ? value>=0 && Number.isInteger(value) : value>0) ? [[day,value]] : []));
}

type Fit = {
  logAnchor: number; days: number; volumeDays: number; peerDays: number; medianVolume: number|null;
  predictions: Record<WeekModel, number|null>;
};

export function fitAtOrigin(main: DaySeries, peer: DaySeries, volume: DaySeries, origin: number, horizon: number): Fit|null {
  const anchor = main.get(origin);
  if (anchor===undefined) return null;
  const rows: { day: number; x: number; y: number; peer?:number; vol?:number }[] = [];
  for (let x = 1-WINDOW; x <= 0; x++) {
    const day = origin+x, price = main.get(day);
    if (price!==undefined) rows.push({ day,x,y:Math.log(price),peer:peer.get(day),vol:volume.get(day) });
  }
  if (rows.length<MIN_DAYS || rows[0].x > -24) return null;
  const logAnchor = Math.log(anchor);
  const vols = rows.flatMap(row=>row.vol===undefined ? [] : [row.vol]);
  const volumeBase = median(vols);
  const weighted = vols.length>=14 && volumeBase!==null && volumeBase>0;
  const w = (v: number|undefined) =>
    !weighted || v===undefined ? 1 : clamp(Math.sqrt(v/volumeBase!),.35,2);
  const slope = (points: {x:number;y:number;weight:number}[]) => {
    let sum=0, sx=0, sy=0, sxx=0, sxy=0;
    for (const {x,y,weight} of points) {
      sum+=weight; sx+=weight*x; sy+=weight*y; sxx+=weight*x*x; sxy+=weight*x*y;
    }
    const denom=sum*sxx-sx*sx;
    return denom>0 ? (sum*sxy-sx*sy)/denom : 0;
  };
  const mainTrend = slope(rows.map(row=>({...row,weight:1})));
  const weightedTrend = weighted ? slope(rows.map(row=>({...row,weight:w(row.vol)}))) : mainTrend;
  const paired = rows.flatMap(row=>row.peer===undefined ? [] : [{
    x:row.x,y:Math.log(row.peer),gap:Math.log(row.peer)-row.y,weight:w(row.vol),
  }]);
  const peerEligible = paired.length>=16 && paired[0].x<=-21 && paired[paired.length-1].x===0;
  const typicalGap = peerEligible ? median(paired.map(point=>point.gap))! : 0;
  const spread = peerEligible ? clamp((paired[paired.length-1].gap-typicalGap)*.45,-.06,.06) : 0;
  const predict = (trend:number, adjustment=0) => logAnchor+clamp(trend*horizon*.70+adjustment,-.40,.40);
  return {
    logAnchor,days:rows.length,volumeDays:vols.length,peerDays:paired.length,medianVolume:volumeBase,
    predictions: {
      flat:logAnchor, trend:predict(mainTrend),
      volume:weighted ? predict(weightedTrend) : null,
      orderBook:peerEligible ? predict(weightedTrend*.72+slope(paired)*.28,spread) : null,
    },
  };
}

export function forecastWeek(history: WeekHistory, now: number, route: WeekRoute,
  targetDay = beijingDay(now) + 7): ForecastResult {
  const today = beijingDay(now);
  const listing = dailySeries(history.listing,today);
  const bid = dailySeries(history.bid,today);
  const volume = dailySeries(history.volume,today,true);
  const main = route==="listing" ? listing : bid;
  const peer = route==="listing" ? bid : listing;
  if (!Number.isInteger(targetDay) || targetDay < today || targetDay > today + 7)
    return {forecast:null, reason:"目标日期需在今天至未来 7 天内"};
  const anchorDay = [today-1,today-2,today-3].find(day=>main.has(day));
  if (anchorDay===undefined) return {forecast:null,reason:"近 3 个完整自然日没有有效报价"};
  const horizon = targetDay-anchorDay;
  const current = fitAtOrigin(main,peer,volume,anchorDay,horizon);
  if (!current) return {forecast:null,reason:"最近 28 天至少需要 21 天有效报价，并覆盖约四周"};
  type Fold = { fitted: Fit; actual: number; origin: number };
  const folds: Fold[] = [];
  // Each target is a real quoted date, and each training window ends at its own origin.
  // Keep successive targets at least one forecast horizon apart.
  for (let origin=anchorDay-horizon; origin>=today-180+WINDOW-1; origin--) {
    if (folds.length && folds[folds.length-1].origin-origin<horizon) continue;
    const actual=main.get(origin+horizon);
    if (actual===undefined) continue;
    const fitted=fitAtOrigin(main,peer,volume,origin,horizon);
    if (fitted) folds.push({fitted,actual,origin});
  }
  folds.reverse();
  if (folds.length<MIN_ORIGINS) return {forecast:null,reason:"至少需要 8 组有真实结果的历史回测，当前仅 " + folds.length + " 组"};
  const split = Math.max(5,Math.floor(folds.length*.66));
  const calibration=folds.slice(0,split), holdout=folds.slice(split);
  // Candidate selection and fallback must finish before the final test period.
  const cut = Math.floor(calibration.length * .65);
  const selection = calibration.slice(0, cut), validation = calibration.slice(cut);
  const prediction = (fold: Fold, model: WeekModel) =>
    fold.fitted.predictions[model] ?? fold.fitted.logAnchor;
  const logError = (fold:Fold, model:WeekModel) =>
    Math.abs(prediction(fold, model) - Math.log(fold.actual));
  const meanLogError = (rows:Fold[], model:WeekModel) =>
    rows.reduce((sum,row)=>sum+logError(row,model),0)/rows.length;
  const baseline = meanLogError(selection,"flat");
  let best = baseline, candidate:WeekModel = "flat";
  for (const model of ["trend","volume","orderBook"] as const) {
    if (calibration.some(row=>row.fitted.predictions[model]===null)) continue;
    const error=meanLogError(selection,model);
    if (error < best - .0005 && error < baseline*.92) {
      best=error; candidate=model;
    }
  }
  const fallback = candidate!=="flat" && meanLogError(validation,candidate)>=meanLogError(validation,"flat");
  const model = fallback ? "flat" : candidate;
  const errors = calibration.map(fold=>logError(fold,model)).sort((a,b)=>a-b);
  const radius = errors[Math.min(errors.length-1,Math.ceil((errors.length+1)*.8)-1)];
  if (current.predictions[model] === null)
    return {forecast:null,reason:"当前样本缺少选定模型所需的成交量或对侧报价"};
  const raw = Math.exp(current.predictions[model]);
  const money = (n:number) => Math.max(.01,Math.round(n*100)/100);
  const mae = (choice:WeekModel) =>
    holdout.reduce((sum,fold)=>sum+Math.abs(money(Math.exp(prediction(fold, choice)))-fold.actual),0)/holdout.length;
  // Keep band at least one quoted price increment on each side, not an arbitrary percentage.
  const band = (centre:number) => [
    Math.max(.01,Math.floor(Math.min(centre-.01,centre*Math.exp(-radius))*100)/100),
    Math.ceil(Math.max(centre+.01,centre*Math.exp(radius))*100)/100,
  ] as const;
  const [low,high] = band(raw);
  const covered=holdout.filter(fold=>{
    const [lo,hi]=band(Math.exp(prediction(fold, model)));
    return fold.actual>=lo && fold.actual<=hi;
  }).length;
  return {forecast:{
    route,anchorDay,targetDay,anchorPrice:Math.exp(current.logAnchor), price:money(raw),low,high,model,candidate,fallback,
    days:current.days,volumeDays:current.volumeDays,peerDays:current.peerDays,medianVolume:current.medianVolume,
    selectionCases:selection.length,calibrationCases:calibration.length,holdoutCases:holdout.length,covered,
    testedMae:mae(model),baselineMae:mae("flat"),
  }};
}
