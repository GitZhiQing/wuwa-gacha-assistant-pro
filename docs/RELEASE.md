# 发版与 Release 流程

本文是项目唯一的应用发版手册。Release Notes 在本地结合 commit 历史与真实 diff 写好后提交进仓库；推送 `vX.Y.Z` 标签即触发 GitHub Actions 完成校验、测试、Windows 构建与自动发布。工作流不会自动生成面向用户的发版文案。

## 产物与约定

- 平台：Windows x64。
- 安装版：`wuwa-gacha-assistant-vX.Y.Z-windows-x64-setup.exe`（Tauri NSIS，单个安装程序）。
- 便携版：`wuwa-gacha-assistant-vX.Y.Z-windows-x64-portable.zip`，解压后运行 `鸣潮抽卡助手.exe`。
- 校验与声明：`SHA256SUMS.txt`、`LICENSE`、`NOTICE.md` 同时作为 Release 附件；便携 zip 内也包含后三者与 `使用说明.txt`。
- 免安装版与安装版共用 `%APPDATA%\com.wuwa.gacha-assistant\wuwa-gacha-assistant.sqlite3`，覆盖升级不会清除玩家记录；便携版不是数据随身版。
- 旧版“鸣潮抽卡助手”与新版本共用 `com.wuwa.gacha-assistant` 数据目录。升级说明中必须提醒：迁移完成前不要卸载旧版助手，不要在卸载时勾选“删除应用数据”，也不要使用 `/DELETEAPPDATA`；卸载器的删除操作可能同时移除旧版 `gacha.db`/`data` 和新版数据库。新版本首次启动会把仍存在的旧版数据自动备份到 `%LOCALAPPDATA%\WuwaGachaAssistantBackup\legacy`。
- 产物不进行代码签名，首次运行可能触发 Windows SmartScreen 提示。
- 标签格式固定为 `vX.Y.Z`，仅支持稳定版本，不支持 prerelease / build metadata 标签。
- 安装器资源位于 `src-tauri/installer/`：`installer.nsi` 基于 Tauri CLI 2.13.1 官方模板本地定制；`SimpChinese.nlf/.nsh` 提供简体中文界面与文案；`header.bmp`/`sidebar.bmp` 由 `node scripts/gen-installer-assets.mjs` 生成。升级 Tauri CLI 时请对照官方 `installer.nsi` 同步模板改动。

## 版本策略

应用版本使用稳定 SemVer `X.Y.Z`，标签带 `v` 前缀；仓库文件内只写 `X.Y.Z`。

- **major**：数据格式、导入导出、既有行为发生不兼容变化。
- **minor**：新增用户可见功能，或随游戏版本更新内置卡池/素材数据。
- **patch**：缺陷修复、文案与小型体验改进。
- 没有用户可见变化（只有内部重构、文档、测试或构建调整）时不发版。

注意：`catalog/baseline.json`、`data/snapshot/**`、`src-tauri/resources/builtin/catalog.json` 中的 `min_app_version` 是**数据兼容下限**，不是应用版本，发版脚本不会修改它。这些生成物仍应通过数据管线更新，不要手改。

## Agent / 维护者发版 runbook

触发发版的明确请求后，Agent 可以自主完成以下全部步骤，不需要在 GitHub 网页上做任何操作。`release:ship` 会推送 `main`、推送标签并自动发布 Release，因此只能在用户明确要求发版时执行。

前置条件：

- 当前在本仓库的 `main` 分支，已安装 Node.js 20+、git、GitHub CLI（`gh auth login`，token 具备 `repo` 与 `workflow` scope）。
- 仓库已启用 GitHub Actions；工作流通过内置 `GITHUB_TOKEN` 发布 Release，不需要额外 secrets。
- 本机已安装 Rust stable + MSVC Build Tools 时，可在本地完成一次真实构建验证（非发版必需，CI 会构建）。

步骤：

1. **同步并审阅变更**

   ```bash
   git switch main
   git pull --ff-only
   git log --oneline "$(git describe --tags --abbrev=0 --match 'v*')..HEAD"
   git diff --stat "$(git describe --tags --abbrev=0 --match 'v*')..HEAD"
   ```

   首次发版还没有标签时，直接查看完整 `git log --oneline` 与关键 diff。根据真实改动确认是否值得发版，并按版本策略选择版本号。

2. **准备版本号与草稿**

   ```bash
   npm run release:prepare -- 0.2.0
   ```

   脚本会同步 6 个版本文件并创建 `docs/releases/v0.2.0.md` 草稿，草稿注释块中带有上一个 `v*` 标签以来的 commit 列表、短哈希与变更文件概览。已有 Notes 不会被覆盖。首次发布可执行 `npm run release:prepare -- 0.1.0`（与当前版本相同且标签不存在时允许）。

3. **在本地写好 Release Notes**

   编辑 `docs/releases/vX.Y.Z.md`：结合草稿中的 commit 记录与真实 diff 重写为面向玩家的说明，删除未使用的章节和整个 `<!-- release-notes-draft ... -->` 注释块。完成后运行：

   ```bash
   npm run release:check -- v0.2.0
   ```

   校验不通过时按输出逐项修复，无需提交即可重复运行。

4. **（建议）运行本地门禁**

   改动过代码或数据时，至少运行与改动相关的检查；完整门禁见 `docs/ARCHITECTURE.md`。Release 工作流还会在构建前完整运行全部前端、数据与 Rust 检查。

5. **一条命令完成发版**

   ```bash
   npm run release:ship -- v0.2.0
   ```

   `ship` 依次执行：

   - `release:check` 与发版脚本自测，确认 `gh` 已登录、`origin` 为 GitHub 仓库、位于 `main`、远端无同名标签/Release。
   - 工作区只允许出现版本文件与 `docs/releases/vX.Y.Z.md` 的改动；有改动时提交 `chore(release): vX.Y.Z`，其他任何未提交或未跟踪文件都会导致中止。
   - 创建 annotated tag `vX.Y.Z`，正常推送 `main`（绝不 force），再推送标签。
   - 等待本次标签触发的 `Release` 工作流完成，并核验：Release 已正式发布且为 latest、标题与标签一致、正文与仓库 Notes 一致、五个附件齐全且非空。通过后输出 Release URL 与附件大小。

   Actions 可能需要数分钟到十几分钟；Agent 可放在后台执行并等待结果。若使用 `--no-wait`，推送后立即返回，稍后用 `npm run release:wait -- vX.Y.Z` 等待并核验。

6. **交付结果**

   向用户报告 Release URL、版本号、Notes 摘要与附件列表。校验失败或工作流失败时，不得宣称发布成功。

## Release Notes 规范

`docs/releases/vX.Y.Z.md` 既是仓库文档，也是 GitHub Release 的完整正文。结构由 `release:check` 强制校验：

```markdown
# v0.2.0

> 发布日期：2026-12-26

一句话概括本版本对玩家的主要变化。

## 修复

- 当期卡池默认展示首发卡池。

## 安装与升级

- 安装版 `wuwa-gacha-assistant-v0.2.0-windows-x64-setup.exe`：双击安装，适合大多数玩家。
- 便携版 `wuwa-gacha-assistant-v0.2.0-windows-x64-portable.zip`：解压后运行 `鸣潮抽卡助手.exe`，无需安装。
- 校验文件 `SHA256SUMS.txt`；覆盖安装或替换 exe 不会清除玩家数据。

**完整变更**：[v0.1.0...v0.2.0](https://github.com/GitZhiQing/wuwa-gacha-assistant-pro/compare/v0.1.0...v0.2.0)
```

规则：

- 首行必须是 `# vX.Y.Z`；其后必须有 `> 发布日期：YYYY-MM-DD` 与一段非空摘要。
- 变更章节只能使用：`新增`、`改进`、`修复`、`数据更新`、`升级说明`。按实际内容保留，至少一个非空；不要保留空章节。
- 必须包含 `## 安装与升级`，且写明两个精确附件文件名与 `SHA256SUMS.txt`。
- 不允许残留 HTML 注释（包括草稿块）、`TODO` / `待填写` / `待补充` / `TBD`。
- 面向玩家写“发生了什么变化”，不要直接粘贴 commit 列表、内部重构细节或开发过程；影响存档、导入格式、默认行为的变化写入 `升级说明`。
- `prepare` 已预填发布日期、版本号、附件名与上一版本对比链接，通常只需补摘要与变更条目。

## GitHub Actions 工作流

日常不设 push / PR 自动 CI：测试与校验在开发、提交前于本地完成，避免重复消耗 runner。GitHub Actions 只承担发版门禁与发布。

- `.github/workflows/verify.yml`：仅由 `release.yml` 调用的可复用校验。
  - `frontend-data`：`npm ci`、`npm test`、`npm run build`、`npm run data:validate`、`npm run data:audit`（离线）、`npm run test:data`、`npm run test:release`。
  - `rust`：`cargo fmt --all -- --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`。
- `.github/workflows/release.yml`：仅 push `v*` 标签触发，`cancel-in-progress: false`。
  1. `validate`：运行 `node scripts/release.mjs check "$GITHUB_REF_NAME"`，标签/版本/Notes 不合法时在构建前失败。
  2. `verify`：调用 `verify.yml`。
  3. `build`：Windows runner，`npm ci` → `npm run tauri build -- --bundles nsis` → `scripts/package-windows.ps1` → 上传附件 artifact。
  4. `publish`：核验 `SHA256SUMS.txt`；创建 draft Release，上传全部附件，再正式发布并标记 latest。仅此 job 拥有 `contents: write`；不使用第三方 release action，不读取额外 secrets。
- `publish` 重跑规则：Release 不存在则创建草稿；已存在且仍是草稿则同步 Notes、以 `--clobber` 重传附件后发布；已正式发布则报错退出，不替换线上内容。

## 失败恢复与边界

- **本地 `release:check` 失败**：按错误提示修 Notes 或版本号，尚未产生提交、标签或推送。
- **validate / verify / build 失败**：Release 尚未创建。查看运行 URL 与失败 job：
  - 瞬时基础设施问题：`gh run rerun <run-id> --failed`，然后 `npm run release:wait -- vX.Y.Z`。
  - 代码/测试/数据问题：修复并提交、推送 `main` 后执行：

    ```bash
    npm run release:abort -- vX.Y.Z
    npm run release:ship -- vX.Y.Z
    ```

    `release:abort` 只允许在 Release 尚未正式发布时使用：会取消仍在进行的运行、删除 draft Release、删除本地与远端标签，**不改写 main 历史**。修复已推送到 `main` 后，`ship` 会直接给当前 `main` 打同一版本标签。
- **publish 失败但已留下 draft**：优先重跑失败 job 后 `release:wait`；或按上面的 `release:abort` + `release:ship` 重来。
- **Release 已正式发布后发现问题**：禁止删除或移动标签、禁止覆盖已发布附件；修复后发布新的补丁版本。
- **本地推送中途失败**：按 git 报错处理，不得 force push。若本地已创建标签但远端没有，可排查后重新 `ship` 或按提示清理未发布标签。

## 本地打包命令（可选）

不经过 GitHub Actions 时，可在 Windows 上验证真实产物：

```powershell
npm ci
npm run tauri build -- --bundles nsis
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package-windows.ps1 -Tag v0.1.0
```

输出位于 `release-artifacts/`（已被 git 忽略），包含安装版、便携 zip、`SHA256SUMS.txt`、`LICENSE`、`NOTICE.md`。脚本会校验标签与 `package.json` 版本一致。

## Agent 发版检查清单

- [ ] 已确认用户要求发版，版本号符合版本策略
- [ ] `npm run release:prepare -- X.Y.Z` 完成，Notes 已结合 commit 与 diff 人工重写且删除草稿块
- [ ] `npm run release:check -- vX.Y.Z` 通过
- [ ] 工作区除版本文件与 Notes 外没有其他改动
- [ ] `npm run release:ship -- vX.Y.Z` 成功并输出已核验的 Release URL
- [ ] 向用户报告 URL 与附件，未把 draft / 失败运行说成已发布
