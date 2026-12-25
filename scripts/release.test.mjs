import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import {
  ReleaseError,
  abortRelease,
  artifactNames,
  buildNotesTemplate,
  buildSampleNotes,
  bumpProjectVersions,
  checkRelease,
  collectVersionEntries,
  compareVersions,
  defaultRun,
  evaluateShipWorkspace,
  notesRelativePath,
  parseGitHubSlug,
  parsePorcelainZ,
  parseReleaseTag,
  parseVersionInput,
  prepareRelease,
  shipRelease,
  validateNotes,
  verifyReleasePayload,
  waitForTagRelease,
} from "./release.mjs";

function write(root, relativePath, content) {
  const target = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

function createFixture(t, version = "0.1.0") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wuwa-release-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  write(
    root,
    "package.json",
    `${JSON.stringify(
      {
        name: "wuwa-gacha-assistant-pro",
        private: true,
        version,
        type: "module",
        scripts: {},
      },
      null,
      2,
    )}\n`,
  );
  write(
    root,
    "package-lock.json",
    `${JSON.stringify(
      {
        name: "wuwa-gacha-assistant-pro",
        version,
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": {
            name: "wuwa-gacha-assistant-pro",
            version,
            license: "MIT",
          },
        },
      },
      null,
      2,
    )}\n`,
  );
  write(
    root,
    "src-tauri/tauri.conf.json",
    `${JSON.stringify(
      {
        productName: "鸣潮抽卡助手",
        version,
        identifier: "com.wuwa.gacha-assistant",
      },
      null,
      2,
    )}\n`,
  );
  write(
    root,
    "src-tauri/Cargo.toml",
    `[package]
name = "wuwa-gacha-assistant-pro"
version = "${version}"
edition = "2021"

[lib]
name = "wuwa_gacha_assistant_lib"
`,
  );
  write(
    root,
    "src-tauri/Cargo.lock",
    `version = 4

[[package]]
name = "serde"
version = "1.0.0"

[[package]]
name = "wuwa-gacha-assistant-pro"
version = "${version}"
dependencies = [
 "serde",
]
`,
  );
  write(
    root,
    "src/lib/demo.ts",
    `export function isDemoMode(): boolean {\n  return true;\n}\n\nfunction bootstrap() {\n  return {\n    appVersion: "${version}",\n  };\n}\n`,
  );
  fs.mkdirSync(path.join(root, "docs/releases"), { recursive: true });
  return root;
}

function ok(stdout = "") {
  return { status: 0, stdout, stderr: "" };
}

function fail(stderr = "failed", status = 1) {
  return { status, stdout: "", stderr };
}

function prepareFakeRun({ tags = [], previousTag = "v0.1.0", hasOrigin = true } = {}) {
  return (cmd, args) => {
    if (cmd !== "git") throw new Error(`unexpected command: ${cmd} ${args.join(" ")}`);
    if (args[0] === "rev-parse" && args[2]?.startsWith("refs/tags/")) return fail();
    if (args[0] === "tag" && args[1] === "--merged") return ok(tags.join("\n"));
    if (args[0] === "log") return ok("- feat: 添加新功能 (abc1234)\n- fix: 修复问题 (def5678)");
    if (args[0] === "diff") {
      return ok(" src/example.ts | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)");
    }
    if (args[0] === "remote" && args[1] === "get-url") {
      return hasOrigin ? ok("https://github.com/GitZhiQing/wuwa-gacha-assistant-pro.git\n") : fail();
    }
    if (args[0] === "tag" && args[1] === "--list") return ok(tags.join("\n"));
    return fail(`unhandled git ${args.join(" ")}`);
  };
}

test("version and tag parsing accepts stable semver only", () => {
  assert.equal(parseVersionInput("0.2.0"), "0.2.0");
  assert.equal(parseVersionInput("v0.2.0"), "0.2.0");
  assert.deepEqual(parseReleaseTag("v1.2.3"), { tag: "v1.2.3", version: "1.2.3" });
  assert.throws(() => parseVersionInput("0.2"), ReleaseError);
  assert.throws(() => parseVersionInput("0.2.0-beta.1"), ReleaseError);
  assert.throws(() => parseReleaseTag("1.2.3"), ReleaseError);
  assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("0.2.0", "0.10.0"), -1);
});

test("GitHub remote parsing supports https and ssh", () => {
  assert.equal(
    parseGitHubSlug("https://github.com/GitZhiQing/wuwa-gacha-assistant-pro.git"),
    "GitZhiQing/wuwa-gacha-assistant-pro",
  );
  assert.equal(
    parseGitHubSlug("git@github.com:GitZhiQing/wuwa-gacha-assistant-pro.git"),
    "GitZhiQing/wuwa-gacha-assistant-pro",
  );
  assert.equal(parseGitHubSlug("https://example.com/not-github/repo"), null);
});

test("bumpProjectVersions updates all six version locations only", (t) => {
  const root = createFixture(t, "0.1.0");
  const changed = bumpProjectVersions(root, "0.2.0");
  assert.deepEqual(changed.sort(), [
    "package-lock.json",
    "package.json",
    "src-tauri/Cargo.lock",
    "src-tauri/Cargo.toml",
    "src-tauri/tauri.conf.json",
    "src/lib/demo.ts",
  ]);
  const entries = collectVersionEntries(root);
  assert.equal(entries.length, 7);
  assert.ok(entries.every((entry) => entry.value === "0.2.0"));

  const cargoLock = fs.readFileSync(path.join(root, "src-tauri/Cargo.lock"), "utf8");
  assert.match(cargoLock, /name = "serde"\nversion = "1\.0\.0"/);
  assert.match(cargoLock, /name = "wuwa-gacha-assistant-pro"\nversion = "0\.2\.0"/);
});

test("sample notes satisfy the release notes standard", () => {
  const notes = buildSampleNotes("0.2.0");
  assert.deepEqual(validateNotes("0.2.0", notes), []);
  assert.deepEqual(validateNotes("0.2.0", notes.replace(/\n/g, "\r\n")), []);
});

test("validateNotes rejects draft markers, missing summary, empty sections and wrong artifacts", () => {
  const valid = buildSampleNotes("0.2.0");

  assert.ok(
    validateNotes("0.2.0", `${valid}\n<!-- release-notes-draft\n...\n-->\n`).some((item) => item.includes("HTML 注释")),
  );
  assert.ok(
    validateNotes("0.2.0", valid.replace("本次更新修复了当期卡池的默认展示问题。\n\n", "")).some((item) =>
      item.includes("摘要"),
    ),
  );
  assert.ok(
    validateNotes("0.2.0", valid.replace("## 修复\n\n- 当期卡池默认展示首发卡池。", "## 修复\n\n")).some((item) =>
      item.includes("没有内容"),
    ),
  );
  assert.ok(
    validateNotes("0.2.0", valid.replace("## 安装与升级", "## 安装方式")).some((item) => item.includes("安装与升级")),
  );
  assert.ok(
    validateNotes("0.2.0", valid.replaceAll(artifactNames("0.2.0").portable, "portable.zip")).some((item) =>
      item.includes(artifactNames("0.2.0").portable),
    ),
  );
  assert.ok(
    validateNotes("0.2.0", valid.replace("> 发布日期：2026-12-26", "> 发布日期：2026-02-30")).some((item) =>
      item.includes("有效日期"),
    ),
  );
  assert.ok(validateNotes("0.2.0", `${valid}\nTODO\n`).some((item) => item.includes("占位")));
  assert.ok(validateNotes("0.2.0", valid.replace("## 修复", "## 杂项")).some((item) => item.includes("不支持的章节")));
  assert.ok(validateNotes("0.2.1", valid).some((item) => item.includes("# v0.2.1")));
});

test("checkRelease validates version consistency and notes together", (t) => {
  const root = createFixture(t, "0.1.0");
  const notes = buildSampleNotes("0.1.0");
  write(root, "docs/releases/v0.1.0.md", notes);

  const okResult = checkRelease({ tag: "v0.1.0", root });
  assert.equal(okResult.ok, true, okResult.errors.join("\n"));

  const missingNotes = checkRelease({ tag: "v0.2.0", root });
  assert.equal(missingNotes.ok, false);
  assert.ok(missingNotes.errors.some((item) => item.includes("package.json")));
  assert.ok(missingNotes.errors.some((item) => item.includes("缺少 Release Notes")));
});

test("prepareRelease bumps versions and generates a commit-backed draft", (t) => {
  const root = createFixture(t, "0.1.0");
  const result = prepareRelease({
    version: "0.2.0",
    root,
    run: prepareFakeRun({ tags: ["v0.1.0"] }),
    today: "2026-12-26",
  });

  assert.equal(result.tag, "v0.2.0");
  assert.equal(result.createdNotes, true);
  assert.ok(result.changed.includes("package.json"));
  assert.equal(collectVersionEntries(root).every((entry) => entry.value === "0.2.0"), true);

  const notes = fs.readFileSync(path.join(root, notesRelativePath("v0.2.0")), "utf8");
  assert.match(notes, /^# v0\.2\.0/);
  assert.match(notes, /> 发布日期：2026-12-26/);
  assert.match(notes, /<!-- release-notes-draft/);
  assert.match(notes, /上一个版本：v0\.1\.0/);
  assert.match(notes, /feat: 添加新功能 \(abc1234\)/);
  assert.match(notes, /src\/example\.ts \| 4 \+\+--/);
  assert.match(notes, /compare\/v0\.1\.0\.\.\.v0\.2\.0/);
  assert.match(notes, new RegExp(artifactNames("0.2.0").setup.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));

  assert.equal(checkRelease({ tag: "v0.2.0", root }).ok, false);

  fs.writeFileSync(path.join(root, notesRelativePath("v0.2.0")), buildSampleNotes("0.2.0"), "utf8");
  assert.equal(checkRelease({ tag: "v0.2.0", root }).ok, true);
});

test("prepareRelease allows the current version for the first release and never overwrites notes", (t) => {
  const root = createFixture(t, "0.1.0");
  const first = prepareRelease({
    version: "v0.1.0",
    root,
    run: prepareFakeRun({ tags: [] }),
    today: "2026-12-26",
  });
  assert.equal(first.version, "0.1.0");
  assert.equal(first.createdNotes, true);
  assert.deepEqual(first.changed, []);

  const notesPath = path.join(root, notesRelativePath("v0.1.0"));
  fs.writeFileSync(notesPath, "custom notes", "utf8");
  const second = prepareRelease({
    version: "0.1.0",
    root,
    run: prepareFakeRun({ tags: [] }),
  });
  assert.equal(second.createdNotes, false);
  assert.equal(fs.readFileSync(notesPath, "utf8"), "custom notes");
});

test("prepareRelease rejects lower versions and existing tags", (t) => {
  const root = createFixture(t, "0.2.0");
  assert.throws(
    () => prepareRelease({ version: "0.1.9", root, run: prepareFakeRun() }),
    /低于当前版本/,
  );

  const existingTagRun = (cmd, args) => {
    if (cmd === "git" && args[0] === "rev-parse" && args.includes("refs/tags/v0.3.0")) return ok("tag-object");
    return prepareFakeRun()(cmd, args);
  };
  assert.throws(() => prepareRelease({ version: "0.3.0", root, run: existingTagRun }), /已存在/);
});

test("buildNotesTemplate omits compare link for the first release", () => {
  const notes = buildNotesTemplate({
    tag: "v0.1.0",
    version: "0.1.0",
    date: "2026-12-26",
    previousTag: null,
    repoSlug: "GitZhiQing/wuwa-gacha-assistant-pro",
    commits: "- feat: init (abc1234)",
  });
  assert.doesNotMatch(notes, /compare\//);
  assert.match(notes, /上一个版本：无（首个版本）/);
});

test("porcelain status parsing handles untracked and rename entries", () => {
  const entries = parsePorcelainZ(
    " M package.json\0?? docs/releases/v0.2.0.md\0R  src/new.ts\0src/old.ts\0",
  );
  assert.deepEqual(entries, [
    { status: " M", path: "package.json" },
    { status: "??", path: "docs/releases/v0.2.0.md" },
    { status: "R ", path: "src/new.ts" },
  ]);
});

test("ship workspace rules allow only release files and pick commit or tag", () => {
  const tag = "v0.2.0";
  const allowedDirty = ["package.json", "src/lib/demo.ts", notesRelativePath(tag)];

  const commitPlan = evaluateShipWorkspace({
    tag,
    dirtyPaths: allowedDirty,
    head: "aaa",
    originMain: "aaa",
    notesTracked: false,
    originIsAncestor: true,
  });
  assert.equal(commitPlan.ok, true);
  assert.equal(commitPlan.action, "commit");
  assert.deepEqual(commitPlan.paths, allowedDirty);

  const outside = evaluateShipWorkspace({
    tag,
    dirtyPaths: [...allowedDirty, "src/App.tsx"],
    head: "aaa",
    originMain: "aaa",
    notesTracked: false,
    originIsAncestor: true,
  });
  assert.equal(outside.ok, false);
  assert.ok(outside.errors[0].includes("src/App.tsx"));

  const aheadWithDirty = evaluateShipWorkspace({
    tag,
    dirtyPaths: allowedDirty,
    head: "bbb",
    originMain: "aaa",
    notesTracked: false,
    originIsAncestor: true,
  });
  assert.equal(aheadWithDirty.ok, false);

  const tagAhead = evaluateShipWorkspace({
    tag,
    dirtyPaths: [],
    head: "bbb",
    originMain: "aaa",
    notesTracked: true,
    originIsAncestor: true,
  });
  assert.deepEqual(tagAhead, { ok: true, action: "tag", pushMain: true });

  const tagSame = evaluateShipWorkspace({
    tag,
    dirtyPaths: [],
    head: "aaa",
    originMain: "aaa",
    notesTracked: true,
    originIsAncestor: true,
  });
  assert.deepEqual(tagSame, { ok: true, action: "tag", pushMain: false });

  const untrackedNotes = evaluateShipWorkspace({
    tag,
    dirtyPaths: [],
    head: "aaa",
    originMain: "aaa",
    notesTracked: false,
    originIsAncestor: true,
  });
  assert.equal(untrackedNotes.ok, false);

  const diverged = evaluateShipWorkspace({
    tag,
    dirtyPaths: [],
    head: "bbb",
    originMain: "ccc",
    notesTracked: true,
    originIsAncestor: false,
  });
  assert.equal(diverged.ok, false);
});

function releasePayload(version = "0.2.0", overrides = {}) {
  const names = artifactNames(version);
  const notes = buildSampleNotes(version);
  return {
    isDraft: false,
    isLatest: true,
    name: `v${version}`,
    tagName: `v${version}`,
    body: notes,
    url: `https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/releases/tag/v${version}`,
    assets: [
      { name: names.setup, size: 1234, state: "uploaded" },
      { name: names.portable, size: 2345, state: "uploaded" },
      { name: names.checksums, size: 345, state: "uploaded" },
      { name: names.license, size: 1000, state: "uploaded" },
      { name: names.notice, size: 2000, state: "uploaded" },
    ],
    ...overrides,
  };
}

test("verifyReleasePayload requires published latest release with exact notes and all assets", () => {
  const version = "0.2.0";
  const tag = "v0.2.0";
  const notes = buildSampleNotes(version);

  const passed = verifyReleasePayload({ tag, release: releasePayload(version), expectedNotes: notes, version });
  assert.equal(passed.ok, true, passed.errors.join("\n"));
  assert.equal(passed.assets.length, 5);

  const crlfRelease = releasePayload(version, { body: notes.replace(/\n/g, "\r\n") });
  assert.equal(verifyReleasePayload({ tag, release: crlfRelease, expectedNotes: notes, version }).ok, true);

  const draft = verifyReleasePayload({
    tag,
    release: releasePayload(version, { isDraft: true }),
    expectedNotes: notes,
    version,
  });
  assert.ok(draft.errors.some((item) => item.includes("draft")));

  const notLatest = verifyReleasePayload({
    tag,
    release: releasePayload(version, { isLatest: false }),
    expectedNotes: notes,
    version,
  });
  assert.ok(notLatest.errors.some((item) => item.includes("latest")));

  const wrongBody = verifyReleasePayload({
    tag,
    release: releasePayload(version, { body: "不同内容" }),
    expectedNotes: notes,
    version,
  });
  assert.ok(wrongBody.errors.some((item) => item.includes("正文")));

  const missingAsset = verifyReleasePayload({
    tag,
    release: releasePayload(version, {
      assets: releasePayload(version).assets.filter((asset) => asset.name !== artifactNames(version).portable),
    }),
    expectedNotes: notes,
    version,
  });
  assert.ok(missingAsset.errors.some((item) => item.includes(artifactNames(version).portable)));

  const emptyAsset = verifyReleasePayload({
    tag,
    release: releasePayload(version, {
      assets: releasePayload(version).assets.map((asset, index) => (index === 0 ? { ...asset, size: 0 } : asset)),
    }),
    expectedNotes: notes,
    version,
  });
  assert.ok(emptyAsset.errors.some((item) => item.includes("为空")));
});

test("abortRelease refuses to touch a published release", async (t) => {
  const root = createFixture(t, "0.2.0");
  const calls = [];
  const published = releasePayload("0.2.0");
  const fakeRun = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === "gh" && args[0] === "auth") return ok("logged in");
    if (cmd === "gh" && args[0] === "release" && args[1] === "view") return ok(JSON.stringify(published));
    return fail(`unexpected ${cmd} ${args.join(" ")}`);
  };

  await assert.rejects(
    () => abortRelease({ tag: "v0.2.0", root, run: fakeRun, log: () => {}, sleep: async () => {} }),
    /已正式发布/,
  );
  assert.equal(calls.some((call) => call.includes("delete") || call.includes("push")), false);
});

test("abortRelease deletes a draft release and tags but leaves main untouched", async (t) => {
  const root = createFixture(t, "0.2.0");
  const state = {
    release: { ...releasePayload("0.2.0"), isDraft: true },
    localTag: "tag-sha",
    remoteTag: "tag-sha",
    deletedRelease: false,
    deletedRemoteTag: false,
    deletedLocalTag: false,
    runStatus: "in_progress",
    cancelled: false,
  };
  const fakeRun = (cmd, args) => {
    if (cmd === "gh" && args[0] === "auth") return ok("logged in");
    if (cmd === "gh" && args[0] === "release" && args[1] === "view") {
      return state.deletedRelease ? fail("release not found") : ok(JSON.stringify(state.release));
    }
    if (cmd === "gh" && args[0] === "release" && args[1] === "delete") {
      state.deletedRelease = true;
      return ok();
    }
    if (cmd === "gh" && args[0] === "run" && args[1] === "list") {
      return ok(
        JSON.stringify([
          {
            databaseId: 42,
            headSha: "commit-sha",
            event: "push",
            status: state.runStatus,
            conclusion: null,
            url: "https://example.test/run/42",
            workflowName: "Release",
          },
        ]),
      );
    }
    if (cmd === "gh" && args[0] === "run" && args[1] === "cancel") {
      state.cancelled = true;
      state.runStatus = "completed";
      return ok();
    }
    if (cmd === "gh" && args[0] === "run" && args[1] === "view") {
      return ok(JSON.stringify({ status: state.runStatus }));
    }
    if (cmd === "git" && args[0] === "rev-parse") return ok("commit-sha\n");
    if (cmd === "git" && args[0] === "ls-remote") {
      return state.deletedRemoteTag ? ok("") : ok("tag-object\trefs/tags/v0.2.0^{}\n");
    }
    if (cmd === "git" && args[0] === "push" && args[1] === "origin" && args[2] === ":refs/tags/v0.2.0") {
      state.deletedRemoteTag = true;
      return ok();
    }
    if (cmd === "git" && args[0] === "tag" && args[1] === "-d") {
      state.deletedLocalTag = true;
      return ok();
    }
    return fail(`unexpected ${cmd} ${args.join(" ")}`);
  };

  const result = await abortRelease({
    tag: "v0.2.0",
    root,
    run: fakeRun,
    log: () => {},
    sleep: async () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(state.cancelled, true);
  assert.equal(state.deletedRelease, true);
  assert.equal(state.deletedRemoteTag, true);
  assert.equal(state.deletedLocalTag, true);
});

test("waitForTagRelease accepts an already successful run and verifies the published release", async (t) => {
  const root = createFixture(t, "0.2.0");
  const notes = buildSampleNotes("0.2.0");
  const payload = releasePayload("0.2.0");
  const fakeRun = (cmd, args) => {
    if (cmd === "gh" && args[0] === "auth") return ok("logged in");
    if (cmd === "git" && args[0] === "rev-parse") return ok("commit-sha\n");
    if (cmd === "git" && args[0] === "show") return ok(notes);
    if (cmd === "gh" && args[0] === "run" && args[1] === "list") {
      return ok(
        JSON.stringify([
          {
            databaseId: 77,
            headSha: "commit-sha",
            event: "push",
            status: "completed",
            conclusion: "success",
            url: "https://example.test/run/77",
            workflowName: "Release",
          },
        ]),
      );
    }
    if (cmd === "gh" && args[0] === "release" && args[1] === "view") return ok(JSON.stringify(payload));
    if (cmd === "gh" && args[0] === "release" && args[1] === "list") {
      return ok(JSON.stringify([{ tagName: "v0.2.0", isLatest: true }]));
    }
    return fail(`unexpected ${cmd} ${args.join(" ")}`);
  };

  const result = await waitForTagRelease({
    tag: "v0.2.0",
    root,
    run: fakeRun,
    log: () => {},
    pollIntervalMs: 1,
    releaseTimeoutMs: 10,
    sleep: async () => {},
  });
  assert.equal(result.ok, true);
  assert.equal(result.url, payload.url);
  assert.equal(result.assets.length, 5);
});

test("waitForTagRelease reports failed workflow jobs without pretending success", async (t) => {
  const root = createFixture(t, "0.2.0");
  const fakeRun = (cmd, args) => {
    if (cmd === "gh" && args[0] === "auth") return ok("logged in");
    if (cmd === "git" && args[0] === "rev-parse") return ok("commit-sha\n");
    if (cmd === "gh" && args[0] === "run" && args[1] === "list") {
      return ok(
        JSON.stringify([
          {
            databaseId: 78,
            headSha: "commit-sha",
            event: "push",
            status: "completed",
            conclusion: "failure",
            url: "https://example.test/run/78",
            workflowName: "Release",
          },
        ]),
      );
    }
    return fail(`unexpected ${cmd} ${args.join(" ")}`);
  };

  await assert.rejects(
    () =>
      waitForTagRelease({
        tag: "v0.2.0",
        root,
        run: fakeRun,
        log: () => {},
        pollIntervalMs: 1,
        releaseTimeoutMs: 10,
        sleep: async () => {},
      }),
    (error) =>
      error instanceof ReleaseError &&
      error.message.includes("Release 工作流失败") &&
      error.message.includes("gh run rerun 78 --failed"),
  );
});

test("prepareRelease works against a real temporary git repository", (t) => {
  const root = createFixture(t, "0.1.0");
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr}`);
  };
  git("init", "-q");
  git("config", "user.email", "release-test@example.com");
  git("config", "user.name", "Release Test");
  git("config", "commit.gpgsign", "false");
  git("add", ".");
  git("commit", "-q", "-m", "feat: initial release");
  git("tag", "v0.1.0");
  write(root, "src/change.ts", "export const fixed = true;\n");
  git("add", ".");
  git("commit", "-q", "-m", "fix: adjust behavior");

  const result = prepareRelease({ version: "0.2.0", root, run: defaultRun, today: "2026-12-26" });
  assert.equal(result.createdNotes, true);
  const notes = fs.readFileSync(path.join(root, notesRelativePath("v0.2.0")), "utf8");
  assert.match(notes, /上一个版本：v0\.1\.0/);
  assert.match(notes, /fix: adjust behavior \([0-9a-f]{7,}\)/);
  assert.match(notes, /src\/change\.ts/);
  assert.equal(collectVersionEntries(root).every((entry) => entry.value === "0.2.0"), true);
});

test("shipRelease commits, tags and pushes via real git against a local bare remote", async (t) => {
  const root = createFixture(t, "0.1.0");
  const bareParent = fs.mkdtempSync(path.join(os.tmpdir(), "wuwa-release-origin-"));
  t.after(() => fs.rmSync(bareParent, { recursive: true, force: true }));
  const bare = path.join(bareParent, "origin.git");
  const remoteUrl = "https://github.com/GitZhiQing/wuwa-gacha-assistant-pro.git";

  const git = (args, cwd = root) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
    return result.stdout;
  };

  git(["init", "-q", "--bare", bare], bareParent);
  git(["init", "-q"]);
  git(["config", "user.email", "release-test@example.com"]);
  git(["config", "user.name", "Release Test"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["branch", "-M", "main"]);
  git(["remote", "add", "origin", remoteUrl]);
  git(["config", `url.${pathToFileURL(bare).href}.insteadOf`, remoteUrl]);
  git(["add", "."]);
  git(["commit", "-q", "-m", "feat: initial release"]);
  git(["push", "-q", "-u", "origin", "main"]);

  prepareRelease({ version: "0.2.0", root, run: defaultRun, today: "2026-12-26" });
  fs.writeFileSync(path.join(root, notesRelativePath("v0.2.0")), buildSampleNotes("0.2.0"), "utf8");

  const fakeGh = (cmd, args, options) => {
    if (cmd === "git" && args[0] === "remote" && args[1] === "get-url") return ok(`${remoteUrl}\n`);
    if (cmd !== "gh") return defaultRun(cmd, args, options);
    if (args[0] === "auth") return ok("logged in");
    if (args[0] === "release" && args[1] === "view") return fail("release not found");
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };

  const result = await shipRelease({
    tag: "v0.2.0",
    root,
    run: fakeGh,
    log: () => {},
    noWait: true,
    skipSelfTest: true,
  });

  assert.equal(result.ok, true);
  assert.equal(result.waited, false);
  assert.equal(git(["tag", "--list", "v0.2.0"]).trim(), "v0.2.0");
  assert.equal(git(["log", "-1", "--format=%s", "HEAD"]).trim(), "chore(release): v0.2.0");
  assert.match(git(["show", "HEAD:docs/releases/v0.2.0.md"]), /^# v0\.2\.0/);
  assert.equal(git(["rev-parse", "main"], bare).trim(), git(["rev-parse", "HEAD"]).trim());
  assert.equal(git(["rev-parse", "refs/tags/v0.2.0^{}"], bare).trim(), git(["rev-parse", "HEAD"]).trim());
  assert.equal(git(["status", "--porcelain"]), "");
});
