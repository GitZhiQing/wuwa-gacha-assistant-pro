#!/usr/bin/env node
// One-command data update workflow for a new game version:
//   refresh -> offline/online audit -> data pipeline tests -> optional desktop build
//
// Usage:
//   npm run data:update                     # refresh + offline audit + data tests
//   npm run data:update -- --online         # also compare against official Bilibili posts
//   npm run data:update -- --build          # then build debug exe (no installer)
//   npm run data:update -- --release        # then build release exe
//   npm run data:update -- --skip-refresh   # audit/tests only (uses current snapshot)
//   npm run data:update -- --skip-tests
// Extra unknown flags are forwarded to `tauri build` when building.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function shellQuote(value) {
  const text = String(value);
  return /[\s"]/.test(text) ? `"${text.replace(/"/g, '\\"')}"` : text;
}

function run(label, command, args) {
  console.log(`
━━ ${label} ━━
$ ${command} ${args.join(" ")}`);
  // On Windows use one command string through the shell so .cmd shims (npx)
  // work without Node's DEP0190 warning about passing args with shell: true.
  const result =
    process.platform === "win32"
      ? spawnSync([command, ...args].map(shellQuote).join(" "), { stdio: "inherit", shell: true })
      : spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) {
    console.error(`
✗ step failed: ${label}`);
    process.exit(result.status ?? 1);
  }
}

const input = process.argv.slice(2);
const passthrough = [];
let online = false;
let build = false;
let release = false;
let skipRefresh = false;
let skipTests = false;
for (const arg of input) {
  if (arg === "--online") online = true;
  else if (arg === "--build") build = true;
  else if (arg === "--release") {
    release = true;
    build = true;
  } else if (arg === "--skip-refresh") skipRefresh = true;
  else if (arg === "--skip-tests") skipTests = true;
  else passthrough.push(arg);
}

if (!skipRefresh) {
  run("1/4 refresh catalog + assets", process.execPath, ["tools/data-pipeline/refresh.mjs"]);
} else {
  console.log("→ skipping refresh (--skip-refresh)");
}

run("2/4 catalog audit", process.execPath, [
  "tools/data-pipeline/audit.mjs",
  ...(online ? ["--online"] : []),
]);

if (!skipTests) {
  const testDir = path.resolve("tools/data-pipeline/tests");
  const testFiles = fs
    .readdirSync(testDir)
    .filter((name) => name.endsWith(".test.mjs"))
    .sort()
    .map((name) => path.join("tools/data-pipeline/tests", name));
  run("3/4 data pipeline tests", process.execPath, ["--test", ...testFiles]);
} else {
  console.log("→ skipping data tests (--skip-tests)");
}

if (build) {
  const tauriArgs = ["tauri", "build", ...(release ? [] : ["--debug"])];
  if (passthrough.length) tauriArgs.push(...passthrough);
  else tauriArgs.push("--no-bundle");
  run("4/4 desktop build", "npx", tauriArgs);
} else {
  console.log("\n✓ data update complete (desktop build skipped; pass --build or --release to build)");
}
