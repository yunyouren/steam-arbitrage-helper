import { expect, it } from "vitest";
import { analyseMarketRisk } from "./marketRisk";
import { beijingDay, DAY_MS } from "./weekForecast";
import type { ChartPoint } from "./csqaqHistory";
const now=Date.parse("2026-12-16T02:00:00Z"), today=beijingDay(now);
const chart=(f:(i:number)=>number|null):ChartPoint[]=>Array.from({length:30},(_,i)=>
  ({at:(today+i-30)*DAY_MS,value:f(i),quantity:null}));

it("flags a smooth falling market even though a straight line fits it well",()=>{
  const risk=analyseMarketRisk(chart(i=>100-2*i),now);
  expect(risk.sevenDayChange).toBeLessThan(-.08);
  expect(risk.drawdown).toBeCloseTo(.58);
  expect(risk.labels.map(x=>x.title)).toEqual(expect.arrayContaining(["近七天下跌","近月回撤较大"]));
});
it("distinguishes missing days, old history and a stable series with full coverage",()=>{
  expect(analyseMarketRisk(chart(()=>100),now).labels[0].title).toBe("未触发阈值");
  expect(analyseMarketRisk(chart(()=>100).slice(0,-3),now).labels[0].title).toBe("历史待核验");
  expect(analyseMarketRisk(chart(i=>i<15?null:100),now).labels[0].title).toBe("样本不足");
  expect(analyseMarketRisk(chart(i=>i===22?null:100),now).labels.map(x=>x.title)).toContain("缺七天起点");
});
