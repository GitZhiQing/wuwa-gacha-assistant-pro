import fs from "node:fs/promises";
import path from "node:path";
import { writeJson, readJson } from "./lib/http.mjs";
import { loadNanoka } from "./sources/nanoka.mjs";
import { loadOfficial } from "./sources/official.mjs";
import { loadDatamine } from "./sources/datamine.mjs";
import { loadCnTitles } from "./sources/cn-titles.mjs";
import { loadBilibiliBannerImages } from "./sources/bilibili.mjs";
import { buildCatalog } from "./lib/build-catalog.mjs";

const args = new Set(process.argv.slice(2));

async function main() {
  console.log("→ loading Nanoka game data…");
  const nanoka = await loadNanoka();
  console.log(`  version=${nanoka.version} hotfix=${nanoka.hotfix || "-"} resources=${nanoka.resources.length}`);

  console.log("→ loading official Chinese banner titles and version dates…");
  let cnTitles;
  try {
    cnTitles = await loadCnTitles();
    console.log(
      `  official zh title mappings=${cnTitles.byKey.size}, version maintenance dates=${cnTitles.versionStarts?.size ?? 0}`,
    );
  } catch (error) {
    console.log(`  CN titles unavailable, falling back to overrides/datamine: ${error.message}`);
    cnTitles = { titleFor: () => null, byKey: new Map(), versionStarts: new Map(), source: null };
  }

  console.log("→ loading official banner articles…");
  const official = await loadOfficial({ versionStarts: cnTitles.versionStarts });
  console.log(`  menu=${official.menu.length} parsed banners=${official.rawBanners.length} errors=${official.errors.length}`);

  console.log("→ loading Chinese title cross-check…");
  let datamine = { titleZh: new Map(), normalize: (v) => String(v).toLowerCase(), source: { id: "datamine-textmap", kind: "community-cross-check", url: "https://github.com/Arikatsu/WutheringWaves_Data", retrieved_at: new Date().toISOString() } };
  try {
    datamine = await loadDatamine(nanoka.version);
    console.log(`  banner title mappings=${datamine.titleZh.size}`);
  } catch (error) {
    console.log(`  datamine unavailable, falling back to overrides/English titles: ${error.message}`);
  }

  const overrides = await readJson(path.resolve("tools/data-pipeline/overrides/overrides.json"));
  console.log("→ merging catalog…");
  const result = buildCatalog({ nanoka, official, datamine, overrides, cnTitles });
  const { catalog, bannerImageUrls, validation, errors, warnings, report } = result;

  console.log("→ validation:", validation.ok && !errors.length ? "OK" : "FAILED");
  if (validation.errors.length) for (const e of validation.errors) console.log("  ERROR:", e);
  if (errors.length) for (const e of errors) console.log("  ERROR:", e);
  if (validation.warnings.length) for (const w of validation.warnings.slice(0, 10)) console.log("  warn:", w);
  if (report.missing_zh_titles.length) console.log("  missing zh titles:", report.missing_zh_titles.length, report.missing_zh_titles.slice(0, 8));
  console.log("  stats:", JSON.stringify(validation.stats));
  if (validation.gaps.length) console.log("  gaps:", JSON.stringify(validation.gaps.slice(0, 6)));

  const willBuildAssets = !args.has("--no-assets") && validation.ok && !errors.length;
  let cnBannerImages = new Map();
  let bilibiliReport = null;
  if (willBuildAssets && !args.has("--no-cn-art")) {
    console.log("→ loading official Bilibili CN banner visuals…");
    try {
      const bili = await loadBilibiliBannerImages({ catalog, overrides });
      cnBannerImages = bili.imagesByBannerId;
      bilibiliReport = bili.report;
      console.log(
        `  titles matched=${bili.report.matched_titles}/${bili.report.titles_total}, entries=${bili.report.entries_covered}, errors=${bili.report.errors.length}`,
      );
      if (bili.report.unmatched_titles.length) {
        console.log(`  unmatched titles (${bili.report.unmatched_titles.length}):`, bili.report.unmatched_titles.slice(0, 12));
      }
    } catch (error) {
      console.log(`  Bilibili CN visuals unavailable, falling back to Wiki/official art: ${error.message}`);
      bilibiliReport = { error: error.message };
    }
  }
  report.bilibili_cn_visuals = bilibiliReport;
  report.version_releases = Object.fromEntries(
    [...(cnTitles.versionStarts || new Map()).entries()].sort((a, b) =>
      String(a[1]).localeCompare(String(b[1])),
    ),
  );

  if (!args.has("--dry-run")) {
    await writeJson(path.resolve("catalog/baseline.json"), catalog);
    await writeJson(path.resolve("src-tauri/resources/builtin/catalog.json"), catalog);
    await writeJson(path.resolve("data/snapshot/catalog.json"), catalog);
    await writeJson(path.resolve("data/snapshot/report.json"), report);
    await fs.mkdir(path.resolve("data/snapshot"), { recursive: true });
    console.log("→ wrote catalog/baseline.json, src-tauri/resources/builtin/catalog.json, data/snapshot/*");
  }

  if (!validation.ok || errors.length) process.exitCode = 1;

  if (willBuildAssets) {
    const { buildAssets } = await import("./lib/build-assets.mjs");
    await buildAssets({ nanoka, official, overrides, catalog, bannerImageUrls, cnBannerImages });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
