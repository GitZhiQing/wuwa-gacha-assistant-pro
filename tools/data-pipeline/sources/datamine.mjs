import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const REPO_URL = "https://github.com/Arikatsu/WutheringWaves_Data.git";
const CACHE_ROOT = path.resolve(".cache/wwdata");

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function ensureSparseCheckout(ref) {
  const dir = path.join(CACHE_ROOT, `ref-${ref}`);
  const gitDir = path.join(dir, ".git");
  if (!fs.existsSync(gitDir)) {
    fs.mkdirSync(CACHE_ROOT, { recursive: true });
    execFileSync("git", ["clone", "--depth", "1", "--branch", ref, "--filter=blob:none", "--sparse", REPO_URL, dir], {
      stdio: "ignore",
      timeout: 180000,
    });
  }
  execFileSync(
    "git",
    ["sparse-checkout", "set", "Textmaps/en/multi_text", "Textmaps/zh-Hans/multi_text"],
    { cwd: dir, stdio: "ignore", timeout: 180000 },
  );
  return dir;
}

/**
 * Datamined textmaps are used only at build time to cross-check Chinese banner titles.
 * The raw game data is never bundled or redistributed.
 */
export async function loadDatamine(version = "4.0") {
  const ref = /^\d+\.\d+$/.test(version) ? version : version.split(".").slice(0, 2).join(".");
  const dir = ensureSparseCheckout(ref);
  const en = JSON.parse(
    fs.readFileSync(path.join(dir, "Textmaps/en/multi_text/MultiText.json"), "utf8"),
  );
  const zh = JSON.parse(
    fs.readFileSync(path.join(dir, "Textmaps/zh-Hans/multi_text/MultiText.json"), "utf8"),
  );
  const zhById = new Map();
  for (const entry of zh) {
    if (entry && typeof entry.Id === "string" && typeof entry.Content === "string") {
      zhById.set(entry.Id, entry.Content);
    }
  }
  const titleZh = new Map();
  for (const entry of en) {
    if (!entry || typeof entry.Id !== "string" || typeof entry.Content !== "string") continue;
    if (entry.Content.length > 90) continue;
    const zhText = zhById.get(entry.Id);
    if (!zhText || zhText.length > 90) continue;
    const key = normalize(entry.Content);
    if (!key) continue;
    if (entry.Id.startsWith("AdvertisingCharacter_")) {
      titleZh.set(key, zhText);
    } else if (!titleZh.has(key)) {
      titleZh.set(key, zhText);
    }
  }
  return {
    ref,
    titleZh,
    normalize,
    source: {
      id: "datamine-textmap",
      kind: "community-cross-check",
      url: `https://github.com/Arikatsu/WutheringWaves_Data/tree/${ref}`,
      retrieved_at: new Date().toISOString(),
    },
  };
}
