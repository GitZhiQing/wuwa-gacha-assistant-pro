import { describe, expect, it } from "vitest";
import { fiveStarBadge } from "./pools";
import type { GachaFiveStar } from "./types";

function record(overrides: Partial<GachaFiveStar> = {}): GachaFiveStar {
  return {
    recordId: 1,
    resourceId: 1,
    name: "测试",
    kind: "resonator",
    rarity: 5,
    poolTypeId: 1,
    poolTypeName: "角色活动唤取",
    bannerId: null,
    bannerTitle: null,
    pulledAtRaw: "2026-12-26 10:00:00",
    pulledAtUtc: null,
    cost: 30,
    costMin: null,
    outcome: "featured",
    outcomeLabel: "UP",
    isLoss: false,
    guaranteeBefore: "small",
    inferenceState: "confirmed",
    reasons: [],
    reasonsText: [],
    units: 1,
    ...overrides,
  };
}

describe("fiveStarBadge", () => {
  it("grades small-guarantee featured wins by pull count", () => {
    expect(fiveStarBadge(record({ cost: 30 }))).toEqual({ label: "欧皇", tone: "t1" });
    expect(fiveStarBadge(record({ cost: 31 }))).toEqual({ label: "很欧", tone: "t2" });
    expect(fiveStarBadge(record({ cost: 60 }))).toEqual({ label: "很欧", tone: "t2" });
    expect(fiveStarBadge(record({ cost: 61 }))).toEqual({ label: "不错", tone: "t3" });
  });

  it("grades large-guarantee featured wins by pull count", () => {
    expect(fiveStarBadge(record({ cost: 60, guaranteeBefore: "large" }))).toEqual({ label: "小非", tone: "t4" });
    expect(fiveStarBadge(record({ cost: 61, guaranteeBefore: "large" }))).toEqual({ label: "很非", tone: "t5" });
    expect(fiveStarBadge(record({ cost: 70, guaranteeBefore: "large" }))).toEqual({ label: "很非", tone: "t5" });
    expect(fiveStarBadge(record({ cost: 71, guaranteeBefore: "large" }))).toEqual({ label: "非酋", tone: "t6" });
  });

  it("uses the small-guarantee tiers for guaranteed-featured pools", () => {
    expect(fiveStarBadge(record({ cost: 30, guaranteeBefore: "featured_guaranteed" }))?.tone).toBe("t1");
    expect(fiveStarBadge(record({ cost: 60, guaranteeBefore: "featured_guaranteed" }))?.tone).toBe("t2");
    expect(fiveStarBadge(record({ cost: 61, guaranteeBefore: "featured_guaranteed" }))?.tone).toBe("t3");
  });

  it("shows standard-pool tags only up to 60 pulls", () => {
    expect(fiveStarBadge(record({ outcome: "not_applicable", guaranteeBefore: null, cost: 30 }))).toEqual({
      label: "欧皇",
      tone: "t1",
    });
    expect(fiveStarBadge(record({ outcome: "not_applicable", guaranteeBefore: null, cost: 60 }))).toEqual({
      label: "很欧",
      tone: "t2",
    });
    expect(fiveStarBadge(record({ outcome: "not_applicable", guaranteeBefore: null, cost: 61 }))).toBeNull();
  });

  it("hides non-dramatic, loss, pending and inexact records", () => {
    expect(fiveStarBadge(record({ isLoss: true, outcome: "standard", cost: 12 }))).toBeNull();
    expect(fiveStarBadge(record({ outcome: "unknown", guaranteeBefore: null, cost: 12 }))).toBeNull();
    expect(fiveStarBadge(record({ guaranteeBefore: null, cost: 12 }))).toBeNull();
    expect(fiveStarBadge(record({ cost: null, costMin: 20 }))).toBeNull();
    expect(fiveStarBadge(record({ inferenceState: "uncertain", cost: 12 }))).toBeNull();
  });
});
