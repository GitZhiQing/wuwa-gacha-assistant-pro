import { describe, expect, it } from "vitest";
import { demoInvoke } from "./demo";
import type { Bootstrap, Codex, GachaSummary } from "./types";

describe("demo bridge", () => {
  it("serves representative bootstrap data with bundled catalog and art counts", async () => {
    const boot = await demoInvoke<Bootstrap>("get_bootstrap");
    expect(boot.accounts).toHaveLength(1);
    expect(boot.accounts[0].label).toBe("主账号");
    expect(boot.settings.theme).toBe("light");
    expect(boot.catalog.source).toBe("baseline");
    expect(boot.catalog.schemaVersion).toBe(2);
    expect(boot.catalog.resourcesCount).toBeGreaterThan(180);
    expect(boot.catalog.gameVersion).toBe("4.0");
    expect(boot.assets.installed).toBeNull();
    expect(boot.assets.builtinAssets).toBeGreaterThan(180);
    expect(boot.assets.builtinResonators).toBeGreaterThanOrEqual(60);
    expect(boot.assets.builtinWeapons).toBeGreaterThanOrEqual(120);
    expect(boot.hasBuiltinAssets).toBe(true);
    expect(boot.credits.sources.some((s) => s.id === "nanoka")).toBe(true);
  });

  it("serves a gacha summary with wins, losses, large guarantee and confirmed collab rules", async () => {
    const summary = await demoInvoke<GachaSummary>("get_gacha_summary", { accountId: "acc-demo" });
    expect(summary.totals.lossCount).toBe(2);
    expect(summary.totals.upCount).toBe(5);
    expect(summary.totals.featuredCharacterCount).toBe(4);
    expect(summary.totals.averageFeaturedCharacterPulls).toBeCloseTo(71.75, 5);
    expect(summary.totals.unclassifiedCount).toBe(0);
    const featured = summary.groups.find((g) => g.key === "featured-resonator")!;
    expect(featured.stats.fiveStarCount).toBe(6);
    expect(featured.stats.lossCount).toBe(2);
    expect(featured.stats.upCount).toBe(4);
    expect(featured.currentPity).toBe(37);
    expect(featured.fiveStars.filter((f) => f.isLoss)).toHaveLength(2);
    expect(featured.fiveStars.some((f) => f.guaranteeBefore === "large")).toBe(true);
    const weapon = summary.groups.find((g) => g.key === "featured-weapon")!;
    expect(weapon.stats.lossCount).toBe(0);
    expect(weapon.guarantee).toBe("featured_guaranteed");
    const collab = summary.groups.find((g) => g.key === "collab-resonator")!;
    expect(collab.ruleStatus).toBe("confirmed");
    expect(collab.stats.unclassifiedCount).toBe(0);
    expect(collab.stats.upCount).toBe(1);
    expect(collab.guarantee).toBe("small");
    const standard = summary.groups.find((g) => g.key === "standard")!;
    expect(standard.stats.lossCount).toBe(0);
    expect(standard.stats.standardFiveStarCount).toBe(1);
    expect(summary.currentBanners.length).toBeGreaterThanOrEqual(4);
  });

  it("serves the codex with banners and resources", async () => {
    const codex = await demoInvoke<Codex>("get_codex", { accountId: "acc-demo" });
    expect(codex.banners.length).toBeGreaterThanOrEqual(8);
    expect(codex.resources.length).toBeGreaterThan(20);
    const anna = codex.resources.find((r) => r.id === 1213)!;
    expect(anna.kind).toBe("resonator");
    expect(anna.rarity).toBe(5);
    expect(anna.bannerIds).toContain("cn-night-drowned-in-crimson-2026-12-22");
    const lumi = codex.resources.find((r) => r.id === 1504)!;
    expect(lumi.name).toBe("灯灯");
    expect(lumi.rarity).toBe(4);
  });

  it("changes the demo data directory with migrate or fresh validation", async () => {
    const before = (await demoInvoke<Bootstrap>("get_bootstrap")).dataDir;
    await expect(
      demoInvoke("change_data_dir", { newDir: "D:\\WuwaData", mode: "move" }),
    ).rejects.toThrow("无效的数据目录更改方式");
    expect((await demoInvoke<Bootstrap>("get_bootstrap")).dataDir).toBe(before);
    const next = await demoInvoke<string>("change_data_dir", {
      newDir: "D:\\WuwaData",
      mode: "migrate",
    });
    expect(next).toBe("D:\\WuwaData");
    expect((await demoInvoke<Bootstrap>("get_bootstrap")).dataDir).toBe("D:\\WuwaData");
    await demoInvoke("change_data_dir", { newDir: before, mode: "fresh" });
  });

  it("validates manual links before accepting them", async () => {
    await expect(demoInvoke("submit_manual_link", { text: "https://evil.example/record?x=1" })).rejects.toThrow(
      "不是官方唤取记录链接",
    );
    const valid =
      "https://aki-gm-resources.aki-game.com/aki/gacha/index.html#/record?svr_id=srv&player_id=10001&record_id=test&resources_id=42";
    const pending = await demoInvoke<{ serverKnown: boolean; needsSync: boolean }>("submit_manual_link", { text: valid });
    expect(pending.serverKnown).toBe(true);
    expect(pending.needsSync).toBe(true);
    await demoInvoke("discard_pending_link", { pendingId: "demo-pending" });
  });
});
