#!/usr/bin/env node
// Refreshes the bundled catalog + art snapshot from live sources and rebuilds the app.
// Usage:
//   node scripts/refresh-and-build.mjs            # debug exe, no installer bundle
//   node scripts/refresh-and-build.mjs --release  # release exe, no installer bundle
//   node scripts/refresh-and-build.mjs --release --no-bundle --target x86_64-pc-windows-msvc
// Extra flags are forwarded to `tauri build`; `--release` simply removes debug mode.
import { spawnSync } from "node:child_process";

function run(command, args) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

async function main() {
  // Delegate to the unified workflow so refresh, audit and data tests always run
  // before the desktop build.
  run(process.execPath, ["scripts/update-data.mjs", "--build", ...process.argv.slice(2)]);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
