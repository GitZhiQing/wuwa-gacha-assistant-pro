#!/usr/bin/env node
// Catalog & asset audit for future game updates.
//
// Offline checks (default): catalog consistency, validation gates, version tags and
// CN maintenance start boundaries, char/weapon phase balance, Bilibili visual coverage,
// asset budgets, and override integrity.
//
// Online audit (`--online`): fetches the official 鸣潮 Bilibili account's public
// "唤取" dynamics, parses individual banner announcements and reports any banner
// missing from the catalog or with diverging title / 4-star lists.

import fs from "node:fs";
import path from "node:path";
import { readJson } from "./lib/http.mjs";
import { validateCatalog } from "./lib/validate.mjs";
import { comparePostsToCatalog, fetchOfficialBannerPosts } from "./lib/bilibili-audit.mjs";

const root = process.cwd();
const args = new Set(process.argv.slice(2));
const errors = [];
const warnings = [];
const info = [];
const fail = (message) => errors.push(message);
const readJsonFile = async (relative) => readJson(path.resolve(root, relative));

function parseMinutes(value) {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return null;
  return Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5]);
}

function releaseTable(releases) {
  return Object.entries(releases || {})
    .map(([version, iso]) => ({ version, iso, date: String(iso).slice(0, 10) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function expectedVersion(date, releases) {
  let picked = "1.0";
  for (const release of releases) {
    if (release.date <= date) picked = release.version;
    else break;
  }
  return picked;
}

async function auditOffline() {
  const baseline = await readJsonFile("catalog/baseline.json");
  const bundled = await readJsonFile("src-tauri/resources/builtin/catalog.json");
  const snapshot = await readJsonFile("data/snapshot/catalog.json");
  const report = await readJsonFile("data/snapshot/report.json");
  const manifest = await readJsonFile("src-tauri/resources/builtin/assets/manifest.json");
  const assetsReport = await readJsonFile("data/snapshot/assets-report.json");
  const credits = await readJsonFile("src-tauri/resources/builtin/credits.json");
  const overrides = await readJsonFile("tools/data-pipeline/overrides/overrides.json");

  if (JSON.stringify(baseline) !== JSON.stringify(bundled)) {
    fail("catalog/baseline.json and bundled catalog.json differ");
  }
  if (JSON.stringify(baseline) !== JSON.stringify(snapshot)) {
    fail("catalog/baseline.json and data/snapshot/catalog.json differ");
  }

  const validation = validateCatalog(baseline, { gapAllowances: overrides.gapAllowances || [] });
  if (!validation.ok) {
    for (const error of validation.errors.slice(0, 30)) fail(`validation: ${error}`);
  }
  info.push(
    `catalog ${baseline.catalog_version} (game ${baseline.game_version || "?"}) · ` +
      `${validation.stats.banners} banners · ${validation.stats.resources} resources · ` +
      `${baseline.pool_types?.length ?? 0} pool types`,
  );
  const allowedGaps = (validation.gaps || []).filter((g) => g.allowed);
  const unexplainedGaps = (validation.gaps || []).filter((g) => !g.allowed);
  if (unexplainedGaps.length) fail(`${unexplainedGaps.length} unexplained coverage gap(s)`);
  info.push(`coverage gaps: ${allowedGaps.length} allowed, ${unexplainedGaps.length} unexplained`);

  if ((report.missing_zh_titles || []).length) fail(`missing_zh_titles: ${report.missing_zh_titles.join(", ")}`);
  if ((report.unresolved_five || []).length) fail(`unresolved 5-star names: ${report.unresolved_five.length}`);
  if ((report.unresolved_four || []).length) fail(`unresolved 4-star names: ${report.unresolved_four.length}`);
  if ((report.unmatched_official_articles || []).length) {
    warnings.push(`unmatched official articles: ${report.unmatched_official_articles.length}`);
  }

  // ---- Bilibili visual coverage ----
  const nonStandard = baseline.banners.filter((b) => ![3, 4].includes(b.pool_type));
  const bili = report.bilibili_cn_visuals;
  if (!bili || bili.error) {
    fail(`Bilibili CN visuals missing/failed: ${bili?.error || "no report"}`);
  } else {
    if (bili.matched_titles !== bili.titles_total || (bili.unmatched_titles || []).length) {
      fail(
        `Bilibili visual titles unmatched (${bili.matched_titles}/${bili.titles_total}): ` +
          (bili.unmatched_titles || []).join(", "),
      );
    }
    if (bili.entries_covered !== nonStandard.length) {
      fail(`Bilibili visual coverage ${bili.entries_covered} != non-standard banners ${nonStandard.length}`);
    }
    if ((bili.errors || []).length) fail(`Bilibili visual errors: ${bili.errors.length}`);
    info.push(
      `Bilibili visuals: ${bili.matched_titles}/${bili.titles_total} titles · ${bili.entries_covered} non-standard entries`,
    );
  }

  // ---- Version timeline / launch starts ----
  const releases = releaseTable(report.version_releases);
  if (!releases.length) {
    fail("report.version_releases missing (run data refresh)");
  } else {
    let wrongVersion = 0;
    let wrongStart = 0;
    for (const banner of baseline.banners) {
      if ([3, 4].includes(banner.pool_type)) continue;
      const date = String(banner.starts_at).slice(0, 10);
      const expected = expectedVersion(date, releases);
      if (banner.version !== expected) {
        wrongVersion++;
        if (wrongVersion <= 10) {
          fail(`version tag ${banner.id}: ${banner.version} (expected ${expected} for ${date})`);
        }
      }
      const release = releases.find((r) => r.date === date);
      if (release && banner.starts_at !== release.iso) {
        wrongStart++;
        if (wrongStart <= 10) {
          fail(
            `version-launch start ${banner.id}: ${banner.starts_at} (expected ${release.iso} for ${release.version})`,
          );
        }
      }
    }
    info.push(`version releases: ${releases.length} · wrong version tags: ${wrongVersion} · wrong launch starts: ${wrongStart}`);
  }

  // ---- Phase balance (char-side vs weapon-side banners starting together) ----
  const charPools = new Set([1, 10, 12, 14]);
  const weaponPools = new Set([2, 11, 13, 15]);
  for (const region of ["cn", "global"]) {
    const groups = new Map();
    for (const banner of baseline.banners) {
      if (banner.region !== region || [3, 4].includes(banner.pool_type)) continue;
      const key = banner.starts_at;
      if (!groups.has(key)) groups.set(key, { chars: [], weapons: [] });
      if (charPools.has(banner.pool_type)) groups.get(key).chars.push(banner);
      if (weaponPools.has(banner.pool_type)) groups.get(key).weapons.push(banner);
    }
    for (const [start, group] of [...groups.entries()].sort()) {
      if (group.chars.length !== group.weapons.length) {
        fail(
          `phase ${region} ${start}: ${group.chars.length} character banner(s) vs ${group.weapons.length} weapon banner(s)`,
        );
      }
    }
  }
  info.push("phase balance: character/weapon counts balanced per start time");

  // ---- Assets ----
  const bySubject = new Map();
  for (const asset of manifest.assets) {
    bySubject.set(`${asset.subject.type}:${asset.subject.id}:${asset.role}`, asset);
  }
  const keyVisuals = manifest.assets.filter((a) => a.role === "key_visual");
  if (keyVisuals.length !== baseline.banners.length) {
    fail(`manifest key visuals ${keyVisuals.length} != catalog banners ${baseline.banners.length}`);
  }
  if ((assetsReport.generated_fallback_covers || []).length) {
    fail(`generated fallback covers present: ${assetsReport.generated_fallback_covers.length}`);
  }
  let missingFiles = 0;
  let badDims = 0;
  let oversized = 0;
  const pathBytes = new Map();
  const sharedPaths = new Set();
  for (const asset of manifest.assets) {
    for (const variant of asset.variants || []) {
      const file = path.resolve(root, "src-tauri/resources/builtin/assets", variant.path);
      if (!fs.existsSync(file)) {
        missingFiles++;
        if (missingFiles <= 5) fail(`missing bundled asset file: ${variant.path}`);
        continue;
      }
      pathBytes.set(variant.path, fs.statSync(file).size);
      if (asset.role === "key_visual") {
        sharedPaths.add(variant.path);
        if (variant.width < 1600 || variant.height < 900) badDims++;
        if (variant.bytes > 650 * 1024) oversized++;
      }
    }
  }
  const totalBytes = [...pathBytes.values()].reduce((sum, bytes) => sum + bytes, 0);
  if (missingFiles) fail(`${missingFiles} bundled asset file(s) missing`);
  if (badDims) fail(`${badDims} key visual(s) below 1600×900`);
  if (oversized) fail(`${oversized} key visual(s) above 650 KB budget`);
  const standardAssets = keyVisuals.filter((a) => /Standard Banner/.test(a.source?.name || "")).length;
  const biliAssets = keyVisuals.filter((a) => /Bilibili/.test(a.source?.name || "")).length;
  info.push(
    `assets: ${manifest.assets.length} entries · key visuals ${keyVisuals.length} (Bilibili ${biliAssets}, standard ${standardAssets}, unique key visual files ${sharedPaths.size}) · ` +
      `${pathBytes.size} image files / ${(totalBytes / 1024 / 1024).toFixed(2)} MB on disk`,
  );

  // ---- Credits ----
  const creditIds = new Set((credits.sources || []).map((s) => s.id));
  for (const expected of ["official-announcements", "official-bilibili-dynamic", "official-cn-announcements", "nanoka", "bwiki", "gamekee"]) {
    if (!creditIds.has(expected)) fail(`credits missing source '${expected}'`);
  }

  // ---- Overrides integrity ----
  const resById = new Map(baseline.resources.map((r) => [r.id, r]));
  const normalizeName = (v) => String(v ?? "").replace(/\s+/g, "");
  const resourceByName = new Map();
  for (const resource of baseline.resources) {
    for (const name of [resource.name["zh-Hans"], resource.name.en, ...(resource.aliases || [])]) {
      if (name && !resourceByName.has(normalizeName(name))) {
        resourceByName.set(normalizeName(name), resource.id);
      }
    }
  }
  const cnBanners = baseline.banners.filter((b) => b.region === "cn");
  for (const entry of overrides.banners || []) {
    const expectedIds = new Set();
    let unresolved = false;
    for (const name of entry.upFive || []) {
      const id = resourceByName.get(normalizeName(name));
      if (id === undefined) unresolved = true;
      else expectedIds.add(id);
    }
    if (unresolved) {
      fail(`override banner has unresolved UP name(s): ${entry.titleZh || entry.titleEn} (${(entry.upFive || []).join(", ")})`);
      continue;
    }
    const found = cnBanners.some((banner) => {
      if (banner.pool_type !== entry.poolType || banner.starts_at !== entry.start) return false;
      const ids = new Set(banner.featured_five_star_ids);
      if (ids.size !== expectedIds.size) return false;
      return [...expectedIds].every((id) => ids.has(id));
    });
    if (!found) {
      fail(`override banner not emitted in catalog: pool ${entry.poolType} ${entry.start} ${entry.titleZh || entry.titleEn}`);
    }
  }
  for (const [title, entry] of Object.entries(overrides.wikiBannerImages || {})) {
    if (!baseline.banners.some((b) => b.title["zh-Hans"] === title)) {
      fail(`wikiBannerImages title not present in catalog: ${title}`);
    }
    if (!fs.existsSync(path.resolve(root, "tools/data-pipeline", entry.file))) {
      fail(`wikiBannerImages file missing: ${entry.file}`);
    }
  }
  for (const [poolType, file] of Object.entries(overrides.bannerImageFiles || {})) {
    if (!fs.existsSync(path.resolve(root, "tools/data-pipeline", file))) {
      fail(`bannerImageFiles[${poolType}] missing: ${file}`);
    }
  }
  const bannerEnTitles = new Set(baseline.banners.map((b) => b.title.en));
  for (const key of Object.keys(overrides.bannerTitleZh || {})) {
    if (!bannerEnTitles.has(key)) {
      warnings.push(`bannerTitleZh key not used by any banner: ${key}`);
    }
  }
  info.push(`overrides: ${(overrides.banners || []).length} manual banners · ${Object.keys(overrides.bannerTitleZh || {}).length} title overrides`);
}

async function auditOnline() {
  console.log("→ fetching official Bilibili banner posts (online audit)…");
  let result;
  try {
    result = await fetchOfficialBannerPosts({
      onProgress: ({ page, rawCount, posts }) => {
        if (page % 5 === 0) console.log(`  page ${page} · scanned ${rawCount} posts · parsed ${posts} banner posts`);
      },
    });
  } catch (error) {
    fail(`online Bilibili audit failed: ${error.message}`);
    return;
  }
  const baseline = await readJsonFile("catalog/baseline.json");
  const comparison = comparePostsToCatalog(result.posts, baseline);
  info.push(
    `online audit: ${result.posts.length} individual banner posts parsed from ${result.rawCount} posts · matched ${comparison.matched}`,
  );
  for (const post of comparison.missingPosts) {
    fail(
      `online: banner missing from catalog: [${post.title || post.five[0]}] pool ${post.pool} ` +
        `${post.kind === "version" ? `${post.version}版本更新后` : `${post.start.y}-${String(post.start.mo).padStart(2, "0")}-${String(post.start.da).padStart(2, "0")} ${post.start.h}:${String(post.start.mi).padStart(2, "0")}`} ` +
        `-> ${post.end.y}-${String(post.end.mo).padStart(2, "0")}-${String(post.end.da).padStart(2, "0")} ${post.end.h}:${String(post.end.mi).padStart(2, "0")} · ` +
        `5★: ${post.five.join("/")} · 4★: ${post.four.join("/") || "—"}`,
    );
  }
  for (const diff of comparison.titleDiffs) {
    fail(`online: title mismatch ${diff.bannerId} (${diff.start}): catalog "${diff.catalog}" vs Bilibili "${diff.bilibili}"`);
  }
  for (const diff of comparison.fourDiffs) {
    fail(
      `online: 4★ mismatch ${diff.bannerId} (${diff.title}): catalog [${diff.catalog.join(", ")}] vs Bilibili [${diff.bilibili.join(", ")}]`,
    );
  }
}

async function main() {
  console.log("→ offline catalog audit…");
  await auditOffline();
  if (args.has("--online")) await auditOnline();
  for (const line of info) console.log(`  · ${line}`);
  for (const warning of warnings) console.log(`  warn: ${warning}`);
  if (errors.length) {
    console.error(`audit FAILED (${errors.length} issue(s)):`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log("audit OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
