# 鸣潮抽卡助手 · 当前架构

> 适用范围：当前桌面版实现（Tauri 2 + Rust + SQLite + React / Vite）。  
> 关联文档：[README](../README.md) · [VERSION_UPDATE.md](./VERSION_UPDATE.md) · [RELEASE.md](./RELEASE.md)

## 1. 设计原则

1. **本地优先、离线可用**：卡池目录、规则、简体中文主视觉、角色/武器图片全部编译进应用；运行时不抓取官网、Bilibili 或任何第三方资源。
2. **玩家数据与卡池数据分离**：玩家抽卡记录只保存在本机 SQLite；卡池排期/规则/图片由构建期管线生成快照，随应用包体一起更新。
3. **不猜、不丢、可解释**：遇到规则未确认、同期多池归属不明、历史链缺口、数据矛盾或卡池缺失时，保留原始记录并标为“待确认”，不输出虚假的 UP / 歪结论。
4. **先有数据不变量，再谈更新**：所有卡池、资源、图片、覆盖项都由 `data:refresh`、`data:validate`、`data:audit` 和测试约束；新增版本主要改数据源/校对表，而不是散落改业务代码。
5. **凭证最小化**：账号密码、抓包证书、游戏内存都不碰；唤取链接与 `record_id` 只存在于 Rust 内存或 Windows 凭据管理器。

## 2. 总览

```text
构建期（本机维护者执行）
  官方国际服公告 / 官方国服公告与维护预告 / Nanoka / Bilibili 官方动态 / 人工校对表
        │
        ▼
  tools/data-pipeline/refresh.mjs
    1) 抓取并解析来源（带 .cache/data 缓存）
    2) build-catalog.mjs  合并、去重、标题/版本/规则、校验
    3) bilibili.mjs       匹配官方中文卡池主视觉
    4) build-assets.mjs   压缩图片、按内容哈希去重、生成 manifest/credits
        │
        ├─► catalog/baseline.json + data/snapshot/{catalog,report,assets-report}.json
        └─► src-tauri/resources/builtin/{catalog,credits}.json + assets/...（被 include_str!/include_dir! 编进 exe）

运行期（玩家本机）
  本地 Client.log / 云鸣潮（系统浏览器 + 取链书签 + 剪贴板） / 粘贴链接 / 导入文件 / 旧版助手 gacha.db
        │
        ▼
  Rust commands / fetcher / import_export / legacy
        │  NormalizedRecord
        ▼
  db.merge_pool_snapshot() ──► SQLite pull_records / banner_assignments
        │
        ▼
  state.recompute_account()
    derive_utc(account.timezone) → attribution::attribute_account → rules::analyze
        │
        ▼
  dto::build_gacha_summary / build_codex / … ──► Tauri commands ──► React 页面
```

## 3. 仓库结构

| 路径 | 职责 |
| --- | --- |
| `tools/data-pipeline/refresh.mjs` | 构建期数据总入口：加载来源 → 构建目录 → 校验 → 主视觉 → 图片 → 写快照/报告 |
| `tools/data-pipeline/sources/` | 来源适配器：`official.mjs`（国际服公告）、`cn-titles.mjs`（国服标题 + 维护日期）、`nanoka.mjs`（资源）、`datamine.mjs`（构建期标题校对）、`bilibili.mjs`（官方动态主视觉） |
| `tools/data-pipeline/lib/parse-banners.mjs` | 官方公告文本解析（日期区间、Version 更新、周年/多选池） |
| `tools/data-pipeline/lib/build-catalog.mjs` | 合并来源与 `overrides.json`，生成 schema v2 目录（版本时间线、标题、规则包、rerun 序号、校验） |
| `tools/data-pipeline/lib/validate.mjs` | 目录硬校验（资源/卡池/规则/重叠/空档/标题/四星/版本） |
| `tools/data-pipeline/lib/build-assets.mjs` | 资源与卡池主视觉压缩、预算、哈希去重、来源署名 |
| `tools/data-pipeline/lib/pool-types.mjs` | 15 种池类型与规则包定义（规则引擎的目录侧契约） |
| `tools/data-pipeline/audit.mjs` | 离线 + 在线审计（版本标签/开服时间、阶段配对、主视觉覆盖、覆盖项一致性、与官方动态公告比对） |
| `tools/data-pipeline/lib/bilibili-audit.mjs` | 官方 Bilibili 公告解析与目录比对（供 `data:audit --online` 使用） |
| `tools/data-pipeline/overrides/` | 人工校对表 `overrides.json` 与 `assets/`（常驻用官方图、Wiki 备用主视觉） |
| `tools/data-pipeline/tests/` | 数据解析、校验门槛、快照一致性、审计回归测试（Node 内置运行器） |
| `src-tauri/src/legacy.rs` | 旧版抽卡助手 `gacha.db` / `data/*.json` 只读导入解析；首次启动备份旧版文件到 `%LOCALAPPDATA%\WuwaGachaAssistantBackup\legacy` |
| `src-tauri/src/app_restore.rs` | 读取旧版本应用自己的 `wuwa-gacha-assistant.sqlite3`（复制主库 + WAL 到临时目录恢复后校验，转为统一导入预览） |
| `src-tauri/src/db.rs` / `merge.rs` | SQLite schema、记录合并与指纹去重 |
| `src-tauri/src/attribution.rs` / `rules.rs` | 时间/UP 集合归属、多池共识、保底链、矛盾检测、周期分组 |
| `src-tauri/src/dto.rs` / `commands.rs` | 脱敏 DTO 与 Tauri 命令层 |
| `src-tauri/src/state.rs` | 目录/资源/设置/记录编排，启动时重算归属与规则 |
| `src-tauri/src/storage.rs` | 应用数据目录配置（`%LOCALAPPDATA%` 下的指针文件）、空目录校验、SQLite 安全备份与数据迁移/新建 |
| `src-tauri/src/assets.rs` / `catalog.rs` | 内置/本地图片与目录加载、校验、回退 |
| `src/` | 前端：3 个页面（抽卡分析 / 卡池图鉴 / 设置）+ 同步弹层；无 UI 框架，CSS 变量浅色主题 |
| `src/lib/demo.ts` | 浏览器演示桥（无 Tauri 时用静态数据与内置真实图片预览 UI） |
| `scripts/update-data.mjs` | 维护者一键工作流：刷新 → 审计 → 数据测试 → 可选构建 |
| `scripts/gen-icons.mjs` / `gen-installer-assets.mjs` | 生成应用图标与安装器 header/sidebar 配图 |
| `docs/` | 当前架构、版本更新手册与发版手册 |

## 4. 卡池目录与数据管线

### 4.1 来源与职责

- **官方国际服公告**：`ArticleMenu.json` + `article/{id}.json`，提供公告排期、UP、四星、规则与官方主视觉（备用）。
- **官方国服公告**：中文标题、版本名、以及**版本更新维护预告中的维护开始时间**（作为版本首发卡池的起始时间依据）。
- **Nanoka**：当前版本游戏数据（角色/武器 ID、中英文名、稀有度、图标/立绘）。
- **Arikatsu 数据挖掘 Textmap**：仅构建期校对标题；不随应用分发原始数据。
- **官方 Bilibili 动态**：官方账号公开的动态搜索；按中文卡池标题检索官方单体公告，提供**简体中文主视觉**（当前 90 个标题 / 396 个非标准卡池条目）；在线审计也用它核对缺失卡池、标题和四星名单。
- **人工校对表** `overrides/overrides.json`：只放来源未覆盖或需要纠正的条目，优先级高于自动来源（见 4.4）。

### 4.2 版本时间与卡池日期约定

- 每个版本的实际开服时间由国服维护公告解析（例如 1.1/1.2 为 06:00 开始维护，1.3 起为 04:00–11:00），写入 `report.version_releases`。
- 公告中的 `Version X update` / `X版本更新后` 卡池起始时间 = 该版本维护开始时间；这么做是因为服务器经常提前开服（例如 09:53 已有抽卡记录），用 10:00 会把真实记录判到卡池之外。
- 版本中途换期（Phase II 等）使用公告明确的 `10:00 ~ ...` 时间。
- 结束时间统一把 `09:59/11:59` 规范化为下一分钟的整点（`10:00/12:00`），所有时间比较均为半开区间 `[start, end)`。
- 每个卡池按开始日期映射 `version` 标签；`data:audit` 会校验“版本标签 = 维护时间线推断版本”，并要求所有在版本发布日开始的卡池起始时间精确等于维护开始时间。

### 4.3 目录 schema v2 与规则

- 15 种池类型（1–4、10–15 已建模；5–9 保留）；每个卡池包含 `pool_type`、`region`（cn/global 各一份排期）、`version`、`featured_five_star_ids` / `featured_four_star_ids`、`rule_pack`、`sources`、`starts_at/ends_at` 等。
- 规则包定义在 `pool-types.mjs`：
  - `featured-resonator-2026`：80 抽硬保底，50/50 可歪，小保底/大保底共享继承组，常驻名单版本化。
  - `featured-weapon-2026`：80 抽硬保底，必出 UP（不计歪）。
  - `standard-resonator-2026` / `standard-weapon-2026`：常驻池，无 UP/歪。
  - `provisional-special`：联动、忆旅、周年等规则未确认池；只统计出卡/抽数，不做歪/大保底推断。
- 目录校验（`validate.mjs`）强制：资源数量/rarity/kind、非标准池中文标题非英文、四星名单、五星/四星 rarity、重叠卡池归属策略、规则包字段完整性、>21 天未解释空档等。
- `audit.mjs` 额外强制：目录三份快照一致、0 未解释空档、Bilibili 主视觉覆盖全部非标准卡池、阶段内角色/武器卡池数量配对（可在缺复刻武器池时立即报警）、版本标签与开服时间、覆盖项均真实生效、图片数量/分辨率/体积预算。

### 4.4 overrides 使用约定

| 字段 | 用途 | 注意 |
| --- | --- | --- |
| `banners[]` | 补来源缺失的卡池（新角色/复刻/武器池/特殊池） | 提供 `titleEn/titleZh/poolType/kind/upFive/upFour/start/end/rulePack/verification/sources/confirmNote`；`upFive/upFour` 可写中文名 |
| `bannerTitleZh` | 修正自动得到的英文/角色名中文标题 | key 为卡池英文标题（`titleEn`） |
| `wikiBannerImages` | Bilibili 官方动态不可用/标题未匹配时的本地主视觉回退 | key 为中文标题；文件放 `overrides/assets/wiki/` |
| `bannerImageFiles` | 常驻池等固定卡池的本地图片（按 poolType） | 当前 3/4 为本地化简体中文常驻图 |
| `gapAllowances[]` | 官方确实无资料的历史空档声明 | 应尽量通过 `banners[]` 补齐历史，而不是长期保留空档 |
| `standardRosterOverrides` | 常驻五星名单 | 变更时要同步规则包/测试 |

原则：**优先修来源解析器或来源数据；overrides 只做可解释的补丁**。每条 override 都应带 `sources` 和 `confirmNote`。

### 4.5 图片资产

- 主视觉优先级：Bilibili 官方动态（简体中文） → Wiki 备用 → 官方公告图；常驻池使用本地化官方宣传图。
- 主视觉统一编码为 **1920×1080 WebP**（质量 86–94，单张 ≤650 KB），按内容 SHA-256 哈希存到 `banner/shared/<hash>/key_visual.webp`；双区与复刻复用同一文件。
- 资源头像/立绘/武器图标来自 Nanoka，预算 48 KB / 260 KB / 48 KB，并保证头像/武器图标 256×256。
- 所有图片写 `manifest.json`（含 subject/role/尺寸/字节/来源/版权说明）与 `credits.json`；`audit.mjs` 校验文件存在、尺寸和预算，`validate`/测试保证无自绘回退。

## 5. Rust 后端

### 5.1 记录处理链路

1. **取数/导入**：`fetcher.rs`（官方链接一次返回整池 `data` 数组，应用不做分页截断）、`import_export.rs`（备份/WuWa Tracker，按 `(player_id, server_id)` 分组；多身份逐组选择，缺 region 保留身份后补选，无身份组需显式选择目标）、`app_restore.rs`（旧版本应用数据目录：主库与 `-wal` 复制到临时目录恢复后校验，转为相同的导入预览/应用流程，来源标记 `import:app-data-dir`）、`legacy.rs`（旧版助手 `gacha.db` 只读且仅按当前账号 `player_id` 过滤；`data/*.json` 快照不含可验证身份，导入前必须显式确认）。
2. **标准化**：`normalize.rs` 输出 `NormalizedRecord`（resource_id, quality, resource_kind, units, pulled_at_raw, api_name, raw_json）。`resource_kind` 保留接口原始值（如「角色」/「武器」）；统计与 DTO 通过 catalog 资源类型归一化，并在缺资源时兼容中英文原始值，不直接比较原始字符串。
3. **合并**：`db.merge_pool_snapshot()` 以 `(account_id, pool_type_id, pulled_at_raw, resource_id, units, occurrence)` 指纹去重插入；多次同步幂等。
4. **重算**：应用启动/数据变更/设置时区/目录更新后调用 `state.recompute_account()`：
   - `derive_utc(raw, account.timezone)` 将原始服务器时间转为 UTC；
   - `attribution.rs` 在 `[start, end)` 覆盖的卡池中归属：单池 exact；多池且所有候选声明 `featured_resource` 且五星唯一命中 UP 集合时 derived；否则 ambiguous；
   - `rules.rs` 按规则包/继承组推进保底状态，对多池候选一致时给出共识 outcome（标准五星共识计歪并置大保底），链缺口/规则矛盾/多单位五星等输出 Uncertain/Unknown 与可读原因。
5. **读取**：`dto.rs` 组装 `GachaSummary`（总计、分组、五星列表、时间跨度、当期卡池）与 `Codex`（卡池 + 资源），全部脱敏。

### 5.2 目录与资源加载

- 卡池目录加载优先级：`%APPDATA%/com.wuwa.gacha-assistant/catalog/local.json`（本地覆盖）→ `catalog/current.json`（可选更新包）→ 内置 baseline（`include_str!`）。
- 图片：本地 `art/` 覆盖 → 内置 `include_dir!` 资源（`manifest.json` 的 variant 路径，支持共享哈希路径）→ 本地覆盖/占位。
- 默认不配置在线目录/资源更新源，刷新数据即重新构建应用包体。
- 应用数据目录默认是 `%APPDATA%\com.wuwa.gacha-assistant`，可在设置页更改；自定义路径记录在 `%LOCALAPPDATA%\com.wuwa.gacha-assistant\data-location.json`。切换时仅接受空的独立目录；迁移模式用 `VACUUM INTO` 生成一致的 SQLite 快照，再复制 `catalog/`、`assets/`、`art/` 等本地文件（跳过 `cloud/` 缓存与可再生成的说明页），完成后重启应用；旧目录保留不删。

### 5.3 安全边界

- 链接与 `record_id` 只在 Rust 内存/GachaLink（Debug 脱敏、Drop 清零）或 Windows 凭据管理器，不进入 SQLite/日志/导出/DTO/事件。
- 官方接口地址为常量、不跟随重定向、限制响应大小/深度、有限重试。
- 云鸣潮不把第三方页面加载进应用：用系统默认浏览器打开官方页面，本地静态说明页提供取链书签（只读取当前页面的唤取记录 iframe 地址并写入剪贴板）；仅当云鸣潮面板打开时监听系统剪贴板，只接受 `parse_gacha_link` 校验通过的链接，剪贴板原文只在内存中校验、不进入 SQLite/日志/DTO/事件。
- 生产 CSP 仅允许本地脚本/样式/图片与 `wuwa-asset.localhost`，`withGlobalTauri=false`。

## 6. 前端

- 路由仅 3 个：`/` 抽卡分析、`/codex` 卡池图鉴、`/settings` 设置；导航胶囊位于 36px 浅色标题栏；获取抽卡记录由数据页页头按钮打开 `SyncDialog`（本地日志/云鸣潮/粘贴链接），账号切换与「获取抽卡记录」只在数据页显示；导入、导出与高级数据工具统一由设置页“管理数据”打开 `DataDialog`（导入/导出/高级三个页签）；卡池/资源详情使用弹窗。
- 状态：TanStack Query（`gachaSummary` / `codex` / `bootstrap` 等），变更后按 queryKey 失效；`onAppEvent` 监听同步/记录/账号事件。
- 设计系统：`src/styles/tokens.css` 浅色暖纸令牌；36px 浅色标题栏内置品牌与胶囊导航（数据 / 图鉴 / 设置），页头标题与同步信息同行；主操作/选中态使用青色 `#099da1` 配白色文字；无深色模式、无外部字体或远程图片请求。
- 时间跨度信息来自 `GachaSummary.recordCount/firstRecordAt/lastRecordAt/spanDays`，在抽卡分析页顶部展示。
- 演示桥 `src/lib/demo.ts`：非 Tauri 环境用静态真实数据 + Vite 内置资源中间件预览；新增命令/DTO 时需同步 demo 分支。

## 7. 测试与质量门

| 层 | 命令 | 当前规模/覆盖 |
| --- | --- | --- |
| 数据校验 | `npm run data:validate` | schema/资源/卡池/规则/重叠/空档 |
| 数据审计 | `npm run data:audit`（`--online` 比对官方 Bilibili 公告） | 目录一致、版本时间线、阶段配对、主视觉、覆盖项、线上缺失/标题/四星差异 |
| 数据测试 | `npm run test:data` | 33 项：解析、周年、校验门槛、快照、主视觉预算、1.0–4.0 审计回归、Bilibili 解析/比对 |
| Rust | `cargo test` / `clippy -D warnings` / `fmt --check` | 126 项：链接/日志/拉取/合并、归属/共识/链缺口/矛盾、DTO、旧版助手导入、安全回归 |
| 前端 | `npm test` / `npm run build` | 46 项：三入口、分析页、同步弹层、图鉴与版本筛选、设置、旧版同步、无深色模式 |
| 发版脚本 | `npm run test:release` | 19 项：prepare/check/ship/wait/abort 与 Notes 校验 |
| 桌面 | `npm run tauri build -- --debug --no-bundle` | 生成调试版 exe |

## 8. 扩展入口

- **新游戏版本 / 新卡池**：按 [VERSION_UPDATE.md](./VERSION_UPDATE.md) 运行 `npm run data:update -- --online`，处理审计报出的缺失/差异，复测并构建。
- **新池类型或新规则**：同时修改 `pool-types.mjs`、`catalog.rs` 校验、`rules.rs`/`attribution.rs` 与 Rust 测试、`src/lib/pools.ts` 分组与展示；不要只在前端特判。
- **新数据来源**：在 `sources/` 增加适配器 → 在 `build-catalog.mjs` 合并并登记 `sources` → 在 `validate.mjs`/`audit.mjs` 加一致性门槛 → 更新 `credits`。
- **新导入格式**：在 `import_export.rs` 解析并登记格式/安全校验；旧版助手单独走 `legacy.rs`，旧版本应用数据目录走 `app_restore.rs` 并复用预检/应用流程。
