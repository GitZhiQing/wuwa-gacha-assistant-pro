import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { validateCatalog } from "../lib/validate.mjs";
import { dedupeRawBanners } from "../lib/build-catalog.mjs";

const root = process.cwd();
const baseline = JSON.parse(fs.readFileSync(path.join(root, "catalog/baseline.json"), "utf8"));
const overrides = JSON.parse(
  fs.readFileSync(path.join(root, "tools/data-pipeline/overrides/overrides.json"), "utf8"),
);
const clone = (value) => structuredClone(value);

test("bundled baseline passes all validation gates", () => {
  const result = validateCatalog(baseline, { gapAllowances: overrides.gapAllowances });
  assert.equal(result.ok, true, result.errors.join("; "));
  assert.equal(result.stats.resources, baseline.resources.length);
  assert.ok(result.stats.resonators >= 60);
  assert.ok(result.stats.weapons >= 120);
  assert.ok(result.stats.active_cn >= 2);
  assert.ok(result.stats.active_global >= 2);
  assert.ok(result.gaps.every((gap) => gap.allowed));
});

test("validation rejects schema 1, dangling resources and small registries", () => {
  const oldSchema = clone(baseline);
  oldSchema.schema_version = 1;
  assert.ok(validateCatalog(oldSchema, { gapAllowances: overrides.gapAllowances }).errors.some((e) => e.includes("schema_version must be 2")));

  const dangling = clone(baseline);
  dangling.banners[0].featured_five_star_ids = [999999999];
  assert.ok(
    validateCatalog(dangling, { gapAllowances: overrides.gapAllowances }).errors.some((e) =>
      e.includes("references unknown resource 999999999"),
    ),
  );

  const tiny = clone(baseline);
  tiny.resources = tiny.resources.slice(0, 20);
  const errors = validateCatalog(tiny, { gapAllowances: overrides.gapAllowances }).errors;
  assert.ok(errors.some((e) => e.includes("resource registry too small")));
  assert.ok(errors.some((e) => e.includes("resonator coverage too small")));
});

test("validation requires attribution for overlapping banners of the same pool", () => {
  const catalog = clone(baseline);
  const original = catalog.banners.find(
    (b) => b.region === "cn" && b.pool_type === 1 && b.featured_five_star_ids.length > 0,
  );
  const duplicate = clone(original);
  duplicate.id = `${original.id}-overlap-test`;
  duplicate.attribution = null;
  original.attribution = null;
  catalog.banners.push(duplicate);
  const failed = validateCatalog(catalog, { gapAllowances: overrides.gapAllowances });
  assert.ok(failed.errors.some((e) => e.includes("overlapping banners") && e.includes("attribution")));

  original.attribution = { strategy: "featured_resource", scope: "five_star" };
  duplicate.attribution = { strategy: "featured_resource", scope: "five_star" };
  const passed = validateCatalog(catalog, { gapAllowances: overrides.gapAllowances });
  assert.equal(
    passed.errors.some((e) => e.includes("overlapping banners") && e.includes(duplicate.id)),
    false,
  );
});

test("validation explains coverage gaps unless overridden", () => {
  const gapped = clone(baseline);
  gapped.banners = gapped.banners.filter(
    (b) =>
      !(
        b.region === "cn" &&
        b.pool_type === 1 &&
        b.starts_at >= "2025-06-01" &&
        b.starts_at < "2025-09-01"
      ),
  );
  const unexplained = validateCatalog(gapped, { gapAllowances: [] });
  assert.equal(unexplained.ok, false);
  assert.ok(unexplained.errors.some((e) => e.includes("coverage gap")));
  assert.ok(unexplained.gaps.some((gap) => !gap.allowed));
});

test("validation rejects provisional rules that declare numbers", () => {
  const catalog = clone(baseline);
  const provisional = catalog.rule_packs.find((r) => r.status === "provisional");
  provisional.hard_pity = 80;
  const errors = validateCatalog(catalog, { gapAllowances: overrides.gapAllowances }).errors;
  assert.ok(errors.some((e) => e.includes("must keep values null/unknown")));
});

test("manual overrides define all four 4.0 collab rerun banners with sources", () => {
  const banners = (overrides.banners || []).filter((b) => [10, 11].includes(b.poolType));
  assert.equal(banners.length, 4);
  for (const banner of banners) {
    assert.ok(banner.sources.includes("official-collab-rerun-4-0"));
    assert.ok(banner.sources.includes("manual-override-collab-rerun"));
    assert.ok(!Number.isNaN(Date.parse(banner.start)));
    assert.ok(!Number.isNaN(Date.parse(banner.end)));
    assert.ok(banner.confirmNote && banner.confirmNote.length > 10);
    assert.equal(banner.rulePack, banner.poolType === 10 ? "collab-resonator-2026" : "collab-weapon-2026");
    const emitted = baseline.banners.filter((b) => b.region === "cn" && b.title.en === banner.titleEn);
    assert.ok(emitted.length >= 1, `missing emitted banner ${banner.titleEn}`);
  }
  assert.deepEqual(overrides.standardRosterOverrides.resonators, [
    "Verina",
    "Encore",
    "Calcharo",
    "Lingyang",
    "Jianxin",
  ]);
  assert.equal(overrides.standardRosterOverrides.weapons.length, 5);
});

test("collab rule packs are confirmed and cover all collab banners", () => {
  const expected = [
    [10, "collab-resonator-2026", "coin_flip_with_guarantee", "collab-resonator-at-dreams-edge"],
    [11, "collab-weapon-2026", "guaranteed_featured", "collab-weapon-at-dreams-edge"],
  ];
  for (const [poolType, packId, policy, group] of expected) {
    const pool = baseline.pool_types.find((p) => p.id === poolType);
    assert.equal(pool.default_rule_pack, packId);
    const pack = baseline.rule_packs.find((r) => r.id === packId);
    assert.ok(pack, `missing rule pack ${packId}`);
    assert.equal(pack.status, "confirmed");
    assert.equal(pack.hard_pity, 80);
    assert.equal(pack.featured_policy, policy);
    assert.deepEqual(pack.carry, { mode: "group", group });
    assert.ok(pack.sources.includes("datamine-textmap"));
    const banners = baseline.banners.filter((b) => b.pool_type === poolType);
    assert.ok(banners.length > 0);
    assert.ok(banners.every((b) => b.rule_pack === packId));
  }
});

test("all active pool types and banners use confirmed rule packs", () => {
  const packs = new Map(baseline.rule_packs.map((r) => [r.id, r]));
  for (const pool of baseline.pool_types) {
    const pack = packs.get(pool.default_rule_pack);
    assert.ok(pack, `missing rule pack ${pool.default_rule_pack} for pool ${pool.id}`);
    assert.equal(pack.status, "confirmed", `pool ${pool.id} (${pool.key}) is still unconfirmed`);
  }
  const unconfirmed = baseline.banners.filter((b) => packs.get(b.rule_pack)?.status !== "confirmed");
  assert.deepEqual(unconfirmed.map((b) => b.id), []);
});

test("special pool rule packs encode the official pity, featured and carry rules", () => {
  const expected = [
    ["beginner-resonator", 50, "no_featured", "none", null],
    ["beginner-choice", 80, "guaranteed_featured", "none", null],
    ["giveback-choice", 1, "guaranteed_featured", "none", null],
    ["new-voyage-resonator", 80, "guaranteed_featured", "group", "new-voyage-resonator"],
    ["new-voyage-weapon", 80, "guaranteed_featured", "group", "new-voyage-weapon"],
    ["reverb-resonator", 80, "coin_flip_with_guarantee", "group", "reverb-resonator"],
    ["reverb-weapon", 80, "guaranteed_featured", "group", "reverb-weapon"],
    ["anniversary-resonator", 80, "coin_flip_with_guarantee", "group", "featured-resonator"],
    ["anniversary-weapon", 80, "guaranteed_featured", "group", "featured-weapon"],
  ];
  for (const [id, hardPity, policy, mode, group] of expected) {
    const pack = baseline.rule_packs.find((r) => r.id === `${id}-2026`);
    assert.ok(pack, `missing rule pack ${id}-2026`);
    assert.equal(pack.status, "confirmed");
    assert.equal(pack.hard_pity, hardPity, id);
    assert.equal(pack.featured_policy, policy, id);
    assert.deepEqual(pack.carry, { mode, group }, id);
    assert.ok(pack.sources.length > 0, id);
  }
});

test("dedupe merges duplicate official/override banners with override precedence", () => {
  const merged = dedupeRawBanners([
    {
      poolType: 10,
      titleEn: "Rekindled Embers of Rage",
      kind: "resonator",
      start: "2026-12-22T10:00:00+08:00",
      upFive: ["Rebecca"],
      upFour: ["A"],
      sources: ["official-article-1"],
      rulePack: "featured-resonator-2026",
      verification: "confirmed",
    },
    {
      poolType: 10,
      titleEn: "Rekindled Embers of Rage",
      kind: "resonator",
      start: "2026-12-22T10:00:00+08:00",
      upFive: ["Rebecca"],
      upFour: ["B"],
      sources: ["manual-override-collab-rerun"],
      rulePack: "provisional-special",
      verification: "provisional",
    },
  ]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].upFour, ["A", "B"]);
  assert.equal(merged[0].rulePack, "provisional-special");
  assert.equal(merged[0].verification, "provisional");
  assert.deepEqual(merged[0].sources, ["official-article-1", "manual-override-collab-rerun"]);
});
