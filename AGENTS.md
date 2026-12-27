# AGENTS.md

## 项目
- 鸣潮抽卡助手 Pro：本地优先的 Windows 桌面抽卡记录分析工具（Tauri 2 + Rust + SQLite + React/Vite）。
- 个人非商业同人项目；不设发布源、签名或在线更新；运行时不请求外部数据/图片。
- 开源许可：源代码 MIT（`LICENSE`）；游戏美术与第三方素材不随 MIT 授权（`NOTICE.md`）。

## 常用命令
- 前端开发：`npm run dev`（浏览器演示桥）/ `npm run tauri dev`（桌面）
- 前端检查：`npm test`、`npm run build`
- 数据更新（游戏新版本）：`npm run data:update -- --online`；打包：`npm run data:update -- --online --build`（或 `--release`）
- 数据校验/审计：`npm run data:validate`、`npm run data:audit`（可加 `-- --online`）、`npm run test:data`
- Rust：`cd src-tauri && cargo test`；提交前 `cargo clippy --all-targets -- -D warnings`、`cargo fmt --all -- --check`
- 发版：`npm run release:prepare -- X.Y.Z` → 本地改写 `docs/releases/vX.Y.Z.md` → `npm run release:check -- vX.Y.Z` →（用户明确要求发版时）`npm run release:ship -- vX.Y.Z`；失败恢复用 `release:abort` / `release:wait`。完整规范见 `docs/RELEASE.md`
- 发版脚本测试：`npm run test:release`

## 目录与约定
- 构建期管线：`tools/data-pipeline/`（`sources/` → `lib/` → `overrides/` → tests；入口 `refresh.mjs`、`audit.mjs`）。
- 生成物勿手改：`catalog/baseline.json`、`src-tauri/resources/builtin/**`、`data/snapshot/**`；改来源或校对表后重跑 `npm run data:refresh`。
- 校对表：`tools/data-pipeline/overrides/overrides.json`；每条 override 必须有 `sources` 与 `confirmNote`，优先修自动来源而不是堆 override。
- 数据来源：国际服公告 + 国服中文公告/维护时间 + Nanoka + 官方 Bilibili 动态主视觉；不用 4399 等转载站与 WuWa Tracker。
- Rust 后端：`src-tauri/src/`（`db` / `attribution` / `rules` / `dto` / `state` / `legacy` 等）。
- 前端：`src/` 仅 3 个路由（`/` 抽卡分析、`/codex` 卡池图鉴、`/settings` 设置），仅浅色主题；36px 浅色标题栏内置胶囊导航，账号切换与「获取抽卡记录」只在数据页页头显示；演示桥在 `src/lib/demo.ts`。
- 玩家数据：`%APPDATA%\com.wuwa.gacha-assistant\wuwa-gacha-assistant.sqlite3`；完整链接/`record_id` 不得进入 SQLite、日志、DTO、导出或事件。
- 导入身份边界：带 `player_id + server_id` 的记录只能按身份匹配/新建账号，后端拒绝映射到其他账号；无身份导入默认新建且现有账号需显式选择；旧版 `data/*.json` 快照导入前必须二次确认；已有账号区服/时区不能被链接确认覆盖。

## 文档
- 当前架构：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 版本更新与数据维护：[docs/VERSION_UPDATE.md](docs/VERSION_UPDATE.md)
- 应用发版与 Release Notes：[docs/RELEASE.md](docs/RELEASE.md)

## 发版约定
- Release Notes 在本地按 `docs/RELEASE.md` 规范写好并提交到 `docs/releases/vX.Y.Z.md`；CI 只校验与发布，不自动生成文案。
- 自动发布链路由 `.github/workflows/release.yml` 承担：`vX.Y.Z` 标签 → 校验/测试 → Windows x64 NSIS + 便携 zip → 自动发布 Release。只有用户明确要求发版时才可执行 `release:ship`（会推送 main 与标签并发布 Release）。
- 版本号由 `release:prepare` 联动维护；不要手改 `min_app_version`（数据兼容下限，不是应用版本）。

## 当前状态（2026-12-27）
- 应用版本 0.3.1；游戏 4.0；400 条卡池（双区）、195 个资源、662 条内置图片记录（354 个图片文件 + manifest）。
- 门禁：`data:validate` / `data:audit`（离线）通过，`test:data` 33 项、Rust 126 项、前端 46 项、发版脚本 19 项均通过；在线审计在联网时运行 `npm run data:audit -- --online`。
- 发版 CI：仅由 `.github/workflows/release.yml` 在 `vX.Y.Z` 标签触发（内部调用 `verify.yml`），构建 x64 NSIS + 便携 zip 并自动发布 Release；不设 push/PR 自动 CI，开发与提交前在本地跑门禁。本地用 `scripts/release.mjs` 完成 prepare/check/ship/wait/abort。
- 新版本先跑 `npm run data:update -- --online`，按审计输出补 `overrides.banners`/标题/四星；不要猜规则或编造尚未公布的卡池。
