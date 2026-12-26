import { describe, expect, it } from "vitest";
import {
  formatAverage,
  formatBytes,
  formatDateTime,
  formatPercent,
  guaranteeLabel,
  inferenceLabel,
  inferenceTone,
  initials,
  placeholderPalette,
  rarityLabel,
  rarityTier,
  ruleStatusTone,
  shortPath,
  sourceLabel,
  syncResultLabel,
} from "./format";

describe("format helpers", () => {
  it("never renders a missing metric as zero", () => {
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(undefined)).toBe("—");
    expect(formatAverage(null)).toBe("—");
    expect(formatBytes(null)).toBe("—");
    expect(formatDateTime(null)).toBe("—");
  });

  it("formats rates and averages", () => {
    expect(formatPercent(0.6667)).toBe("66.7%");
    expect(formatPercent(0)).toBe("0.0%");
    expect(formatAverage(48.666)).toBe("48.7");
    expect(formatBytes(19_800_000)).toBe("18.9 MB");
    expect(formatBytes(512)).toBe("512 B");
  });

  it("maps rule, inference and sync labels", () => {
    expect(guaranteeLabel("small")).toBe("小保底");
    expect(guaranteeLabel("large")).toBe("大保底");
    expect(guaranteeLabel("featured_guaranteed")).toBe("必出 UP");
    expect(guaranteeLabel(null)).toBe("—");
    expect(inferenceLabel("confirmed")).toBe("已确认");
    expect(inferenceLabel({ state: "uncertain", reasons: [], reasonsText: [] })).toBe("待确认");
    expect(inferenceLabel("facts_only")).toBe("仅事实");
    expect(inferenceTone("facts_only")).toBe("uncertain");
    expect(ruleStatusTone("provisional")).toBe("pending");
    expect(syncResultLabel("partial")).toBe("部分完成");
    expect(syncResultLabel("expired")).toBe("唤取记录链接已过期");
  });

  it("maps rarity tiers and labels consistently", () => {
    expect([5, 4, 3, 6, 2].map(rarityLabel)).toEqual(["五星", "四星", "三星", "五星", "2 星"]);
    expect(rarityTier(5)).toBe(5);
    expect(rarityTier(6)).toBe(5);
    expect(rarityTier(4)).toBe(4);
    expect(rarityTier(3)).toBe(3);
    expect(rarityTier(null)).toBe(3);
  });

  it("labels sources without exposing internal details", () => {
    expect(sourceLabel("official")).toBe("官方同步");
    expect(sourceLabel("import:wuwa_tracker")).toBe("导入 · WuWa Tracker");
    expect(sourceLabel("import:legacy-assistant")).toBe("导入 · 旧版助手");
    expect(sourceLabel("import:app-data-dir")).toBe("导入 · 本应用旧数据");
    expect(sourceLabel("import:custom")).toBe("导入 · custom");
  });

  it("derives stable placeholder art inputs from resource ids", () => {
    const a = placeholderPalette("resonator:1211");
    const b = placeholderPalette("resonator:1211");
    const c = placeholderPalette("resonator:1212");
    expect(a).toEqual(b);
    expect(a.from).not.toBe(c.from);
    expect(initials("今汐", 1211)).toBe("今");
    expect(initials("", 900101)).toBe("01");
    expect(initials("资源 #1211", 1211)).toBe("11");
  });

  it("shortens long paths in the middle", () => {
    const result = shortPath("C:\\very\\long\\path\\to\\some\\game\\Client\\Saved\\Logs\\Client.log", 30);
    expect(result.length).toBeLessThanOrEqual(30);
    expect(result).toContain("…");
    expect(result.endsWith("Client.log")).toBe(true);
  });
});
