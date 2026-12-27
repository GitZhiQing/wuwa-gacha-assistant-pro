# 版本更新与数据维护工作流

> 目标：游戏发布新版本时，以最少的手工步骤完成「抓取数据 → 校验/审计 → 复核 → 打包」，并让问题在构建期暴露，而不是发给玩家后才发现。
>
> 关联文档：[ARCHITECTURE.md](./ARCHITECTURE.md) · [README](../README.md)

## 0. 一键执行

```bash
# 常规更新：抓取 → 离线审计 → 数据测试
npm run data:update

# 推荐：额外与官方 Bilibili 公告在线比对（发现缺失卡池/标题/四星差异）
npm run data:update -- --online

# 更新并构建调试版 exe（默认不加安装包）
npm run data:update -- --online --build

# 更新并构建 release exe（默认不加安装包；需要安装包时自行追加 tauri 参数）
npm run data:update -- --online --release

# 只审计当前快照（不重新抓取）
npm run data:audit
npm run data:audit -- --online
```

`data:build`（`scripts/refresh-and-build.mjs`）现在等价于 `data:update -- --build`，同样会执行刷新、审计与数据测试。

## 1. 新版本标准流程（不需要改规则引擎）

### 步骤 1：更新并观察输出

在游戏新版本公告/卡池上线后执行：

```bash
npm run data:update -- --online
```

脚本按顺序执行：

1. `tools/data-pipeline/refresh.mjs`：抓取 Nanoka、国际服公告、国服中文公告与维护日期、Bilibili 官方动态及图片；合并 `overrides/overrides.json`；校验并生成目录与内置图片。
2. `tools/data-pipeline/audit.mjs`：离线不变量审计。
3. `tools/data-pipeline/audit.mjs --online`（若带 `--online`）：抓取官方 Bilibili 账号的 `唤取` 动态，解析所有单体卡池公告并和目录比对。
4. `node --test tools/data-pipeline/tests/*.test.mjs`。

重点看日志里的这些行：

- `version maintenance dates=...`：国服维护公告解析数量；若新版本没有增加，见 §3。
- `official zh title mappings=...`：国服卡池标题映射。
- `parsed banners=...`：国际服公告解析数量。
- `titles matched=.../..., entries=...`：Bilibili 简体中文主视觉匹配情况；未匹配标题会直接列出。
- `validation: OK` 与 `coverage gaps`：目录硬校验与时间空档。
- `online audit: ... individual banner posts parsed ... matched ...`：官方单体公告匹配结果。
- `audit OK` 或 `audit FAILED (N issue(s))`：有问题时按输出逐项处理。

### 步骤 2：处理审计报出的问题

`audit.mjs` 常见的失败类型与处理方式：

| 审计输出 | 原因 | 处理 |
| --- | --- | --- |
| `phase ...: N character banner(s) vs M weapon banner(s)` | 某个开始时间下角色池与武器池数量不配对（通常是漏了一个武器复刻池或角色池） | 对照官方公告/Bilibili 动态，把缺失卡池加入 `overrides.banners`（见 §2） |
| `online: banner missing from catalog: ...` | 官方 Bilibili 有单体公告但目录没有 | 把输出中的标题、时间、5★/4★ 直接写成 `overrides.banners` 条目；`--online` 会打印 4★ 名单方便复制 |
| `online: title mismatch ...` | 目录中文标题与官方标题不一致（例如用角色名替代了官方池名） | 在 `overrides.bannerTitleZh` 中把对应 `titleEn` 映射改为官方标题（wiki 备用映射 key 如有需要同步改） |
| `online: 4★ mismatch ...` | 该卡池四星名单与官方单体公告不同（复刻池常见） | 在对应 `overrides.banners` 条目显式填写 `upFour`；若是自动来源解析错误，优先修来源/解析器 |
| `Bilibili visual titles unmatched` | 新卡池标题没有匹配到官方动态图片 | 检查 `sources/bilibili.mjs` 的 `TITLE_ALIASES`；或添加 `overrides.wikiBannerImages` 本地备用图 |
| `version-launch start ... expected ...` | 版本首发卡池开始时间不等于官方维护开始时间 | 检查国服维护公告解析/该卡池的 override `start`；不要手写 10:00，用维护开始时间（通常是 04:00，1.1/1.2 是 06:00） |
| `override banner not emitted in catalog` | override 条目的 poolType/start/upFive 与最终目录对不上（改名/去重后失效） | 修正或删除过期 override，避免继续堆积 |
| `generated fallback covers present` / `key visuals below 1600×900` | 图片缺失、太小或退回了自绘占位 | 检查 Bilibili 动态匹配或补充本地 `wikiBannerImages`/`bannerImageFiles`，重新 refresh |
| `coverage gap` / `unexplained gap` | 某个池类型在 >21 天内没有任何卡池 | 补卡池数据；确实官方无资料才在 `gapAllowances` 声明 |

> 原则：**优先修自动来源/解析器；`overrides.banners` 只补“来源确实缺失”的卡池**。每一条 override 都必须写 `sources` 与 `confirmNote`。

### 步骤 3：核对报告

打开 `data/snapshot/report.json`（或运行 `npm run data:audit` 的摘要）确认：

- `validation.stats`：资源数（resonators / weapons）、卡池条目数（双区）、当期卡池数符合预期；
- `missing_zh_titles`、`unresolved_five`、`unresolved_four`、`official_errors` 为空；
- `bilibili_cn_visuals.matched_titles == titles_total` 且 `unmatched_titles` 为空；
- `version_releases` 包含最新版本且日期/时间正确；
- `validation.gaps` 为空或仅剩明确声明项；
- `upcoming_banners` 只包含尚未开始的新版本卡池；
- `data/snapshot/assets-report.json`：`generated_fallback_covers` 为空、`missing` 为空、`asset_count` 符合预期。

### 步骤 4：人工复核界面

```bash
npm run dev        # 浏览器演示模式（静态示例数据 + 内置真实图片）
npm run tauri dev  # 桌面开发模式（真实本地数据）
```

重点检查：

- 卡池图鉴：新版本筛选、当期卡池条目、主视觉是否为简体中文、UP/四星/时间/版本标签正确；
- 抽卡分析：新版本记录同步/导入后能正确归属；需要时用真实记录（或临时构造记录）验证；
- 设置：卡池数据版本/收录卡池数/内置图片数更新；同步旧版助手/导入仍正常。

### 步骤 5：完整测试与构建

```bash
npm run data:update -- --online            # 最后再确认数据流程全绿
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
cargo fmt --all -- --check
cd ..
npm test
npm run build
npm run data:update -- --online --build    # 或 --release
```

构建完成后启动 debug/release exe 做一次冒烟：新版本卡池、图鉴、设置、同步弹层。

### 步骤 6：同步文档

- `README.md` 与 `README.en/ja/ko.md`：如游戏版本或来源说明变化，更新「数据与声明」、徽章与素材来源描述；如界面变化，重新生成 `docs/images/preview-*.webp`。
- `AGENTS.md` 的「当前状态」：更新应用版本、游戏版本、卡池/资源/图片数量与各项测试数量。
- `docs/ARCHITECTURE.md`：同步测试规模、数据覆盖数字与已变化的架构/界面约定；`NOTICE.md` 同步来源或许可说明。
- 如果新版本涉及新的固定约定（例如新池类型、规则策略、旧的公告格式），在 `docs/VERSION_UPDATE.md` 的 §4 增补说明。
- 不需要手工改 `src-tauri/resources/builtin/*` 与 `data/snapshot/*`：它们由 `refresh.mjs` 生成。

## 2. 新增/修正卡池的 overrides 写法

`tools/data-pipeline/overrides/overrides.json` 的 `banners` 条目示例：

```json
{
  "titleEn": "When Thunder Pours",
  "titleZh": "惊霆雨时节",
  "poolType": 1,
  "kind": "resonator",
  "category": "featured",
  "upFive": ["吟霖"],
  "upFour": ["桃祈", "秋水", "渊武"],
  "start": "2024-06-06T10:00:00+08:00",
  "end": "2024-06-26T12:00:00+08:00",
  "verification": "confirmed",
  "rulePack": "featured-resonator-2026",
  "sources": ["official-bilibili-dynamic"],
  "confirmNote": "国际服公告缺失该卡池；按国服官方 Bilibili 动态对应唤取公告补齐时间、UP 与四星名单。"
}
```

- `poolType`：角色活动 1 / 武器活动 2 / 联动角色 10 / 联动武器 11 / 忆旅角色 12 / 忆旅武器 13 / 周年角色 14 / 周年武器 15。
- `upFive` / `upFour` 可直接写中文名（通过 Nanoka 索引解析），也可写英文名。
- 卡池结束时间如写 `11:59`，目录会加一分钟规范化为 `12:00`；建议直接写规范化时间。
- 版本首发日开始的卡池请使用该版本维护开始时间（`report.version_releases` 中的值），不要猜 10:00。
- 特殊池（联动/忆旅/周年）规则未确认时使用 `rulePack: "provisional-special"`、`verification: "confirmed"`，不要编造硬保底/UP 规则；只有规则经官方确认后才改规则包与测试。
- 同名复刻会用共同 `titleEn` 计算复刻次数；若是不同活动名请保持官方 `titleEn` 独立。

标题修正（`bannerTitleZh`）：

```json
"bannerTitleZh": {
  "Vermillion's Ploy": "炽羽策阵星",
  "Chromatic Prose": "赋彩作长吟",
  "Prevail the Lasting Night": "夜将寒色去"
}
```

Wiki 备用图片（`wikiBannerImages` / `bannerImageFiles`）仅在 Bilibili 官方动态不可用或未匹配时使用；优先级低于 Bilibili 官方动态。新增/重命名标题时记得同步 key，`data:audit` 会检查 key 是否还有对应卡池。

## 3. 数据来源变化时的排查

### 3.1 国服维护日期没有识别到

`refresh.mjs` 会打印 `version maintenance dates=N`。若新版本没有增加，检查：

- 国服 `ArticleMenu.json` 是否出现 `《鸣潮》X.Y版本更新维护预告`；
- 文章正文是否仍包含 `更新维护时间` 与 `YYYY年M月D日HH:MM`；
- 若格式变化，更新 `tools/data-pipeline/sources/cn-titles.mjs` 的解析正则并运行 `test:data`（`parse-banners` 相关测试）。
- 临时兜底：可把该版本开始时间写入 `overrides.banners` 的 `start`（仅影响手动条目；建议还是修来源，这样所有该版本卡池自动一致）。

### 3.2 国际服公告缺失/延迟

国际服网站历史上多次漏发或改写卡池公告（1.0、3.2 一期、3.6–3.8 新角色、大量复刻武器池）。处理顺序：

1. 先确认 `official.mjs` 的 `ARTICLE_SELECT` 与 `parse-banners.mjs` 的标题/日期正则能识别新公告格式；
2. 若公告确实缺失，以国服官方 Bilibili 动态和官方公告为准，把缺失卡池写入 `overrides.banners`（`sources: ["official-bilibili-dynamic"]` 或官方公告来源）；
3. 运行 `npm run data:update -- --online` 确认在线审计 0 缺失。

### 3.3 新角色/武器没有资源图

- 确认 Nanoka 的 `manifest.json` 版本/hotfix 是否已更新（`loadNanoka` 会打印 `version=... hotfix=... resources=...`）。
- 若 Nanoka 尚未更新，先等待来源更新；不要用假资源/自绘封面绕过。`data:audit` 与 `validate` 会报缺失资源/图片。
- 若新卡池标题/角色/武器来自更新但图片预算超限，调整 `build-assets.mjs` 的质量档位或图片编码参数（保持分辨率/预算门槛），不要静默删图。

### 3.4 Bilibili 官方动态图片/搜索不可用

- `sources/bilibili.mjs` 会按月缓存 API 响应；网络/风控异常时刷新会回退到 `wikiBannerImages` 本地备用图或官方公告图，但 `audit --online` 会失败提醒。
- 临时仍可离线完成数据刷新（`--no-cn-art` 或网络恢复后重试）；不要把临时缓存当永久数据，也不要在运行时改为在线抓取。

### 3.5 新版本添加了新池类型或新规则

这不再是纯数据更新，需要代码修改：

1. `tools/data-pipeline/lib/pool-types.mjs`：新增 pool type 与规则包（除非规则已确认，否则保持 `provisional-special` 语义）；
2. `src-tauri/src/catalog.rs`：目录校验门槛（池类型数量/必需字段/rarity/roster 校验）；
3. `src-tauri/src/attribution.rs` / `rules.rs`：归属策略、保底/UP 语义与矛盾检测，以及对应 Rust 测试；
4. `src/lib/pools.ts` / `src/lib/types.ts` / UI 分组：新池在分析页的分组/类型标签/规则文案；
5. 数据管线测试（`catalog-validation` / `snapshot` / `audit`）与 README 说明。

## 4. 构建与回滚

- 数据刷新失败或想重来：修复来源/override 后直接重新运行 `npm run data:update`；构建产物路径与快照会被重新生成。
- `.cache/`（`.cache/data` 与 `.cache/wwdata`）是构建期网络缓存，可安全删除；删除后会重新抓取所有来源（包括 Bilibili 搜索/图片与 Textmap），不包含玩家数据。
- `src-tauri/resources/builtin/assets/`、`catalog/baseline.json`、`data/snapshot/*` 是生成物，**不要手工编辑**；只修改 `sources/`、`lib/`、`overrides/` 后重新生成。
- 玩家数据位于 `%APPDATA%/com.wuwa.gacha-assistant/wuwa-gacha-assistant.sqlite3`；重建应用不会清除玩家数据，应用启动时会按新目录重算归属与统计。

## 5. 维护者提交前检查清单

- [ ] `npm run data:update -- --online` 通过（或只保留已确认的网络外部问题并记录原因）
- [ ] `data/snapshot/report.json`：`unmatched_official_articles` / `missing_zh_titles` / `unresolved_*` / `official_errors` 均为空；`bilibili_cn_visuals` 匹配完整；`version_releases` 含新版本
- [ ] `npm run test:data` 通过
- [ ] `cargo test`、`cargo clippy --all-targets -- -D warnings`、`cargo fmt --all -- --check` 通过
- [ ] `npm test`、`npm run build` 通过
- [ ] 已运行 `npm run data:update -- --online --build`（或 `--release`）并在应用中冒烟新版本
- [ ] README 的数量/验证状态与 `docs/VERSION_UPDATE.md` 的约定已更新（如有变化）
