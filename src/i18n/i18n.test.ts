import { describe, expect, it } from "vitest";
import { translateText } from "./index";

describe("Multi-language i18n translator (zh-CN / zh-TW / en)", () => {
  it("returns original text for zh-CN", () => {
    expect(translateText("Steam 扩展管理", "zh-CN")).toBe("Steam 扩展管理");
  });

  it("translates to Traditional Chinese with Taiwan/HK terms", () => {
    expect(translateText("Steam 扩展管理", "zh-TW")).toBe("Steam 擴充管理");
    expect(translateText("导出 .ics 解冻提醒", "zh-TW")).toBe("匯出 .ics 解凍提醒");
    expect(translateText("分币种台账", "zh-TW")).toBe("分幣種帳本");
  });

  it("translates exact labels and dynamic counters to English", () => {
    expect(translateText("行情大厅", "en")).toBe("Market Hall");
    expect(translateText("一键安装已选 (5)", "en")).toBe("Batch Install (5)");
    expect(translateText("剩余 6天 12小时 30分", "en")).toBe("6d 12h 30m left");
    expect(translateText("生成第 7 天预测", "en")).toBe("Generate Day-7 Forecast");
    expect(translateText("近期挂牌风险", "en")).toBe("Recent listing risk");
    expect(translateText("已出售与复盘", "en")).toBe("Sales & Review");
    expect(translateText("行情来源", "en")).toBe("Price sources");
    expect(translateText("监控与通知", "zh-TW")).toBe("監控與通知");
    expect(translateText("每 15 分钟", "en")).toBe("Every 15 min");
    expect(translateText("验证 CNY 求购", "en")).toBe("Check CNY bids");
    expect(translateText("待补行情", "zh-TW")).toBe("待補行情");
  });
});
