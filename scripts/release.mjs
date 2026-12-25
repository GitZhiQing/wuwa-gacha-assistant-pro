#!/usr/bin/env node
// Local release workflow: prepare versions/notes, validate, ship, wait and abort.
// Requires git and GitHub CLI (`gh auth login`) for ship/wait/abort.
// Keep this file dependency-free so CI can run `check` before `npm ci`.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION_FILES = [
  "package.json",
  "package-lock.json",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
  "src-tauri/tauri.conf.json",
  "src/lib/demo.ts",
];

export const NOTES_DIR = "docs/releases";
export const RELEASE_WORKFLOW = "release.yml";
export const REQUIRED_ASSETS = {
  license: "LICENSE",
  notice: "NOTICE.md",
};

const CHANGE_SECTIONS = ["新增", "改进", "修复", "数据更新", "升级说明"];
const INSTALL_SECTION = "安装与升级";
const ALLOWED_SECTIONS = [...CHANGE_SECTIONS, INSTALL_SECTION];
const DRAFT_MARKER = "<!-- release-notes-draft";

export class ReleaseError extends Error {}

export function parseVersionInput(input) {
  const raw = String(input ?? "").trim().replace(/^v/i, "");
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(raw)) {
    throw new ReleaseError(`版本号必须形如 0.2.0 或 v0.2.0（仅支持稳定版本 X.Y.Z），收到：${JSON.stringify(input)}`);
  }
  return raw;
}

export function parseReleaseTag(input) {
  const raw = String(input ?? "").trim();
  if (!raw.startsWith("v")) {
    throw new ReleaseError(`标签必须形如 vX.Y.Z，收到：${JSON.stringify(input)}`);
  }
  const version = parseVersionInput(raw.slice(1));
  return { tag: `v${version}`, version };
}

export function compareVersions(a, b) {
  const pa = parseVersionInput(a).split(".").map(Number);
  const pb = parseVersionInput(b).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

export function artifactNames(version) {
  const base = `wuwa-gacha-assistant-v${version}-windows-x64`;
  return {
    setup: `${base}-setup.exe`,
    portable: `${base}-portable.zip`,
    checksums: "SHA256SUMS.txt",
    license: REQUIRED_ASSETS.license,
    notice: REQUIRED_ASSETS.notice,
  };
}

export function releaseAssetNames(version) {
  const names = artifactNames(version);
  return [names.setup, names.portable, names.checksums, names.license, names.notice];
}

export function notesRelativePath(tag) {
  return `${NOTES_DIR}/${tag}.md`;
}

export function notesFilePath(tag, root = process.cwd()) {
  return path.join(root, NOTES_DIR, `${tag}.md`);
}

export function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function normalizeNewlines(text) {
  return String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

export function parseGitHubSlug(remoteUrl) {
  const raw = String(remoteUrl ?? "").trim().replace(/\.git$/i, "");
  const https = raw.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/?$/i);
  if (https) return `${https[1]}/${https[2]}`;
  const ssh = raw.match(/^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)\/([^/]+)\/?$/i);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  return null;
}

export function defaultRun(cmd, args, { cwd = process.cwd(), env = {} } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_PAGER: "cat",
      GIT_TERMINAL_PROMPT: "0",
      GH_PROMPT_DISABLED: "1",
      NO_COLOR: "1",
      ...env,
    },
    windowsHide: true,
  });
  if (result.error) {
    return { status: 1, stdout: "", stderr: String(result.error.message ?? result.error) };
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function runChecked(run, cmd, args, options = {}) {
  const result = run(cmd, args, options);
  if (result.status !== 0) {
    const output = `${result.stderr || ""}\n${result.stdout || ""}`.trim();
    const label = options.label || `${cmd} ${args.join(" ")}`;
    throw new ReleaseError(`${label} 失败\n${output}`);
  }
  return result;
}

function readText(root, relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function writeTextIfChanged(root, relativePath, next) {
  const target = path.join(root, relativePath);
  const previous = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (previous === next) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, next, "utf8");
  return true;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readCargoPackage(toml) {
  const start = toml.search(/^\[package\]\s*$/m);
  if (start < 0) throw new ReleaseError("src-tauri/Cargo.toml 缺少 [package] 段");
  const newline = toml.indexOf("\n", start);
  const bodyStart = newline < 0 ? toml.length : newline + 1;
  const rest = toml.slice(bodyStart);
  const nextSection = rest.search(/^\[/m);
  const bodyEnd = nextSection < 0 ? toml.length : bodyStart + nextSection;
  const body = toml.slice(bodyStart, bodyEnd);
  const name = body.match(/^name\s*=\s*"([^"]*)"/m)?.[1];
  const version = body.match(/^version\s*=\s*"([^"]*)"/m)?.[1];
  if (!name || !version) throw new ReleaseError("src-tauri/Cargo.toml 的 [package] 缺少 name 或 version");
  return { name, version, bodyStart, bodyEnd };
}

function replaceCargoPackageVersion(toml, version) {
  const { bodyStart, bodyEnd } = readCargoPackage(toml);
  const body = toml.slice(bodyStart, bodyEnd);
  const nextBody = body.replace(/^version\s*=\s*"([^"]*)"/m, () => `version = "${version}"`);
  return toml.slice(0, bodyStart) + nextBody + toml.slice(bodyEnd);
}

function lockBlocks(lockText) {
  return lockText.split(/(?=^\[\[package\]\]\s*$)/m);
}

function readCargoLockVersion(lockText, packageName) {
  const block = lockBlocks(lockText).find((item) =>
    new RegExp(`^name = "${escapeRegExp(packageName)}"$`, "m").test(item),
  );
  const version = block?.match(/^version = "([^"]*)"$/m)?.[1];
  if (!version) throw new ReleaseError(`src-tauri/Cargo.lock 中找不到根包 ${packageName}`);
  return version;
}

function replaceCargoLockVersion(lockText, packageName, version) {
  const nameLine = new RegExp(`^name = "${escapeRegExp(packageName)}"$`, "m");
  let found = false;
  const next = lockBlocks(lockText)
    .map((block) => {
      if (found || !nameLine.test(block)) return block;
      found = true;
      return block.replace(/^version = "[^"]*"$/m, () => `version = "${version}"`);
    })
    .join("");
  if (!found) throw new ReleaseError(`src-tauri/Cargo.lock 中找不到根包 ${packageName}`);
  return next;
}

function readDemoVersion(source) {
  const version = source.match(/appVersion:\s*"([^"]*)"/)?.[1];
  if (!version) throw new ReleaseError("src/lib/demo.ts 中找不到 appVersion");
  return version;
}

function replaceDemoVersion(source, version) {
  const matches = source.match(/appVersion:\s*"[^"]*"/g) || [];
  if (matches.length !== 1) {
    throw new ReleaseError(`src/lib/demo.ts 中应有且仅有一个 appVersion，实际找到 ${matches.length} 个`);
  }
  return source.replace(/appVersion:\s*"[^"]*"/, `appVersion: "${version}"`);
}

export function collectVersionEntries(root = process.cwd()) {
  const pkg = JSON.parse(readText(root, "package.json"));
  const packageLock = JSON.parse(readText(root, "package-lock.json"));
  const tauri = JSON.parse(readText(root, "src-tauri/tauri.conf.json"));
  const cargoToml = readText(root, "src-tauri/Cargo.toml");
  const cargo = readCargoPackage(cargoToml);
  const cargoLock = readText(root, "src-tauri/Cargo.lock");
  const demo = readText(root, "src/lib/demo.ts");

  return [
    { file: "package.json", field: "version", value: pkg.version },
    { file: "package-lock.json", field: "version", value: packageLock.version },
    { file: 'package-lock.json', field: 'packages[""].version', value: packageLock.packages?.[""]?.version },
    { file: "src-tauri/Cargo.toml", field: "[package].version", value: cargo.version },
    { file: "src-tauri/Cargo.lock", field: `package ${cargo.name}.version`, value: readCargoLockVersion(cargoLock, cargo.name) },
    { file: "src-tauri/tauri.conf.json", field: "version", value: tauri.version },
    { file: "src/lib/demo.ts", field: "appVersion", value: readDemoVersion(demo) },
  ];
}

export function bumpProjectVersions(root, version) {
  const changed = [];

  const pkgRel = "package.json";
  const pkg = JSON.parse(readText(root, pkgRel));
  pkg.version = version;
  if (writeTextIfChanged(root, pkgRel, `${JSON.stringify(pkg, null, 2)}\n`)) changed.push(pkgRel);

  const lockRel = "package-lock.json";
  const packageLock = JSON.parse(readText(root, lockRel));
  packageLock.version = version;
  if (!packageLock.packages?.[""]) throw new ReleaseError('package-lock.json 缺少 packages[""]');
  packageLock.packages[""].version = version;
  if (writeTextIfChanged(root, lockRel, `${JSON.stringify(packageLock, null, 2)}\n`)) changed.push(lockRel);

  const tauriRel = "src-tauri/tauri.conf.json";
  const tauri = JSON.parse(readText(root, tauriRel));
  tauri.version = version;
  if (writeTextIfChanged(root, tauriRel, `${JSON.stringify(tauri, null, 2)}\n`)) changed.push(tauriRel);

  const cargoTomlRel = "src-tauri/Cargo.toml";
  const cargoToml = readText(root, cargoTomlRel);
  const cargo = readCargoPackage(cargoToml);
  const nextCargoToml = replaceCargoPackageVersion(cargoToml, version);
  if (writeTextIfChanged(root, cargoTomlRel, nextCargoToml)) changed.push(cargoTomlRel);

  const cargoLockRel = "src-tauri/Cargo.lock";
  const cargoLock = readText(root, cargoLockRel);
  const nextCargoLock = replaceCargoLockVersion(cargoLock, cargo.name, version);
  if (writeTextIfChanged(root, cargoLockRel, nextCargoLock)) changed.push(cargoLockRel);

  const demoRel = "src/lib/demo.ts";
  const demo = readText(root, demoRel);
  const nextDemo = replaceDemoVersion(demo, version);
  if (writeTextIfChanged(root, demoRel, nextDemo)) changed.push(demoRel);

  return changed;
}

export function buildNotesTemplate({
  tag,
  version,
  date,
  previousTag = null,
  repoSlug = null,
  commits = "",
  diffStat = "",
}) {
  const names = artifactNames(version);
  const commitLines = normalizeNewlines(commits).trim() || "- （无提交记录）";
  const diffLines = normalizeNewlines(diffStat).trim() || "- （无上一版本可比较）";
  const previousLabel = previousTag || "无（首个版本）";
  const compareFooter =
    previousTag && repoSlug
      ? `**完整变更**：[${previousTag}...${tag}](https://github.com/${repoSlug}/compare/${previousTag}...${tag})`
      : "";

  const sanitize = (text) => text.replace(/-->/g, "->");
  const footer = compareFooter ? `\n\n${compareFooter}` : "";

  return `# ${tag}

> 发布日期：${date}

${DRAFT_MARKER}
请结合下面的 commit 记录与真实 diff 撰写面向玩家的发布说明，完成后删除本注释块。
要求：保留一句摘要、至少一个变更章节，并删除未使用的章节；不要直接粘贴 commit 列表。

上一个版本：${previousLabel}
包含提交：
${sanitize(commitLines)}

主要变更文件：
${sanitize(diffLines)}
-->

## 改进

## 修复

## 安装与升级

- 安装版 \`${names.setup}\`：双击安装，适合大多数玩家。
- 便携版 \`${names.portable}\`：解压后运行 \`鸣潮抽卡助手.exe\`，无需安装。
- 校验文件 \`${names.checksums}\`；覆盖安装或替换 exe 不会清除玩家数据。${footer}
`;
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function sectionHasContent(lines) {
  return lines.some((line) => line.trim().length > 0);
}

export function validateNotes(version, markdown) {
  const errors = [];
  const text = normalizeNewlines(markdown);
  const lines = text.split("\n");

  if (text.includes("<!--") || text.includes("-->")) {
    errors.push("仍有未清理的 HTML 注释（包括 release-notes-draft 草稿块）");
  }

  let cursor = 0;
  while (cursor < lines.length && lines[cursor].trim() === "") cursor += 1;
  const expectedHeading = `# v${version}`;
  if ((lines[cursor] || "").trim() !== expectedHeading) {
    errors.push(`第一行标题必须是 "${expectedHeading}"`);
  }
  cursor += 1;

  let firstSectionIndex = -1;
  for (let i = cursor; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      firstSectionIndex = i;
      break;
    }
    if (/^#\s+/.test(lines[i])) {
      errors.push(`不应出现额外的 H1 标题：${lines[i].trim()}`);
    }
  }
  const introEnd = firstSectionIndex < 0 ? lines.length : firstSectionIndex;
  const introLines = lines.slice(cursor, introEnd);

  let dateValue = null;
  const summaryLines = [];
  for (const line of introLines) {
    const dateMatch = line.trim().match(/^>\s*发布日期：(.+)$/);
    if (dateMatch) {
      dateValue = dateMatch[1].trim();
      continue;
    }
    if (line.trim().startsWith(">")) continue;
    if (line.trim()) summaryLines.push(line.trim());
  }
  if (!dateValue) {
    errors.push('缺少 "> 发布日期：YYYY-MM-DD"');
  } else if (!isValidDate(dateValue)) {
    errors.push(`发布日期不是有效日期：${dateValue}`);
  }
  if (summaryLines.length === 0) {
    errors.push("发布日期之后、第一个章节之前需要一段面向玩家的摘要");
  }

  if (firstSectionIndex < 0) {
    errors.push("至少需要一个变更章节（新增 / 改进 / 修复 / 数据更新 / 升级说明）");
  }

  const sections = [];
  let current = null;
  for (let i = firstSectionIndex < 0 ? lines.length : firstSectionIndex; i < lines.length; i += 1) {
    const line = lines[i];
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      current = { name: heading[1], lines: [] };
      sections.push(current);
      continue;
    }
    if (/^#\s+/.test(line)) {
      errors.push(`不应出现额外的 H1 标题：${line.trim()}`);
      continue;
    }
    if (current) current.lines.push(line);
  }

  const seen = new Set();
  for (const section of sections) {
    if (!ALLOWED_SECTIONS.includes(section.name)) {
      errors.push(`不支持的章节 "## ${section.name}"；允许：${ALLOWED_SECTIONS.join(" / ")}`);
    }
    if (seen.has(section.name)) {
      errors.push(`章节重复：## ${section.name}`);
    }
    seen.add(section.name);
    if (!sectionHasContent(section.lines)) {
      errors.push(`章节 "## ${section.name}" 没有内容；未使用的章节请删除`);
    }
  }

  const nonEmptyChanges = sections.filter(
    (section) => CHANGE_SECTIONS.includes(section.name) && sectionHasContent(section.lines),
  );
  if (nonEmptyChanges.length === 0) {
    errors.push("至少需要一个非空的变更章节（新增 / 改进 / 修复 / 数据更新 / 升级说明）");
  }

  const install = sections.find((section) => section.name === INSTALL_SECTION);
  if (!install) {
    errors.push(`缺少必需章节 "## ${INSTALL_SECTION}"`);
  } else {
    const installText = install.lines.join("\n");
    const names = artifactNames(version);
    for (const required of [names.setup, names.portable, names.checksums]) {
      if (!installText.includes(required)) {
        errors.push(`"## ${INSTALL_SECTION}" 缺少附件名 ${required}`);
      }
    }
  }

  if (/\bTODO\b|待填写|待补充|\bTBD\b/i.test(text)) {
    errors.push("仍有 TODO / 待填写 / 待补充 等占位内容");
  }

  return errors;
}

export function buildSampleNotes(version, {
  date = "2026-12-26",
  summary = "本次更新修复了当期卡池的默认展示问题。",
  sections = [["修复", "- 当期卡池默认展示首发卡池。"]],
} = {}) {
  const names = artifactNames(version);
  const body = sections.map(([name, content]) => `## ${name}\n\n${content}`).join("\n\n");
  return `# v${version}

> 发布日期：${date}

${summary}

${body}

## 安装与升级

- 安装版 \`${names.setup}\`：双击安装，适合大多数玩家。
- 便携版 \`${names.portable}\`：解压后运行 \`鸣潮抽卡助手.exe\`，无需安装。
- 校验文件 \`${names.checksums}\`；覆盖安装或替换 exe 不会清除玩家数据。
`;
}

export function checkRelease({ tag, root = process.cwd(), readFile = fs.readFileSync } = {}) {
  const parsed = parseReleaseTag(tag);
  const { version } = parsed;
  const errors = [];

  const entries = collectVersionEntries(root);
  for (const entry of entries) {
    if (entry.value !== version) {
      errors.push(`${entry.file} 的 ${entry.field} 是 ${JSON.stringify(entry.value)}，应为 ${version}`);
    }
  }

  const notesRel = notesRelativePath(parsed.tag);
  const notesAbs = notesFilePath(parsed.tag, root);
  let notes = null;
  try {
    notes = readFile(notesAbs, "utf8");
  } catch {
    errors.push(`缺少 Release Notes：${notesRel}（先运行 npm run release:prepare -- ${version}）`);
  }
  if (notes !== null) {
    for (const issue of validateNotes(version, notes)) {
      errors.push(`${notesRel}：${issue}`);
    }
  }

  return { ok: errors.length === 0, errors, ...parsed, notesRel, notes };
}

function localTags(run, root) {
  const result = run("git", ["tag", "--merged", "HEAD", "--list", "v*", "--sort=-v:refname"], { cwd: root });
  if (result.status !== 0) return [];
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function lastReleaseTag(run, root, excludeTag) {
  for (const candidate of localTags(run, root)) {
    try {
      const parsed = parseReleaseTag(candidate);
      if (parsed.tag !== excludeTag) return parsed.tag;
    } catch {
      // Ignore non-release tags such as v-notes.
    }
  }
  return null;
}

function gitOutput(run, root, args, fallback = "") {
  const result = run("git", args, { cwd: root });
  return result.status === 0 ? result.stdout.trimEnd() : fallback;
}

export function prepareRelease({
  version: versionInput,
  root = process.cwd(),
  run = defaultRun,
  today = localDateString(),
}) {
  const version = parseVersionInput(versionInput);
  const tag = `v${version}`;
  const entries = collectVersionEntries(root);
  const current = entries.find((entry) => entry.file === "package.json")?.value;
  if (!current) throw new ReleaseError("无法读取当前 package.json 版本");
  if (compareVersions(version, current) < 0) {
    throw new ReleaseError(`目标版本 ${version} 低于当前版本 ${current}`);
  }

  const existingTag = run("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`], { cwd: root });
  if (existingTag.status === 0) {
    throw new ReleaseError(
      `标签 ${tag} 已存在；若尚未正式发布，可先运行 npm run release:abort -- ${tag} 清理；否则请选择更高版本`,
    );
  }

  const changed = bumpProjectVersions(root, version);
  const notesRel = notesRelativePath(tag);
  const notesAbs = notesFilePath(tag, root);
  let createdNotes = false;

  if (!fs.existsSync(notesAbs)) {
    const previousTag = lastReleaseTag(run, root, tag);
    const range = previousTag ? `${previousTag}..HEAD` : "HEAD";
    const commits = gitOutput(run, root, ["log", "--no-merges", "--reverse", "--format=- %s (%h)", range], "");
    const diffStat = previousTag
      ? gitOutput(run, root, ["diff", "--stat", "--compact-summary", previousTag, "HEAD"], "")
      : "";
    const remote = gitOutput(run, root, ["remote", "get-url", "origin"], "");
    const repoSlug = parseGitHubSlug(remote);
    const template = buildNotesTemplate({
      tag,
      version,
      date: today,
      previousTag,
      repoSlug,
      commits,
      diffStat,
    });
    fs.mkdirSync(path.dirname(notesAbs), { recursive: true });
    fs.writeFileSync(notesAbs, template, "utf8");
    createdNotes = true;
  }

  return { version, tag, current, changed, notesRel, notesAbs, createdNotes };
}

export function parsePorcelainZ(output) {
  const tokens = String(output || "").split("\0").filter((token) => token.length > 0);
  const entries = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const status = token.slice(0, 2);
    const filePath = token.slice(3);
    entries.push({ status, path: filePath });
    if (/[RC]/.test(status)) i += 1; // Rename/copy: next NUL token is the original path.
  }
  return entries;
}

export function evaluateShipWorkspace({
  tag,
  dirtyPaths,
  head,
  originMain,
  notesTracked,
  originIsAncestor,
}) {
  const allowed = new Set([...VERSION_FILES, notesRelativePath(tag)]);
  const outside = dirtyPaths.filter((item) => !allowed.has(item));
  if (outside.length > 0) {
    return {
      ok: false,
      errors: [
        `工作区包含发版文件之外的改动：${outside.join(", ")}`,
        "请先提交、推送或清理这些改动，再执行发版",
      ],
    };
  }

  if (dirtyPaths.length > 0) {
    if (head !== originMain) {
      return {
        ok: false,
        errors: [
          "存在未提交的发版改动时，HEAD 必须与 origin/main 一致",
          "请先处理本地未推送的提交，再重新执行发版",
        ],
      };
    }
    return { ok: true, action: "commit", paths: [...dirtyPaths] };
  }

  if (!notesTracked) {
    return { ok: false, errors: ["工作区干净但 Release Notes 尚未纳入 Git；请提交后再发版"] };
  }
  if (!originIsAncestor) {
    return {
      ok: false,
      errors: ["当前分支不是 origin/main 的后代（可能落后或已分叉）；请先同步 main 再发版"],
    };
  }
  return {
    ok: true,
    action: "tag",
    pushMain: head !== originMain,
  };
}

export function verifyReleasePayload({ tag, release, expectedNotes, version }) {
  const errors = [];
  if (!release) return { ok: false, errors: ["Release 不存在"], url: null, assets: [] };
  if (release.tagName !== tag) errors.push(`Release 标签为 ${release.tagName}，应为 ${tag}`);
  if (release.name !== tag) errors.push(`Release 标题为 ${JSON.stringify(release.name)}，应为 ${tag}`);
  if (release.isDraft !== false) errors.push("Release 仍是 draft，尚未正式发布");
  if (release.isLatest !== true) errors.push("Release 尚未标记为 latest");
  if (normalizeNewlines(release.body).trimEnd() !== normalizeNewlines(expectedNotes).trimEnd()) {
    errors.push("Release 正文与仓库中的 Release Notes 不一致");
  }

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const byName = new Map(assets.map((asset) => [asset.name, asset]));
  for (const required of releaseAssetNames(version)) {
    const asset = byName.get(required);
    if (!asset) {
      errors.push(`缺少附件：${required}`);
      continue;
    }
    if (!(Number(asset.size) > 0)) errors.push(`附件为空：${required}`);
    if (asset.state && asset.state !== "uploaded") {
      errors.push(`附件尚未完成上传：${required}（state=${asset.state}）`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    url: release.url || null,
    assets: assets.map((asset) => ({
      name: asset.name,
      size: Number(asset.size) || 0,
      state: asset.state || "uploaded",
    })),
  };
}

function sleepDefault(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function ghReleaseView(run, root, tag) {
  const fields = "isDraft,name,tagName,body,assets,url,publishedAt";
  const result = run("gh", ["release", "view", tag, "--json", fields], { cwd: root });
  if (result.status === 0) {
    try {
      return { exists: true, release: JSON.parse(result.stdout) };
    } catch {
      throw new ReleaseError(`无法解析 gh release view 的输出：\n${result.stdout}`);
    }
  }
  const output = `${result.stdout}\n${result.stderr}`;
  if (/release not found|not found|Could not resolve to a Release/i.test(output)) {
    return { exists: false, release: null };
  }
  throw new ReleaseError(`读取 Release ${tag} 失败\n${output.trim()}`);
}

function ghLatestReleaseTag(run, root) {
  const result = run("gh", ["release", "list", "--limit", "100", "--json", "tagName,isLatest"], { cwd: root });
  if (result.status !== 0) return null;
  try {
    const releases = JSON.parse(result.stdout);
    if (!Array.isArray(releases)) return null;
    const latest = releases.find((release) => release && release.isLatest === true);
    return typeof latest?.tagName === "string" ? latest.tagName : null;
  } catch {
    return null;
  }
}

function remoteTagCommit(run, root, tag) {
  const result = run("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`], {
    cwd: root,
  });
  if (result.status !== 0) {
    throw new ReleaseError(`查询远端标签 ${tag} 失败\n${(result.stderr || result.stdout).trim()}`);
  }
  let direct = null;
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [sha, ref] = line.trim().split(/\s+/);
    if (ref === `refs/tags/${tag}^{}`) return sha;
    if (ref === `refs/tags/${tag}`) direct = sha;
  }
  return direct;
}

function localTagCommit(run, root, tag) {
  const result = run("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`], { cwd: root });
  return result.status === 0 ? result.stdout.trim() : null;
}

function parseJsonOutput(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new ReleaseError(`无法解析 ${label} 输出：\n${text}`);
  }
}

function findRunsForCommit(run, root, sha) {
  const args = [
    "run",
    "list",
    "--workflow",
    RELEASE_WORKFLOW,
    "--commit",
    sha,
    "--limit",
    "20",
    "--json",
    "databaseId,headSha,event,status,conclusion,url,createdAt,workflowName",
  ];
  const result = run("gh", args, { cwd: root });
  if (result.status !== 0) {
    throw new ReleaseError(`查询 GitHub Actions 运行记录失败\n${(result.stderr || result.stdout).trim()}`);
  }
  const runs = parseJsonOutput(result.stdout || "[]", "gh run list");
  return runs
    .filter((item) => item.headSha === sha && item.event === "push" && item.workflowName === "Release")
    .sort((a, b) => Number(b.databaseId) - Number(a.databaseId));
}

async function locateReleaseRun({ run, root, sha, log, pollIntervalMs, lookupTimeoutMs, sleep }) {
  const deadline = Date.now() + lookupTimeoutMs;
  let lastNotice = 0;
  while (true) {
    const matches = findRunsForCommit(run, root, sha);
    if (matches.length > 0) return matches[0];
    if (Date.now() >= deadline) {
      throw new ReleaseError(
        `等待标签提交 ${sha.slice(0, 12)} 的 Release 工作流启动超时；请检查仓库 Actions 是否启用或手动运行 gh run list --workflow ${RELEASE_WORKFLOW}`,
      );
    }
    if (Date.now() - lastNotice > 15000) {
      log("等待 GitHub Actions 启动 Release 工作流…");
      lastNotice = Date.now();
    }
    await sleep(pollIntervalMs);
  }
}

function jobsSummary(jobs) {
  if (!Array.isArray(jobs)) return "";
  return jobs
    .map((job) => `${job.name ?? job.id}: ${job.conclusion ?? job.status ?? "unknown"}`)
    .join("；");
}

async function waitForRunCompletion({
  run,
  root,
  runId,
  log,
  pollIntervalMs,
  timeoutMs,
  sleep,
  initial,
}) {
  const started = Date.now();
  let current = initial;
  let lastStatus = "";
  while (true) {
    if (lastStatus !== current.status) {
      log(`Release 工作流状态：${current.status}${current.url ? `（${current.url}）` : ""}`);
      lastStatus = current.status;
    }
    if (current.status === "completed") return current;
    if (Date.now() - started > timeoutMs) {
      throw new ReleaseError(
        `等待 Release 工作流完成超时（运行 ${runId}${current.url ? `，${current.url}` : ""}）`,
      );
    }
    await sleep(pollIntervalMs);
    const result = run("gh", ["run", "view", String(runId), "--json", "status,conclusion,url,jobs"], {
      cwd: root,
    });
    if (result.status !== 0) {
      throw new ReleaseError(`读取 Release 工作流状态失败\n${(result.stderr || result.stdout).trim()}`);
    }
    current = parseJsonOutput(result.stdout, "gh run view");
  }
}

export async function waitForTagRelease({
  tag: tagInput,
  root = process.cwd(),
  run = defaultRun,
  log = console.log,
  pollIntervalMs = 10000,
  lookupTimeoutMs = 90000,
  timeoutMs = 45 * 60 * 1000,
  releaseTimeoutMs = 60000,
  sleep = sleepDefault,
}) {
  const { tag, version } = parseReleaseTag(tagInput);
  const auth = run("gh", ["auth", "status"], { cwd: root });
  if (auth.status !== 0) {
    throw new ReleaseError(`gh 未登录或不可用\n${(auth.stderr || auth.stdout).trim()}`);
  }

  let sha = localTagCommit(run, root, tag);
  if (!sha) {
    run("git", ["fetch", "origin", "tag", tag], { cwd: root });
    sha = localTagCommit(run, root, tag);
  }
  if (!sha) throw new ReleaseError(`本地找不到标签 ${tag}，且无法从 origin 获取`);

  const located = await locateReleaseRun({
    run,
    root,
    sha,
    log,
    pollIntervalMs,
    lookupTimeoutMs,
    sleep,
  });
  const completed = await waitForRunCompletion({
    run,
    root,
    runId: located.databaseId,
    log,
    pollIntervalMs,
    timeoutMs,
    sleep,
    initial: located,
  });

  const runUrl = completed.url || located.url;
  if (completed.conclusion !== "success") {
    const failedJobs = jobsSummary(completed.jobs);
    throw new ReleaseError(
      `Release 工作流失败：${completed.conclusion ?? "unknown"}${runUrl ? `\n运行：${runUrl}` : ""}\n` +
        (failedJobs ? `Jobs：${failedJobs}\n` : "") +
        `可先排查失败 job，再运行 gh run rerun ${located.databaseId} --failed 并执行 npm run release:wait -- ${tag}`,
    );
  }

  const notesRel = notesRelativePath(tag);
  const notesFromTag = run("git", ["show", `${tag}:${notesRel}`], { cwd: root });
  const expectedNotes =
    notesFromTag.status === 0 ? notesFromTag.stdout : fs.readFileSync(notesFilePath(tag, root), "utf8");
  const deadline = Date.now() + releaseTimeoutMs;
  let lastErrors = ["Release 尚未可读取"];
  while (true) {
    const info = ghReleaseView(run, root, tag);
    if (info.exists) {
      const verified = verifyReleasePayload({
        tag,
        release: { ...info.release, isLatest: ghLatestReleaseTag(run, root) === tag },
        expectedNotes,
        version,
      });
      if (verified.ok) return { ...verified, tag, version, runUrl };
      lastErrors = verified.errors;
    } else {
      lastErrors = ["Release 尚未创建"];
    }
    if (Date.now() >= deadline) {
      throw new ReleaseError(`Release 校验未通过：\n- ${lastErrors.join("\n- ")}`);
    }
    await sleep(pollIntervalMs);
  }
}

export function shipRelease({
  tag: tagInput,
  root = process.cwd(),
  run = defaultRun,
  log = console.log,
  noWait = false,
  skipSelfTest = false,
  ...waitOptions
}) {
  const { tag, version } = parseReleaseTag(tagInput);
  const checked = checkRelease({ tag, root });
  if (!checked.ok) {
    throw new ReleaseError(`发布校验未通过：\n- ${checked.errors.join("\n- ")}`);
  }

  if (!skipSelfTest) {
    const testResult = run(process.execPath, ["--test", "scripts/release.test.mjs"], { cwd: root });
    if (testResult.status !== 0) {
      throw new ReleaseError(`发版脚本自测失败\n${(testResult.stderr || testResult.stdout).trim()}`);
    }
  }

  const auth = run("gh", ["auth", "status"], { cwd: root });
  if (auth.status !== 0) {
    throw new ReleaseError(`gh 未登录或不可用，请先执行 gh auth login\n${(auth.stderr || auth.stdout).trim()}`);
  }

  const remoteResult = runChecked(run, "git", ["remote", "get-url", "origin"], { cwd: root });
  const repoSlug = parseGitHubSlug(remoteResult.stdout);
  if (!repoSlug) {
    throw new ReleaseError(`origin 不是 GitHub 仓库地址：${remoteResult.stdout.trim()}`);
  }

  const branch = runChecked(run, "git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root }).stdout.trim();
  if (branch !== "main") {
    throw new ReleaseError(`发版必须在 main 分支执行，当前为 ${branch}`);
  }

  runChecked(run, "git", ["fetch", "origin", "main", "--tags", "--prune"], {
    cwd: root,
    label: "git fetch origin main --tags --prune",
  });

  const localTag = localTagCommit(run, root, tag);
  const remoteTag = remoteTagCommit(run, root, tag);
  if (localTag || remoteTag) {
    throw new ReleaseError(
      `标签 ${tag} 已存在（${localTag && remoteTag ? "本地与远端" : localTag ? "本地" : "远端"}）；已发布版本不能重复发版。` +
        `若确认尚未正式发布，可先运行 npm run release:abort -- ${tag}`,
    );
  }
  const existingRelease = ghReleaseView(run, root, tag);
  if (existingRelease.exists) {
    throw new ReleaseError(`GitHub 上已存在 ${tag} 的 Release，拒绝覆盖`);
  }

  const originMain = runChecked(run, "git", ["rev-parse", "refs/remotes/origin/main"], { cwd: root }).stdout.trim();
  const headBefore = runChecked(run, "git", ["rev-parse", "HEAD"], { cwd: root }).stdout.trim();
  const status = runChecked(
    run,
    "git",
    ["-c", "core.quotepath=false", "status", "--porcelain=v1", "-z", "--untracked-files=all"],
    { cwd: root },
  );
  const dirtyPaths = parsePorcelainZ(status.stdout).map((entry) => entry.path);
  const notesRel = notesRelativePath(tag);
  const lsFiles = run("git", ["ls-files", "--error-unmatch", "--", notesRel], { cwd: root });
  const notesTracked = lsFiles.status === 0;
  const ancestor = run("git", ["merge-base", "--is-ancestor", "origin/main", "HEAD"], { cwd: root });
  if (ancestor.status !== 0 && ancestor.status !== 1) {
    throw new ReleaseError(`判断 origin/main 与 HEAD 关系失败\n${(ancestor.stderr || ancestor.stdout).trim()}`);
  }

  const plan = evaluateShipWorkspace({
    tag,
    dirtyPaths,
    head: headBefore,
    originMain,
    notesTracked,
    originIsAncestor: ancestor.status === 0,
  });
  if (!plan.ok) {
    throw new ReleaseError(`发版预检未通过：\n- ${plan.errors.join("\n- ")}`);
  }

  if (plan.action === "commit") {
    if (!plan.paths.includes(notesRel) && !notesTracked) {
      throw new ReleaseError(`Release Notes 不在待提交列表中：${notesRel}`);
    }
    runChecked(run, "git", ["add", "--", ...plan.paths], { cwd: root });
    runChecked(run, "git", ["commit", "-m", `chore(release): ${tag}`], { cwd: root });
    log(`已提交发版变更：chore(release): ${tag}`);
  }

  const head = runChecked(run, "git", ["rev-parse", "HEAD"], { cwd: root }).stdout.trim();
  const incoming = run("git", ["log", "--oneline", "origin/main..HEAD"], { cwd: root });
  if (incoming.status === 0 && incoming.stdout.trim()) {
    log("本次将发布的提交：");
    for (const line of incoming.stdout.trim().split(/\r?\n/)) log(`  ${line}`);
  }

  runChecked(run, "git", ["tag", "-a", tag, "-m", tag], { cwd: root });
  log(`已创建本地标签 ${tag}`);

  if (head !== originMain) {
    runChecked(run, "git", ["push", "origin", "main"], { cwd: root });
    log("已推送 main");
  }
  runChecked(run, "git", ["push", "origin", `refs/tags/${tag}`], { cwd: root });
  log(`已推送标签 ${tag}，Release 工作流即将启动`);

  if (noWait) {
    return { ok: true, tag, version, head, waited: false };
  }

  const result = waitForTagRelease({ tag, root, run, log, ...waitOptions });
  return Promise.resolve(result).then((verified) => ({ ...verified, head, waited: true }));
}

export async function abortRelease({
  tag: tagInput,
  root = process.cwd(),
  run = defaultRun,
  log = console.log,
  pollIntervalMs = 5000,
  cancelTimeoutMs = 60000,
  sleep = sleepDefault,
}) {
  const { tag } = parseReleaseTag(tagInput);
  const auth = run("gh", ["auth", "status"], { cwd: root });
  if (auth.status !== 0) {
    throw new ReleaseError(`gh 未登录或不可用\n${(auth.stderr || auth.stdout).trim()}`);
  }

  let info = ghReleaseView(run, root, tag);
  if (info.exists && info.release.isDraft === false) {
    throw new ReleaseError(
      `Release ${tag} 已正式发布，禁止中止、删除或移动标签；如发现问题请发布新的补丁版本`,
    );
  }

  const localSha = localTagCommit(run, root, tag);
  const remoteSha = remoteTagCommit(run, root, tag);
  const sha = localSha || remoteSha;

  if (sha) {
    const activeRuns = findRunsForCommit(run, root, sha).filter((item) => item.status !== "completed");
    for (const active of activeRuns) {
      runChecked(run, "gh", ["run", "cancel", String(active.databaseId)], {
        cwd: root,
        label: `gh run cancel ${active.databaseId}`,
      });
      log(`已请求取消 Release 工作流运行 ${active.databaseId}`);
      const started = Date.now();
      while (true) {
        const view = run("gh", ["run", "view", String(active.databaseId), "--json", "status"], { cwd: root });
        if (view.status === 0 && parseJsonOutput(view.stdout, "gh run view").status === "completed") break;
        if (Date.now() - started >= cancelTimeoutMs) {
          throw new ReleaseError(`等待运行 ${active.databaseId} 取消超时；未删除标签，请稍后重试`);
        }
        await sleep(pollIntervalMs);
      }
    }
  }

  // Re-check after cancelling: never delete a release that raced to publication.
  info = ghReleaseView(run, root, tag);
  if (info.exists && info.release.isDraft === false) {
    throw new ReleaseError(`Release ${tag} 在校验期间已正式发布，禁止中止`);
  }

  if (info.exists) {
    runChecked(run, "gh", ["release", "delete", tag, "--yes"], { cwd: root });
    log("已删除 draft Release");
  }

  if (remoteSha) {
    runChecked(run, "git", ["push", "origin", `:refs/tags/${tag}`], { cwd: root });
    log(`已删除远端标签 ${tag}`);
  }
  if (localSha) {
    runChecked(run, "git", ["tag", "-d", tag], { cwd: root });
    log(`已删除本地标签 ${tag}`);
  }

  if (!info.exists && !localSha && !remoteSha) {
    log(`没有需要中止的标签或 Release：${tag}`);
  }
  log("中止完成：main 历史未被改写。修复并推送 main 后可重新执行 release:ship。");
  return { ok: true, tag, hadDraft: info.exists, hadTag: Boolean(localSha || remoteSha) };
}

function printErrors(title, errors) {
  console.error(title);
  for (const issue of errors) console.error(`- ${issue}`);
}

function usage() {
  return `用法：
  node scripts/release.mjs prepare <version>     更新版本号并生成 Release Notes 草稿
  node scripts/release.mjs check [vX.Y.Z]        校验版本号与 Release Notes（默认当前版本）
  node scripts/release.mjs ship vX.Y.Z [--no-wait]  预检、提交、打标签、推送并等待发布核验
  node scripts/release.mjs wait vX.Y.Z           等待已触发的工作流并核验 Release
  node scripts/release.mjs abort vX.Y.Z          仅中止尚未正式发布的标签/草稿

常用 npm 命令：
  npm run release:prepare -- 0.2.0
  npm run release:check -- v0.2.0
  npm run release:ship -- v0.2.0
  npm run release:wait -- v0.2.0
  npm run release:abort -- v0.2.0`;
}

export async function main(argv = process.argv.slice(2), root = process.cwd()) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(usage());
    return;
  }

  if (command === "prepare") {
    if (!rest[0]) throw new ReleaseError("缺少版本号，例如：npm run release:prepare -- 0.2.0");
    const result = prepareRelease({ version: rest[0], root });
    console.log(`版本：${result.current} → ${result.version}（标签 ${result.tag}）`);
    if (result.changed.length) console.log(`已更新：${result.changed.join(", ")}`);
    else console.log("版本文件已是目标版本，无需修改");
    console.log(result.createdNotes ? `已生成草稿：${result.notesRel}` : `已存在 Release Notes，未覆盖：${result.notesRel}`);
    console.log("下一步：结合 commit 历史与真实 diff 完成文档，删除草稿注释块；然后运行 npm run release:check -- " + result.tag);
    return;
  }

  if (command === "check") {
    let tag = rest[0];
    if (!tag) {
      const pkg = JSON.parse(readText(root, "package.json"));
      tag = `v${pkg.version}`;
    }
    const result = checkRelease({ tag, root });
    if (!result.ok) {
      printErrors(`Release 校验未通过（${tag}）：`, result.errors);
      process.exitCode = 1;
      return;
    }
    console.log(`Release 校验通过：${result.tag}`);
    return;
  }

  if (command === "ship") {
    const tag = rest.find((arg) => !arg.startsWith("--"));
    if (!tag) throw new ReleaseError("缺少标签，例如：npm run release:ship -- v0.2.0");
    const result = await shipRelease({
      tag,
      root,
      noWait: rest.includes("--no-wait"),
      log: (line) => console.log(line),
    });
    if (result.waited) {
      console.log(`Release 已发布并核验通过：${result.url}`);
      for (const asset of result.assets) console.log(`  - ${asset.name} (${asset.size} bytes)`);
    } else {
      console.log("已完成提交、打标签和推送（--no-wait）。稍后运行 npm run release:wait -- " + result.tag);
    }
    return;
  }

  if (command === "wait") {
    const tag = rest[0];
    if (!tag) throw new ReleaseError("缺少标签，例如：npm run release:wait -- v0.2.0");
    const result = await waitForTagRelease({ tag, root, log: (line) => console.log(line) });
    console.log(`Release 已发布并核验通过：${result.url}`);
    for (const asset of result.assets) console.log(`  - ${asset.name} (${asset.size} bytes)`);
    return;
  }

  if (command === "abort") {
    const tag = rest[0];
    if (!tag) throw new ReleaseError("缺少标签，例如：npm run release:abort -- v0.2.0");
    await abortRelease({ tag, root, log: (line) => console.log(line) });
    return;
  }

  throw new ReleaseError(`未知命令：${command}\n\n${usage()}`);
}

function isInvokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    const invoked = fs.realpathSync(process.argv[1]);
    const self = fs.realpathSync(fileURLToPath(import.meta.url));
    return process.platform === "win32" ? invoked.toLowerCase() === self.toLowerCase() : invoked === self;
  } catch {
    return false;
  }
}

if (isInvokedDirectly()) {
  main().catch((error) => {
    if (error instanceof ReleaseError) {
      console.error(`错误：${error.message}`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  });
}
