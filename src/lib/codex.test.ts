import { describe, expect, it } from "vitest";
import type { Banner, CodexResource } from "./types";
import { sortCodexResources } from "./codex";

function resource(
  id: number,
  name: string,
  overrides: Partial<CodexResource> = {},
): CodexResource {
  return {
    id,
    kind: "resonator",
    rarity: 5,
    name,
    nameEn: name,
    aliases: [name],
    bannerIds: [],
    standard: false,
    ...overrides,
  };
}

function banner(
  id: string,
  startsAt: string,
  runKind: Banner["runKind"] = "debut",
): Pick<Banner, "id" | "startsAt" | "runKind"> {
  return { id, startsAt, runKind };
}

describe("sortCodexResources", () => {
  it("orders character before weapon globally, then rarity, limited, and newest first debut", () => {
    const banners = [
      banner("old", "2025-01-01T00:00:00+08:00"),
      banner("new", "2026-12-01T00:00:00+08:00"),
    ];
    const list = [
      resource(1, "四星角色", { rarity: 4, bannerIds: ["new"] }),
      resource(2, "常驻武器", { standard: true, kind: "weapon", bannerIds: ["old"] }),
      resource(3, "限定武器旧", { kind: "weapon", bannerIds: ["old"] }),
      resource(4, "常驻角色旧", { standard: true, bannerIds: ["old"] }),
      resource(5, "限定角色旧", { bannerIds: ["old"] }),
      resource(6, "限定角色新", { bannerIds: ["new"] }),
      resource(7, "限定武器新", { kind: "weapon", bannerIds: ["new"] }),
      resource(8, "三星武器", { rarity: 3, kind: "weapon" }),
    ];

    expect(sortCodexResources(list, banners).map((item) => item.name)).toEqual([
      "限定角色新",
      "限定角色旧",
      "常驻角色旧",
      "四星角色",
      "限定武器新",
      "限定武器旧",
      "常驻武器",
      "三星武器",
    ]);
  });

  it("puts a current rerun without a debut record after a new debut banner", () => {
    const banners = [
      banner("anna-debut", "2026-12-22T04:00:00+08:00", "debut"),
      banner("aemeath-rerun", "2026-12-22T04:00:00+08:00", "rerun"),
      banner("lucy-rerun", "2026-12-22T04:00:00+08:00", "rerun"),
      banner("aemeath-debut", "2026-02-05T04:00:00+08:00", "debut"),
    ];
    const list = [
      resource(1, "爱弥斯", { bannerIds: ["aemeath-rerun", "aemeath-debut"] }),
      resource(2, "安娜", { bannerIds: ["anna-debut"] }),
      resource(3, "露西", { bannerIds: ["lucy-rerun"] }),
    ];

    expect(sortCodexResources(list, banners).map((item) => item.name)).toEqual([
      "安娜",
      "爱弥斯",
      "露西",
    ]);
  });

  it("keeps resources without banners after dated ones and falls back to name", () => {
    const banners = [banner("new", "2026-12-01T00:00:00+08:00")];
    const list = [
      resource(1, "无卡池 B"),
      resource(2, "无卡池 A"),
      resource(3, "有卡池", { bannerIds: ["new"] }),
    ];
    expect(sortCodexResources(list, banners).map((item) => item.name)).toEqual([
      "有卡池",
      "无卡池 A",
      "无卡池 B",
    ]);
  });
});
