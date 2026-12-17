import { expect, it } from "vitest";
import { nearestTime, pathFor, reduceForPlot } from "./csqaqHistory";

it("picks a real timestamp by binary search, including the edges", () => {
  const timestamps = [100,200,300,350,900];
  expect([-10,151,325,901].map(t=>nearestTime(timestamps,t))).toEqual([0,1,2,4]);
});

it("keeps extremes, endpoints and missing-value breaks when simplifying dense data", () => {
  const input = Array.from({length:1000},(_, at)=>({at,value:at===20?900:at===23?2:at===24?null:10,quantity:null}));
  const plot=reduceForPlot(input,50);
  expect(plot.length).toBeLessThanOrEqual(52);
  expect(plot.map(p=>p.at)).toEqual([...new Set(plot.map(p=>p.at))].sort((a,b)=>a-b));
  expect(plot).toContainEqual(input[0]);
  expect(plot).toContainEqual(input[999]);
  expect(plot).toContainEqual(input[20]);
  expect(plot).toContainEqual(input[23]);
  expect(plot).toContainEqual(input[24]);
  const segments=pathFor(input.slice(23,27),n=>n,n=>n);
  expect(segments).toBe("M23.00,2.00 M25.00,10.00 L26.00,10.00");
});
