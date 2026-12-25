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

## 目录与约定
- 构建期管线：`tools/data-pipeline/`（`sources/` → `lib/` → `overrides/` → tests；入口 `refresh.mjs`、`audit.mjs`）。
- 生成物勿手改：`catalog/baseline.json`、`src-tauri/resources/builtin/**`、`data/snapshot/**`；改来源或校对表后重跑 `npm run data:refresh`。
- 校对表：`tools/data-pipeline/overrides/overrides.json`；每条 override 必须有 `sources` 与 `confirmNote`，优先修自动来源而不是堆 override。
- 数据来源：国际服公告 + 国服中文公告/维护时间 + Nanoka + 官方 Bilibili 动态主视觉；不用 4399 等转载站与 WuWa Tracker。
- Rust 后端：`src-tauri/src/`（`db` / `attribution` / `rules` / `dto` / `state` / `legacy` 等）。
- 前端：`src/` 仅 3 个路由（`/` 抽卡分析、`/codex` 卡池图鉴、`/settings` 设置），仅浅色主题；演示桥在 `src/lib/demo.ts`。
- 玩家数据：`%APPDATA%\com.wuwa.gacha-assistant\wuwa-gacha-assistant.sqlite3`；完整链接/`record_id` 不得进入 SQLite、日志、DTO、导出或事件。

## 文档
- 当前架构：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 版本更新与数据维护：[docs/VERSION_UPDATE.md](docs/VERSION_UPDATE.md)
- `docs/PRODUCT.md`、`docs/DESIGN.md`、`docs/SECURITY.md` 是历史设计背景；当前实现以 README 与上述两份文档为准。

## 当前状态（2026-12-26）
- 游戏 4.0；400 条卡池（双区）、195 个资源、662 条内置图片记录（354 个图片文件 + manifest）。
- 门禁：`data:update -- --online`（离线 + 在线审计）、`test:data` 30 项、Rust 97 项、前端 25 项均通过。
- 新版本先跑 `npm run data:update -- --online`，按审计输出补 `overrides.banners`/标题/四星；不要猜规则或编造尚未公布的卡池。
