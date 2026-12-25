import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const baseline = JSON.parse(fs.readFileSync(path.join(root, "catalog/baseline.json"), "utf8"));
const builtinCatalog = JSON.parse(
  fs.readFileSync(path.join(root, "src-tauri/resources/builtin/catalog.json"), "utf8"),
);
const snapshotCatalog = JSON.parse(fs.readFileSync(path.join(root, "data/snapshot/catalog.json"), "utf8"));
const assetsRoot = path.join(root, "src-tauri/resources/builtin/assets");
const manifest = JSON.parse(fs.readFileSync(path.join(assetsRoot, "manifest.json"), "utf8"));
const credits = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/resources/builtin/credits.json"), "utf8"));

test("bundled, baseline and snapshot catalogs are identical", () => {
  assert.deepEqual(builtinCatalog, baseline);
  assert.deepEqual(snapshotCatalog, baseline);
  assert.equal(baseline.schema_version, 2);
  assert.ok(baseline.game_version);
});

test("current 4.0 banners are present in both regions with Chinese titles", () => {
  const required = [
    ["夜沉猩红", "沉溺猩红夜色", 1213],
    ["纵使星光于无穷远", "纵使星光于无穷远", 1209],
    ["飞星自春天启航", "飞星自春天启航", 1210],
    ["梦 行于月畔", "梦 行于月畔", 1511],
  ];
  for (const region of ["cn", "global"]) {
    const regionBanners = baseline.banners.filter((b) => b.region === region);
    for (const [, zhTitle, resourceId] of required) {
      const found = regionBanners.find(
        (b) => b.title["zh-Hans"] === zhTitle && b.featured_five_star_ids.includes(resourceId),
      );
      assert.ok(found, `missing ${region} banner ${zhTitle}`);
      assert.equal(found.title["zh-Hans"], zhTitle);
    }
  }
  const zh = baseline.resources.find((r) => r.id === 1213);
  assert.equal(zh.name["zh-Hans"], "安娜");
  assert.equal(zh.name.en, "Anna");
});

test("CN debut banners omitted by EN notices are restored from official CN dynamics", () => {
  const cases = [
    ["身赴三途", 1212, "2026-09-10", "千般渡"],
    ["但愿长圆如此夜", 1311, "2026-09-30", "玉阙玄华"],
    ["余心所向九死未悔", 1312, "2026-10-22", "沉冥"],
    ["盛放于昨日梦土的花朵", 1512, "2026-11-12", "安魂"],
  ];
  for (const region of ["cn", "global"]) {
    for (const [title, resourceId, date, weaponTitle] of cases) {
      const banner = baseline.banners.find(
        (b) =>
          b.region === region &&
          b.pool_type === 1 &&
          b.title["zh-Hans"] === title &&
          b.starts_at.startsWith(date),
      );
      assert.ok(banner, `missing ${region} banner ${title}`);
      assert.deepEqual(banner.featured_five_star_ids, [resourceId]);
      assert.equal(banner.featured_four_star_ids.length, 3);
      assert.equal(banner.rule_pack, "featured-resonator-2026");
      assert.equal(banner.verification, "confirmed");
      if (title === "但愿长圆如此夜" || title === "盛放于昨日梦土的花朵") {
        assert.ok(banner.starts_at.endsWith("T04:00:00+08:00"), `version-launch banner must start at 04:00: ${banner.starts_at}`);
      }
      const weapon = baseline.banners.find(
        (b) =>
          b.region === region &&
          b.pool_type === 2 &&
          b.title["zh-Hans"] === weaponTitle &&
          b.starts_at.startsWith(date),
      );
      assert.ok(weapon, `missing ${region} weapon banner ${weaponTitle}`);
      assert.equal(weapon.title.en, baseline.resources.find((r) => r.id === weapon.featured_five_star_ids[0]).name.en);
      assert.equal(weapon.featured_four_star_ids.length, 3);
      assert.equal(weapon.rule_pack, "featured-weapon-2026");
    }
  }
});

test("bundled art covers every resource and recent banners within byte budgets", () => {
  const bySubject = new Map();
  for (const asset of manifest.assets) {
    const key = `${asset.subject.type}:${asset.subject.id}:${asset.role}`;
    bySubject.set(key, asset);
    assert.ok(asset.variants.length >= 1, `${asset.id} has no variants`);
    for (const variant of asset.variants) {
      const file = path.join(assetsRoot, variant.path);
      assert.ok(fs.existsSync(file), `missing bundled file ${variant.path}`);
      const stat = fs.statSync(file);
      assert.equal(stat.size, variant.bytes, `byte size mismatch for ${variant.path}`);
      const limit =
        asset.role === "portrait" ? 260 * 1024 : asset.role === "key_visual" ? 650 * 1024 : 48 * 1024;
      assert.ok(stat.size <= limit, `${asset.id} exceeds budget: ${stat.size} > ${limit}`);
      assert.ok(variant.width > 0 && variant.height > 0);
      if (asset.role === "avatar" || asset.role === "weapon_icon") {
        assert.ok(variant.width >= 256 && variant.height >= 256, `${asset.id} downscaled to ${variant.width}x${variant.height}`);
      }
      if (asset.role === "key_visual") {
        assert.ok(variant.width >= 1600 && variant.height >= 900, `${asset.id} key visual too small: ${variant.width}x${variant.height}`);
      }
    }
  }

  for (const resource of baseline.resources) {
    if (resource.kind === "resonator") {
      assert.ok(bySubject.has(`resonator:${resource.id}:avatar`), `missing avatar for ${resource.id}`);
      assert.ok(bySubject.has(`resonator:${resource.id}:portrait`), `missing portrait for ${resource.id}`);
    } else {
      assert.ok(bySubject.has(`weapon:${resource.id}:weapon_icon`), `missing icon for ${resource.id}`);
    }
  }

  // Every banner (including historical and standard pools) must have a bundled cover.
  const missingVisual = baseline.banners.filter((b) => !bySubject.has(`banner:${b.id}:key_visual`));
  assert.deepEqual(missingVisual.map((b) => b.id), []);
  assert.equal(manifest.assets.filter((a) => a.role === "key_visual").length, baseline.banners.length);
  assert.ok(manifest.assets.length >= baseline.resources.length + 300);
});

test("credits list all build-time sources and removal channel", () => {
  const ids = credits.sources.map((s) => s.id);
  for (const expected of ["official-announcements", "official-bilibili-dynamic", "nanoka", "datamine", "manual", "bwiki", "gamekee"]) {
    assert.ok(ids.includes(expected), `credits missing ${expected}`);
  }
  assert.ok(credits.copyright.includes("库洛游戏"));
  assert.ok(credits.removal.length > 10);
  assert.ok(credits.updated_at);
});


test("wiki-sourced Simplified Chinese banner visuals resolve to known banners and are credited", () => {
  const overrides = JSON.parse(
    fs.readFileSync(path.join(root, "tools/data-pipeline/overrides/overrides.json"), "utf8"),
  );
  const mapping = overrides.wikiBannerImages ?? {};
  assert.ok(Object.keys(mapping).length >= 15);
  const titles = new Set(baseline.banners.map((b) => b.title["zh-Hans"]));
  let covered = 0;
  for (const [title, entry] of Object.entries(mapping)) {
    assert.ok(titles.has(title), `wiki banner image title is not used by any banner: ${title}`);
    assert.ok(fs.existsSync(path.join(root, "tools/data-pipeline", entry.file)), `missing ${entry.file}`);
    assert.ok(["BWiki", "GameKee"].includes(entry.source), `unexpected wiki source ${entry.source}`);
    assert.ok(entry.page.startsWith("https://"));
    covered += baseline.banners.filter((b) => b.title["zh-Hans"] === title).length;
  }
  assert.ok(covered >= 44, `wiki CN visuals should cover at least 44 banner entries, got ${covered}`);
  const ids = credits.sources.map((s) => s.id);
  assert.ok(ids.includes("bwiki") && ids.includes("gamekee"));
  const assets = manifest.assets.filter((a) => a.role === "key_visual" && /Wiki/.test(a.source?.name ?? ""));
  assert.ok(assets.length <= covered);
});

test("official Bilibili dynamics provide Simplified Chinese visuals for every non-standard banner", () => {
  const report = JSON.parse(fs.readFileSync(path.join(root, "data/snapshot/report.json"), "utf8"));
  const bili = report.bilibili_cn_visuals;
  assert.ok(bili, "missing bilibili_cn_visuals report");
  assert.ok(bili.titles_total >= 75, `expected >=75 unique titles, got ${bili.titles_total}`);
  assert.equal(bili.matched_titles, bili.titles_total, `unmatched: ${bili.unmatched_titles.join(", ")}`);
  assert.deepEqual(bili.unmatched_titles, []);
  assert.equal(bili.errors.length, 0);
  const biliAssets = manifest.assets.filter(
    (a) => a.role === "key_visual" && /Bilibili/.test(a.source?.name ?? ""),
  );
  assert.equal(biliAssets.length, bili.entries_covered);
  assert.ok(biliAssets.length >= 300, `expected Bilibili visuals to cover >=300 banners, got ${biliAssets.length}`);
  assert.ok(biliAssets.every((a) => /^https:\/\/t\.bilibili\.com\/\d+/.test(a.source?.url ?? "")));
  const standardAssets = manifest.assets.filter(
    (a) => a.role === "key_visual" && /Standard Banner/.test(a.source?.name ?? ""),
  );
  assert.equal(standardAssets.length, 4);
  const cnAssets = manifest.assets.filter(
    (a) =>
      a.role === "key_visual" &&
      /Bilibili|Official CN Banner|Official Standard Banner/.test(a.source?.name ?? ""),
  );
  assert.equal(cnAssets.length, baseline.banners.length);
});

test("Lumi resolves to the 4-star 1504 and never Qingxiao 1413", () => {
  const lumi = baseline.resources.find((r) => r.name.en === "Lumi");
  assert.ok(lumi);
  assert.equal(lumi.id, 1504);
  assert.equal(lumi.rarity, 4);
  const badRows = baseline.banners.filter((b) => b.featured_four_star_ids.includes(1413));
  assert.equal(badRows.length, 0);
  const current = baseline.banners.find((b) => b.id === "cn-night-drowned-in-crimson-2026-12-22");
  assert.ok(current);
  assert.ok(current.featured_four_star_ids.includes(1504));
  assert.ok(current.featured_four_star_ids.every((id) => baseline.resources.find((r) => r.id === id)?.rarity === 4));
});

test("all non-standard banners have non-English Chinese titles and 4-star lists", () => {
  for (const banner of baseline.banners) {
    if ([3, 4].includes(banner.pool_type)) continue;
    assert.ok(banner.title["zh-Hans"], `missing zh title ${banner.id}`);
    assert.notEqual(banner.title["zh-Hans"], banner.title.en, `English fallback ${banner.id}`);
    assert.ok(banner.featured_four_star_ids.length > 0, `missing 4-star list ${banner.id}`);
  }
  assert.equal(baseline.pool_types.length, 15);
});

test("recovered history includes 1.2 and 3.2 phase I banners, anniversary pools and no coverage gaps", () => {
  const zhezhi = baseline.banners.find((b) => b.region === "cn" && b.title.en === "Chromatic Prose");
  assert.ok(zhezhi, "1.2 Zhezhi banner should be recovered");
  assert.equal(zhezhi.title["zh-Hans"], "赋彩作长吟");
  const anniversary = baseline.banners.filter((b) => [14, 15].includes(b.pool_type));
  assert.equal(anniversary.length, 8);
  for (const region of ["cn", "global"]) {
    for (const [title, resourceId, poolType] of [
      ["符文烁醒之刻", 1412, 1],
      ["倦客不知身近远", 1411, 1],
      ["昭日译注", 21040066, 2],
      ["裁竹", 21020066, 2],
    ]) {
      const banner = baseline.banners.find(
        (b) =>
          b.region === region &&
          b.pool_type === poolType &&
          b.title["zh-Hans"] === title &&
          b.starts_at === "2026-03-19T04:00:00+08:00",
      );
      assert.ok(banner, `missing ${region} 3.2 phase I banner ${title}`);
      assert.deepEqual(banner.featured_five_star_ids, [resourceId]);
      assert.equal(banner.featured_four_star_ids.length, 3);
      assert.equal(banner.ends_at, "2026-04-09T10:00:00+08:00");
    }
  }
  const report = JSON.parse(fs.readFileSync(path.join(root, "data/snapshot/report.json"), "utf8"));
  assert.equal(report.missing_zh_titles.length, 0);
  assert.equal(report.unresolved_five.length, 0);
  assert.equal(report.unresolved_four.length, 0);
  assert.equal(report.unmatched_official_articles.length, 0);
  assert.deepEqual(report.validation.gaps, []);
});


test("full 1.0–4.0 audit restores missing banners, CN launch times and corrected titles", () => {
  const cn = baseline.banners.filter((b) => b.region === "cn");
  assert.equal(baseline.banners.length, 400);
  assert.equal(cn.filter((b) => ![3, 4].includes(b.pool_type)).length, 198);

  const find = (pool, title, start) =>
    cn.find(
      (b) =>
        b.pool_type === pool &&
        b.title["zh-Hans"] === title &&
        b.starts_at === start,
    );

  // 1.0 launch phases (missing from the EN notice feed).
  assert.ok(find(1, "夜将寒色去", "2024-05-23T10:00:00+08:00"));
  assert.ok(find(2, "苍鳞千嶂", "2024-05-23T10:00:00+08:00"));
  assert.ok(find(1, "惊霆雨时节", "2024-06-06T10:00:00+08:00"));
  const earlyWeapon = find(2, "掣傀之手", "2024-06-06T10:00:00+08:00");
  assert.ok(earlyWeapon);
  assert.equal(earlyWeapon.ends_at, "2024-06-26T12:00:00+08:00");

  // Version-launch start times use the official CN maintenance clock.
  assert.equal(cn.find((b) => b.version === "1.1" && b.pool_type === 1).starts_at, "2024-06-28T06:00:00+08:00");
  assert.equal(cn.find((b) => b.version === "1.2" && b.pool_type === 1).starts_at, "2024-08-15T06:00:00+08:00");
  assert.equal(cn.find((b) => b.version === "2.0" && b.pool_type === 1).starts_at, "2025-01-02T04:00:00+08:00");
  assert.equal(cn.find((b) => b.version === "3.5" && b.pool_type === 1).starts_at, "2026-07-10T04:00:00+08:00");
  assert.equal(cn.find((b) => b.version === "3.7" && b.pool_type === 1).starts_at, "2026-09-30T04:00:00+08:00");

  // Rerun weapon banners that the EN notices omitted.
  for (const [title, start] of [
    ["琼枝冰绡", "2025-01-02T04:00:00+08:00"],
    ["时和岁稔", "2025-01-23T10:00:00+08:00"],
    ["林间的咏叹调", "2025-12-25T04:00:00+08:00"],
    ["万物持存的注释", "2026-01-15T10:00:00+08:00"],
    ["驭冕铸雷之权", "2026-01-15T10:00:00+08:00"],
  ]) {
    assert.ok(find(2, title, start), `missing restored weapon rerun ${title} ${start}`);
  }

  // Official CN titles (some older rows previously fell back to character names).
  const rid = (name) => baseline.resources.find((r) => r.name["zh-Hans"] === name).id;
  assert.ok(cn.some((b) => b.title["zh-Hans"] === "炽羽策阵星" && b.featured_five_star_ids.includes(rid("长离"))));
  assert.ok(cn.some((b) => b.title["zh-Hans"] === "赋彩作长吟" && b.featured_five_star_ids.includes(rid("折枝"))));
  assert.ok(cn.some((b) => b.title["zh-Hans"] === "夜将寒色去" && b.featured_five_star_ids.includes(rid("忌炎"))));
  assert.ok(cn.some((b) => b.title["zh-Hans"] === "忆旅回响" && b.pool_type === 12));
  assert.ok(cn.some((b) => b.title["zh-Hans"] === "回响铸忆" && b.pool_type === 13));

  // 3.8 memory/reverb pools restored.
  const reverb = find(12, "忆旅回响Ⅱ", "2026-11-12T04:00:00+08:00");
  assert.ok(reverb);
  assert.deepEqual(
    reverb.featured_five_star_ids.map((id) => baseline.resources.find((r) => r.id === id).name["zh-Hans"]).sort(),
    ["布兰特", "椿", "洛可可", "菲比"].sort(),
  );
  const reverbWeapon = find(13, "回响铸忆Ⅱ", "2026-11-12T04:00:00+08:00");
  assert.ok(reverbWeapon);
  assert.equal(reverbWeapon.featured_five_star_ids.length, 4);

  // 4.0 collab reruns use their own 4-star lists rather than inheriting 3.4's.
  const lucy = cn.find((b) => b.id === "cn-dreaming-upon-the-moon-2026-12-22");
  assert.deepEqual(
    lucy.featured_four_star_ids.map((id) => baseline.resources.find((r) => r.id === id).name["zh-Hans"]).sort(),
    ["灯灯", "炽霞", "莫特斐"].sort(),
  );

  const report = JSON.parse(fs.readFileSync(path.join(root, "data/snapshot/report.json"), "utf8"));
  assert.equal(report.bilibili_cn_visuals.titles_total, 90);
  assert.equal(report.bilibili_cn_visuals.matched_titles, 90);
  assert.equal(report.bilibili_cn_visuals.entries_covered, 396);
  assert.deepEqual(report.validation.gaps, []);
});

test("banners are tagged with game version for codex filtering", () => {
  const versions = new Set(baseline.banners.map((b) => b.version));
  for (const expected of ["1.1", "1.2", "2.0", "3.2", "3.8", "4.0", "常驻"]) {
    assert.ok(versions.has(expected), `missing version tag ${expected}`);
  }
  const current = baseline.banners.find((b) => b.id === "cn-night-drowned-in-crimson-2026-12-22");
  assert.equal(current.version, "4.0");
  const standard = baseline.banners.find((b) => b.id === "cn-standard-resonator-2026");
  assert.equal(standard.version, "常驻");
  for (const banner of baseline.banners) {
    if ([3, 4].includes(banner.pool_type)) assert.equal(banner.version, "常驻");
    else assert.match(banner.version, /^\d+\.\d+$/);
  }
});
