import path from "node:path";
import { readJson } from "./lib/http.mjs";
import { validateCatalog } from "./lib/validate.mjs";

const target = process.argv[2] || "catalog/baseline.json";

async function main() {
  const catalog = await readJson(path.resolve(target));
  const overrides = await readJson(path.resolve("tools/data-pipeline/overrides/overrides.json"));
  const result = validateCatalog(catalog, { gapAllowances: overrides.gapAllowances || [] });
  console.log(`catalog: ${target}`);
  console.log(`version: ${catalog.catalog_version || "(missing)"} (schema ${catalog.schema_version}, game ${catalog.game_version || "?"})`);
  console.log(`stats: ${JSON.stringify(result.stats)}`);
  if (result.warnings.length) {
    console.log(`warnings (${result.warnings.length}):`);
    for (const warning of result.warnings.slice(0, 10)) console.log(`  - ${warning}`);
  }
  if (result.gaps.length) {
    console.log(`coverage gaps (${result.gaps.length}):`);
    for (const gap of result.gaps) {
      console.log(`  - ${gap.region} pool ${gap.poolType} ${gap.from} -> ${gap.to} (${gap.days}d, ${gap.allowed ? "allowed" : "UNEXPLAINED"})`);
    }
  }
  if (!result.ok) {
    console.error(`validation FAILED (${result.errors.length} errors):`);
    for (const error of result.errors) console.error(`  - ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log("validation OK");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
