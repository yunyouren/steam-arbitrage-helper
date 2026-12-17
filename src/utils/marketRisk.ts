import type { ChartPoint } from "./csqaqHistory";
import { beijingDay, dailySeries } from "./weekForecast";

export type QuoteRisk = {
  samples:number; anchorDay:number|null; sevenDayChange:number|null; dailyMove:number|null; drawdown:number|null;
  labels: {title:string; reason:string}[];
};

export function analyseMarketRisk(points:readonly ChartPoint[],now:number):QuoteRisk {
  const today=beijingDay(now);
  const entries=[...dailySeries(points,today)].filter(([day])=>day>=today-30).sort(([a],[b])=>a-b);
  const marks: QuoteRisk["labels"]=[];
  const latest=entries[entries.length-1];
  const none={samples:entries.length,anchorDay:latest?.[0]??null,sevenDayChange:null,dailyMove:null,drawdown:null,labels:marks};
  if(!latest||today-latest[0]>3){
    marks.push({title:"历史待核验",reason:"最近 3 个完整自然日没有有效 Steam 挂牌快照。"});
    return none;
  }
  if(entries.length<20){
    marks.push({title:"样本不足",reason:"近 30 天仅有 "+entries.length+" 天有效报价，至少需要 20 天。"});
    return none;
  }
  const old=entries.find(([day])=>day===latest[0]-7);
  const pct7=old ? latest[1]/old[1]-1 : null;
  const returns=entries.flatMap(([day,price],i)=>
    i>0&&entries[i-1][0]===day-1?[Math.abs(price/entries[i-1][1]-1)]:[]).sort((a,b)=>a-b);
  const daily=returns.length>=12 ?
    (returns[(returns.length-1)>>1]+returns[returns.length>>1])/2 : null;
  let max=0,worst=0;
  for(const [,price] of entries){max=Math.max(max,price);worst=Math.max(worst,1-price/max);}
  if(pct7!==null&&pct7<=-.08) marks.push({title:"近七天下跌",reason:"近七天挂牌价下跌至少 8%。"});
  if(pct7===null)marks.push({title:"缺七天起点",reason:"没有同口径的七天前报价，不拿邻近日期代替。"});
  if(daily!==null&&daily>=.03)marks.push({title:"日波动偏大",reason:"相邻自然日涨跌幅绝对值的中位数至少 3%。"});
  if(daily===null)marks.push({title:"日波动待核验",reason:"相邻自然日有效配对不足 12 组，缺日不补价。"});
  if(worst>=.12)marks.push({title:"近月回撤较大",reason:"近 30 天高点之后到低点的最大回撤至少 12%。"});
  if(!marks.length)marks.push({title:"未触发阈值",reason:"这是历史报价筛查，不代表低风险或第 7 天可成交。"});
  return {samples:entries.length,anchorDay:latest[0],sevenDayChange:pct7,dailyMove:daily,drawdown:worst,labels:marks};
}
