// Browser-only demo bridge for Vite preview and tests. Production Tauri builds
// always talk to the Rust backend.
import type {
  Account,
  ApplyImportResult,
  AssetStatus,
  Banner,
  BannerDetail,
  BannerList,
  Bootstrap,
  CatalogStatus,
  Codex,
  CodexResource,
  Credits,
  GachaFiveStar,
  GachaGroup,
  GachaOtherRecord,
  GachaStats,
  GachaSummary,
  ImportPreview,
  LegacySyncSummary,
  LogCandidate,
  Overview,
  PendingLink,
  RecordsDto,
  ResolvedAsset,
  Settings,
  SyncState,
  SyncSummary,
} from "./types";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const raw = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const SETTINGS: Settings = {
  theme: "light",
  language: "zh-Hans",
  autoSyncOnCapture: true,
  cloudAutoAssist: true,
  assetAutoDownload: false,
  logCandidates: ["C:\\Games\\Wuthering Waves\\Client\\Saved\\Logs\\Client.log"],
  rememberLinkAccounts: ["acc-demo"],
};

const ACCOUNT: Account = {
  id: "acc-demo",
  label: "主账号",
  playerIdMasked: "••••2345",
  serverIdMasked: "••••9f3a",
  region: "cn",
  regionLabel: "国服",
  timezone: "Asia/Shanghai",
  createdAt: iso(now - 60 * DAY),
  lastFullSyncAt: iso(now - 2 * HOUR),
  hasActiveLink: true,
  hasRememberedLink: true,
  recordCount: 0,
};

const CATALOG: CatalogStatus = {
  sequence: 2026122601,
  catalogVersion: "2026.12.26.1",
  schemaVersion: 2,
  gameVersion: "4.0",
  publishedAt: iso(now - 3 * HOUR),
  installedAt: iso(now - 3 * HOUR),
  source: "baseline",
  degraded: false,
  updateConfigured: false,
  poolTypesCount: 15,
  bannersCount: 400,
  resourcesCount: 195,
  resonatorsCount: 67,
  weaponsCount: 128,
};

const ASSETS: AssetStatus = {
  configured: false,
  installed: null,
  assetsCount: 0,
  resonatorsCount: 0,
  weaponsCount: 0,
  bannersCount: 0,
  cacheBytes: 0,
  cacheLimitBytes: 300 * 1024 * 1024,
  lastError: null,
  downloading: false,
  localArtDir: "C:\\Users\\Demo\\AppData\\Roaming\\com.wuwa.gacha-assistant\\art",
  localArtFiles: 0,
  builtinAssets: 662,
  builtinResonators: 67,
  builtinWeapons: 128,
  builtinBanners: 400,
};

const DEMO_CREDITS: Credits = {
  copyright:
    "本应用是非商业同人工具，与库洛游戏不存在隶属、授权或认可关系。《鸣潮》名称、角色、武器与游戏美术归库洛游戏所有。",
  updatedAt: iso(now - 3 * HOUR),
  sources: [
    {
      id: "official-announcements",
      name: "鸣潮官方网站公告",
      kind: "official",
      url: "https://wutheringwaves.kurogames.com/",
      usage: "卡池排期、UP 信息、规则说明、卡池主视觉",
    },
    {
      id: "official-bilibili-dynamic",
      name: "鸣潮官方 Bilibili 动态",
      kind: "official",
      url: "https://space.bilibili.com/1955897084",
      usage: "全部非标准卡池的官方简体中文主视觉（构建时按卡池标题检索官方账号公开动态并重新压缩）",
      note: "库洛游戏官方 B 站账号公开动态图片；仅用于个人非商业同人展示。",
    },
    {
      id: "official-cn-announcements",
      name: "鸣潮官方中文公告",
      kind: "official",
      url: "https://mc.kurogames.com/",
      usage: "卡池中文标题、版本内容说明",
    },
    {
      id: "official-standard-banner-art",
      name: "常驻卡池官方宣传图",
      kind: "official",
      url: "https://wutheringwaves.kurogames.com/",
      usage: "角色常驻唤取（海上共潮生）与武器常驻唤取（冬烟系列）主视觉（卡面标题简体中文本地化）",
      note: "官方公开宣传图，经公开媒体收录；卡面标题按官方中文名称做简体中文本地化，仅用于个人非商业同人展示。",
    },
    {
      id: "bwiki",
      name: "鸣潮 BWIKI（哔哩哔哩 Wiki）",
      kind: "community-wiki",
      url: "https://wiki.biligame.com/wutheringwaves/",
      usage: "15 个历史卡池标题的官方简体中文主视觉（B 站官方动态不可用时的本地回退）",
      note: "社区 Wiki 收录的库洛游戏官方宣传图；站点文本遵循 CC BY-NC-SA 4.0，游戏美术版权归库洛游戏所有；仅用于个人非商业同人展示。",
    },
    {
      id: "gamekee",
      name: "GameKee 鸣潮 Wiki",
      kind: "community-wiki",
      url: "https://www.gamekee.com/mc/631088.html",
      usage: "5 个历史卡池标题的官方简体中文主视觉（B 站官方动态不可用时的本地回退）",
      note: "社区 Wiki 收录的库洛游戏官方宣传图；仅用于个人非商业同人展示。",
    },
    {
      id: "nanoka",
      name: "Nanoka",
      kind: "community",
      url: "https://static.nanoka.cc/",
      usage: "角色/武器名称、图标、立绘（构建时拉取并重新压缩）",
      note: "非官方社区数据索引，无明示开源再分发许可；仅在本机非商业同人应用中展示。",
    },
    {
      id: "datamine",
      name: "Arikatsu/WutheringWaves_Data",
      kind: "community-cross-check",
      url: "https://github.com/Arikatsu/WutheringWaves_Data",
      usage: "仅构建期校对历史缺口与中文卡池标题，不随应用分发原始数据",
    },
    {
      id: "manual",
      name: "人工校对",
      kind: "manual",
      url: "https://wutheringwaves.kurogames.com/",
      usage: "官方正文未覆盖的联动复刻日期等少量条目，逐条登记来源",
    },
  ],
  removal:
    "若权利方或来源方对某素材有异议，请通过项目发布仓库联系维护者；相应素材会在下一次数据刷新中移除并回退为自绘占位图，无需客户端改版。",
};

const RESOURCE_META: Record<number, { kind: "resonator" | "weapon"; rarity: number; zh: string; en: string }> = {
  1213: { kind: "resonator", rarity: 5, zh: "安娜", en: "Anna" },
  1210: { kind: "resonator", rarity: 5, zh: "爱弥斯", en: "Aemeath" },
  1209: { kind: "resonator", rarity: 5, zh: "莫宁", en: "Mornye" },
  1511: { kind: "resonator", rarity: 5, zh: "露西", en: "Lucy" },
  1308: { kind: "resonator", rarity: 5, zh: "丽贝卡", en: "Rebecca" },
  1108: { kind: "resonator", rarity: 5, zh: "绯雪", en: "Hiyuki" },
  1110: { kind: "resonator", rarity: 5, zh: "穗穗", en: "Suisui" },
  1503: { kind: "resonator", rarity: 5, zh: "维里奈", en: "Verina" },
  1203: { kind: "resonator", rarity: 5, zh: "安可", en: "Encore" },
  1301: { kind: "resonator", rarity: 5, zh: "卡卡罗", en: "Calcharo" },
  1104: { kind: "resonator", rarity: 5, zh: "凌阳", en: "Lingyang" },
  1405: { kind: "resonator", rarity: 5, zh: "鉴心", en: "Jianxin" },
  1202: { kind: "resonator", rarity: 4, zh: "炽霞", en: "Chixia" },
  1204: { kind: "resonator", rarity: 4, zh: "莫特斐", en: "Mortefi" },
  1504: { kind: "resonator", rarity: 4, zh: "灯灯", en: "Lumi" },
  1106: { kind: "resonator", rarity: 4, zh: "釉瑚", en: "Youhu" },
  1601: { kind: "resonator", rarity: 4, zh: "桃祈", en: "Taoqi" },
  1602: { kind: "resonator", rarity: 4, zh: "丹瑾", en: "Danjin" },
  1103: { kind: "resonator", rarity: 4, zh: "白芷", en: "Baizhi" },
  1303: { kind: "resonator", rarity: 4, zh: "渊武", en: "Yuanwu" },
  21020076: { kind: "weapon", rarity: 5, zh: "永远的启明星", en: "Everbright Polestar" },
  21050126: { kind: "weapon", rarity: 5, zh: "魇欲", en: "Nightmare's Desire" },
  21010066: { kind: "weapon", rarity: 5, zh: "宙算仪轨", en: "Starfield Calibrator" },
  21010015: { kind: "weapon", rarity: 5, zh: "浩境粼光", en: "Lustrous Razor" },
  21020015: { kind: "weapon", rarity: 5, zh: "千古洑流", en: "Emerald of Genesis" },
  21030015: { kind: "weapon", rarity: 5, zh: "停驻之烟", en: "Static Mist" },
  21040015: { kind: "weapon", rarity: 5, zh: "擎渊怒涛", en: "Abyss Surges" },
  21050015: { kind: "weapon", rarity: 5, zh: "漪澜浮录", en: "Cosmic Ripples" },
  21010024: { kind: "weapon", rarity: 4, zh: "异响空灵", en: "Discord" },
  21020044: { kind: "weapon", rarity: 4, zh: "不归孤军", en: "Commando of Conviction" },
  21050044: { kind: "weapon", rarity: 4, zh: "今州守望", en: "Jinzhou Keeper" },
};

function ref(id: number) {
  const meta = RESOURCE_META[id];
  return { id, name: meta?.zh ?? `角色 ${id}`, kind: meta?.kind ?? "resonator", rarity: meta?.rarity ?? 4 };
}

function makeBanner(input: {
  id: string;
  poolTypeId: number;
  poolTypeName: string;
  title: string;
  startsAt: string;
  endsAt: string;
  phase: Banner["phase"];
  version?: string;
  five: number[];
  four?: number[];
  rulePackId: string;
  ruleStatus: Banner["ruleStatus"];
  runKind?: Banner["runKind"];
  rerunOrdinal?: number | null;
  verification?: string;
}): Banner {
  const runKind = input.runKind ?? "debut";
  const runKindLabel = runKind === "debut" ? "首次" : runKind === "rerun" ? "复刻" : "特殊";
  return {
    id: input.id,
    poolTypeId: input.poolTypeId,
    poolTypeName: input.poolTypeName,
    region: "cn",
    version: input.version ?? "4.0",
    title: input.title,
    runKind,
    runKindLabel,
    rerunOrdinal: input.rerunOrdinal ?? null,
    rerunLabel: runKind === "rerun" ? `第 ${input.rerunOrdinal ?? 1} 次复刻` : runKind === "special" ? "特殊卡池" : "首次",
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    verification: input.verification ?? "confirmed",
    rulePackId: input.rulePackId,
    ruleStatus: input.ruleStatus,
    ruleStatusLabel: input.ruleStatus === "confirmed" ? "规则已确认" : "规则待确认",
    featuredFiveStarIds: input.five,
    featuredFourStarIds: input.four ?? [],
    featuredFiveStars: input.five.map(ref),
    featuredFourStars: (input.four ?? []).map(ref),
    sources: [
      {
        id: "demo-official",
        kind: "official",
        url: "https://wutheringwaves.kurogames.com/",
        retrievedAt: iso(now - DAY),
      },
    ],
    hasAttribution: input.poolTypeId === 1 && input.phase === "current",
    phase: input.phase,
  };
}

const BANNER_ANNA = makeBanner({
  id: "cn-night-drowned-in-crimson-2026-12-22",
  poolTypeId: 1,
  poolTypeName: "角色活动唤取",
  title: "沉溺猩红夜色",
  startsAt: iso(now - 4 * DAY),
  endsAt: iso(now + 10 * DAY),
  phase: "current",
  five: [1213],
  four: [1202, 1204, 1504],
  rulePackId: "featured-resonator-2026",
  ruleStatus: "confirmed",
});

const BANNER_AEMEATH = makeBanner({
  id: "cn-take-flight-in-spring-2026-12-22",
  poolTypeId: 1,
  poolTypeName: "角色活动唤取",
  title: "飞星自春天启航",
  startsAt: iso(now - 4 * DAY),
  endsAt: iso(now + 10 * DAY),
  phase: "current",
  five: [1210],
  four: [1202, 1204, 1504],
  rulePackId: "featured-resonator-2026",
  ruleStatus: "confirmed",
  runKind: "rerun",
  rerunOrdinal: 2,
});

const BANNER_POLARIS = makeBanner({
  id: "cn-everbright-polestar-2026-12-22",
  poolTypeId: 2,
  poolTypeName: "武器活动唤取",
  title: "永远的启明星",
  startsAt: iso(now - 4 * DAY),
  endsAt: iso(now + 10 * DAY),
  phase: "current",
  five: [21020076],
  four: [21010024, 21020044, 21050044],
  rulePackId: "featured-weapon-2026",
  ruleStatus: "confirmed",
  runKind: "rerun",
  rerunOrdinal: 2,
});

const BANNER_LUCY = makeBanner({
  id: "cn-dreaming-upon-the-moon-2026-12-22",
  poolTypeId: 10,
  poolTypeName: "角色联动唤取",
  title: "梦 行于月畔",
  startsAt: iso(now - 4 * DAY),
  endsAt: iso(now + 36 * DAY),
  phase: "current",
  five: [1511],
  four: [1504, 1106, 1601],
  rulePackId: "collab-resonator-2026",
  ruleStatus: "confirmed",
  runKind: "rerun",
  rerunOrdinal: 1,
  verification: "provisional",
});

const BANNER_STD_RES = makeBanner({
  id: "cn-standard-resonator-2026",
  poolTypeId: 3,
  poolTypeName: "角色常驻唤取",
  title: "角色常驻唤取",
  startsAt: "2024-05-23T10:00:00+08:00",
  endsAt: "2099-12-31T23:59:59+08:00",
  phase: "current",
  version: "常驻",
  five: [1503, 1203, 1301, 1104, 1405],
  rulePackId: "standard-resonator-2026",
  ruleStatus: "confirmed",
  runKind: "special",
});

const BANNER_STD_WEP = makeBanner({
  id: "cn-standard-weapon-2026",
  poolTypeId: 4,
  poolTypeName: "武器常驻唤取",
  title: "武器常驻唤取",
  startsAt: "2024-05-23T10:00:00+08:00",
  endsAt: "2099-12-31T23:59:59+08:00",
  phase: "current",
  version: "常驻",
  five: [21010015, 21020015, 21030015, 21040015, 21050015],
  rulePackId: "standard-weapon-2026",
  ruleStatus: "confirmed",
  runKind: "special",
});

const BANNER_SNOW = makeBanner({
  id: "cn-thousand-futures-mirrored-in-snow-2026-12-03",
  poolTypeId: 1,
  poolTypeName: "角色活动唤取",
  title: "雪色所映千般未来",
  startsAt: iso(now - 27 * DAY),
  endsAt: iso(now - 11 * DAY),
  phase: "ended",
  version: "3.8",
  five: [1108],
  four: [1602, 1103, 1303],
  rulePackId: "featured-resonator-2026",
  ruleStatus: "confirmed",
  runKind: "rerun",
  rerunOrdinal: 2,
});

const BANNER_SUISUI = makeBanner({
  id: "cn-blessings-from-dewy-winds-2026-12-03",
  poolTypeId: 1,
  poolTypeName: "角色活动唤取",
  title: "斟雨祝荷风",
  startsAt: iso(now - 27 * DAY),
  endsAt: iso(now - 11 * DAY),
  phase: "ended",
  version: "3.8",
  five: [1110],
  four: [1602, 1103, 1303],
  rulePackId: "featured-resonator-2026",
  ruleStatus: "confirmed",
  runKind: "rerun",
  rerunOrdinal: 1,
});

const HISTORY_BANNERS = [
  makeBanner({
    id: "cn-distant-may-the-starlights-be-2026-01-15",
    poolTypeId: 1,
    poolTypeName: "角色活动唤取",
    title: "纵使星光于无穷远",
    startsAt: "2026-01-15T10:00:00+08:00",
    endsAt: "2026-02-05T03:59:59+08:00",
    phase: "ended",
    version: "3.0",
    five: [1209],
    four: [1202, 1602, 1103],
    rulePackId: "featured-resonator-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-take-flight-in-spring-2026-02-05",
    poolTypeId: 1,
    poolTypeName: "角色活动唤取",
    title: "飞星自春天启航",
    startsAt: "2026-02-05T04:00:00+08:00",
    endsAt: "2026-02-26T10:00:00+08:00",
    phase: "ended",
    version: "3.1",
    five: [1210],
    four: [1202, 1204, 1504],
    rulePackId: "featured-resonator-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-everbright-polestar-2026-02-05",
    poolTypeId: 2,
    poolTypeName: "武器活动唤取",
    title: "永远的启明星",
    startsAt: "2026-02-05T04:00:00+08:00",
    endsAt: "2026-02-26T10:00:00+08:00",
    phase: "ended",
    version: "3.1",
    five: [21020076],
    four: [21010024, 21020044, 21050044],
    rulePackId: "featured-weapon-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-starfield-calibrator-2026-01-15",
    poolTypeId: 2,
    poolTypeName: "武器活动唤取",
    title: "宙算仪轨",
    startsAt: "2026-01-15T10:00:00+08:00",
    endsAt: "2026-02-05T03:59:59+08:00",
    phase: "ended",
    version: "3.0",
    five: [21010066],
    four: [21010024, 21020044, 21050044],
    rulePackId: "featured-weapon-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-thousand-futures-mirrored-in-snow-2026-04-30",
    poolTypeId: 1,
    poolTypeName: "角色活动唤取",
    title: "雪色所映千般未来",
    startsAt: "2026-04-30T10:00:00+08:00",
    endsAt: "2026-05-21T10:00:00+08:00",
    phase: "ended",
    version: "3.3",
    five: [1108],
    four: [1103, 1602, 1303],
    rulePackId: "featured-resonator-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-dreaming-upon-the-moon-2026-06-08",
    poolTypeId: 10,
    poolTypeName: "角色联动唤取",
    title: "梦 行于月畔",
    startsAt: "2026-06-08T04:00:00+08:00",
    endsAt: "2026-06-29T10:00:00+08:00",
    phase: "ended",
    version: "3.4",
    five: [1511],
    four: [1504, 1106, 1601],
    rulePackId: "collab-resonator-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-rekindled-embers-of-rage-2026-06-08",
    poolTypeId: 1,
    poolTypeName: "角色活动唤取",
    title: "怒 烬中重燃",
    startsAt: "2026-06-08T04:00:00+08:00",
    endsAt: "2026-06-29T10:00:00+08:00",
    phase: "ended",
    version: "3.4",
    five: [1308],
    four: [1504, 1106, 1601],
    rulePackId: "featured-resonator-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-blessings-from-dewy-winds-2026-07-30",
    poolTypeId: 1,
    poolTypeName: "角色活动唤取",
    title: "斟雨祝荷风",
    startsAt: "2026-07-30T10:00:00+08:00",
    endsAt: "2026-08-20T10:00:00+08:00",
    phase: "ended",
    version: "3.5",
    five: [1110],
    four: [1103, 1204, 1504],
    rulePackId: "featured-resonator-2026",
    ruleStatus: "confirmed",
  }),
  makeBanner({
    id: "cn-nightmares-desire-2026-12-22",
    poolTypeId: 2,
    poolTypeName: "武器活动唤取",
    title: "魇欲",
    startsAt: iso(now - 4 * DAY),
    endsAt: iso(now + 10 * DAY),
    phase: "current",
    five: [21050126],
    four: [21010024, 21020044, 21050044],
    rulePackId: "featured-weapon-2026",
    ruleStatus: "confirmed",
  }),
];

const ALL_BANNERS = [
  BANNER_ANNA,
  BANNER_AEMEATH,
  BANNER_POLARIS,
  BANNER_LUCY,
  BANNER_SNOW,
  BANNER_SUISUI,
  ...HISTORY_BANNERS,
  BANNER_STD_RES,
  BANNER_STD_WEP,
];

function five(input: {
  id: number;
  resourceId: number;
  banner: Banner | null;
  poolTypeId: number;
  poolTypeName: string;
  atMs: number;
  cost: number | null;
  costMin?: number | null;
  outcome: GachaFiveStar["outcome"];
  outcomeLabel: string;
  isLoss?: boolean;
  guaranteeBefore?: GachaFiveStar["guaranteeBefore"];
  inferenceState?: GachaFiveStar["inferenceState"];
  reasonsText?: string[];
}): GachaFiveStar {
  const meta = RESOURCE_META[input.resourceId];
  return {
    recordId: input.id,
    resourceId: input.resourceId,
    name: meta?.zh ?? `角色 ${input.resourceId}`,
    kind: meta?.kind ?? "resonator",
    rarity: meta?.rarity ?? 5,
    poolTypeId: input.poolTypeId,
    poolTypeName: input.poolTypeName,
    bannerId: input.banner?.id ?? null,
    bannerTitle: input.banner?.title ?? null,
    pulledAtRaw: raw(input.atMs),
    pulledAtUtc: iso(input.atMs),
    cost: input.cost,
    costMin: input.costMin ?? null,
    outcome: input.outcome,
    outcomeLabel: input.outcomeLabel,
    isLoss: Boolean(input.isLoss),
    guaranteeBefore: input.guaranteeBefore ?? null,
    inferenceState: input.inferenceState ?? "confirmed",
    reasons: input.inferenceState && input.inferenceState !== "confirmed" ? ["other"] : [],
    reasonsText: input.reasonsText ?? [],
    units: 1,
  };
}

function other(id: number, resourceId: number, quality: number, banner: Banner, atMs: number): GachaOtherRecord {
  const meta = RESOURCE_META[resourceId];
  return {
    recordId: id,
    resourceId,
    name: meta?.zh ?? `记录 ${resourceId}`,
    kind: meta?.kind ?? "resonator",
    quality,
    units: 1,
    poolTypeId: banner.poolTypeId,
    poolTypeName: banner.poolTypeName,
    bannerTitle: banner.title,
    pulledAtRaw: raw(atMs),
    pulledAtUtc: iso(atMs),
  };
}

const featuredFive: GachaFiveStar[] = [
  five({ id: 101, resourceId: 1213, banner: BANNER_ANNA, poolTypeId: 1, poolTypeName: "角色活动唤取", atMs: now - 6 * HOUR, cost: 12, outcome: "featured", outcomeLabel: "UP", guaranteeBefore: "large" }),
  five({ id: 102, resourceId: 1503, banner: BANNER_ANNA, poolTypeId: 1, poolTypeName: "角色活动唤取", atMs: now - 1 * DAY, cost: 68, outcome: "standard", outcomeLabel: "歪", isLoss: true, guaranteeBefore: "small" }),
  five({ id: 103, resourceId: 1213, banner: BANNER_ANNA, poolTypeId: 1, poolTypeName: "角色活动唤取", atMs: now - 2 * DAY, cost: 56, outcome: "featured", outcomeLabel: "UP", guaranteeBefore: "small" }),
  five({ id: 104, resourceId: 1301, banner: BANNER_ANNA, poolTypeId: 1, poolTypeName: "角色活动唤取", atMs: now - 3 * DAY, cost: 74, outcome: "standard", outcomeLabel: "歪", isLoss: true, guaranteeBefore: "small" }),
  five({ id: 105, resourceId: 1213, banner: BANNER_ANNA, poolTypeId: 1, poolTypeName: "角色活动唤取", atMs: now - 3 * DAY - 4 * HOUR, cost: 32, outcome: "featured", outcomeLabel: "UP", guaranteeBefore: "large" }),
  five({ id: 106, resourceId: 1108, banner: BANNER_SNOW, poolTypeId: 1, poolTypeName: "角色活动唤取", atMs: now - 380 * DAY, cost: 45, outcome: "featured", outcomeLabel: "UP", guaranteeBefore: "small" }),
];

const featuredOther: GachaOtherRecord[] = [
  other(301, 1202, 4, BANNER_ANNA, now - 10 * HOUR),
  other(302, 1204, 4, BANNER_ANNA, now - 30 * HOUR),
  other(303, 1504, 4, BANNER_ANNA, now - 54 * HOUR),
  other(304, 1202, 4, BANNER_ANNA, now - 8 * HOUR),
];

const weaponFive: GachaFiveStar[] = [
  five({ id: 201, resourceId: 21020076, banner: BANNER_POLARIS, poolTypeId: 2, poolTypeName: "武器活动唤取", atMs: now - 8 * HOUR, cost: 12, outcome: "featured", outcomeLabel: "UP", guaranteeBefore: "featured_guaranteed" }),
  five({ id: 202, resourceId: 21020076, banner: BANNER_POLARIS, poolTypeId: 2, poolTypeName: "武器活动唤取", atMs: now - 2 * DAY, cost: 55, outcome: "featured", outcomeLabel: "UP", guaranteeBefore: "featured_guaranteed" }),
];

const collabFive: GachaFiveStar[] = [
  five({
    id: 401,
    resourceId: 1511,
    banner: BANNER_LUCY,
    poolTypeId: 10,
    poolTypeName: "角色联动唤取",
    atMs: now - 2 * DAY,
    cost: 40,
    outcome: "featured",
    outcomeLabel: "UP",
    guaranteeBefore: "small",
  }),
];

const standardFive: GachaFiveStar[] = [
  five({ id: 501, resourceId: 1503, banner: BANNER_STD_RES, poolTypeId: 3, poolTypeName: "角色常驻唤取", atMs: now - 5 * DAY, cost: 42, outcome: "not_applicable", outcomeLabel: "常驻", guaranteeBefore: null }),
];

function computeStats(
  totalPulls: number,
  fives: GachaFiveStar[],
  options: { standard?: boolean; provisional?: boolean } = {},
): GachaStats {
  let up = 0;
  let loss = 0;
  let guaranteed = 0;
  let unknown = 0;
  let unclassified = 0;
  let standardFive = 0;
  let exactSum = 0;
  let exactCount = 0;
  let minSum = 0;
  let minCount = 0;
  let featuredCharacterCount = 0;
  let characterFiveCount = 0;
  let characterExactSum = 0;
  let characterExactCount = 0;
  let characterMinSum = 0;
  let characterMinCount = 0;
  for (const f of fives) {
    if (options.provisional) {
      unclassified += 1;
    } else if (options.standard) {
      standardFive += 1;
    } else if (f.isLoss) {
      loss += 1;
    } else if (f.outcome === "featured") {
      if (f.poolTypeId === 2) guaranteed += 1;
      else up += 1;
    } else {
      unknown += 1;
    }
    const characterPool =
      !options.standard && !options.provisional && f.kind === "resonator" && f.poolTypeId !== 3;
    if (characterPool) {
      characterFiveCount += 1;
      if (!f.isLoss && f.outcome === "featured") featuredCharacterCount += 1;
    }
    if (f.cost !== null) {
      exactSum += f.cost;
      exactCount += 1;
      if (characterPool) {
        characterExactSum += f.cost;
        characterExactCount += 1;
      }
    } else if (f.costMin !== null) {
      minSum += f.costMin;
      minCount += 1;
      if (characterPool) {
        characterMinSum += f.costMin;
        characterMinCount += 1;
      }
    }
  }
  const totalCosted = exactCount + minCount;
  const featuredTotal = up + guaranteed;
  const coinClassified = up + loss;
  const exactAll = exactCount === fives.length && fives.length > 0;
  const characterCosted = characterExactCount + characterMinCount;
  return {
    totalPulls,
    fiveStarCount: fives.length,
    upCount: up,
    lossCount: loss,
    guaranteedFeaturedCount: guaranteed,
    unknownCount: unknown,
    unclassifiedCount: unclassified,
    standardFiveStarCount: standardFive,
    averageFiveStarPulls: exactCount > 0 ? exactSum / exactCount : null,
    averageFiveStarPullsMin: totalCosted > 0 ? (exactSum + minSum) / totalCosted : null,
    knownCostCount: totalCosted,
    averageUpPulls: featuredTotal > 0 && exactAll ? exactSum / featuredTotal : null,
    averageUpPullsMin: featuredTotal > 0 && totalCosted > 0 ? (exactSum + minSum) / featuredTotal : null,
    featuredCharacterCount,
    averageFeaturedCharacterPulls:
      featuredCharacterCount > 0 && characterMinCount === 0 && characterExactCount === characterFiveCount
        ? characterExactSum / featuredCharacterCount
        : null,
    averageFeaturedCharacterPullsMin:
      featuredCharacterCount > 0 && characterCosted > 0
        ? (characterExactSum + characterMinSum) / featuredCharacterCount
        : null,
    lossRate: coinClassified > 0 && guaranteed === 0 ? loss / coinClassified : null,
    upRate: coinClassified > 0 && guaranteed === 0 ? up / coinClassified : null,
    inference: options.provisional
      ? { state: "facts_only", reasons: ["rule_unconfirmed"], reasonsText: ["规则待确认"] }
      : { state: "confirmed", reasons: [], reasonsText: [] },
  };
}

const GROUP_FEATURED: GachaGroup = {
  key: "featured-resonator",
  label: "限定角色池",
  poolTypeIds: [1],
  stats: computeStats(324, featuredFive),
  currentPity: 37,
  currentPityMin: null,
  hardPity: 80,
  guarantee: "small",
  ruleStatus: "confirmed",
  ruleStatusLabel: "规则已确认",
  fiveStars: featuredFive,
  otherRecords: featuredOther,
};

const GROUP_WEAPON: GachaGroup = {
  key: "featured-weapon",
  label: "专武池",
  poolTypeIds: [2],
  stats: computeStats(80, weaponFive),
  currentPity: 13,
  currentPityMin: null,
  hardPity: 80,
  guarantee: "featured_guaranteed",
  ruleStatus: "confirmed",
  ruleStatusLabel: "规则已确认",
  fiveStars: weaponFive,
  otherRecords: [],
};

const GROUP_COLLAB: GachaGroup = {
  key: "collab-resonator",
  label: "联动角色池",
  poolTypeIds: [10],
  stats: computeStats(40, collabFive),
  currentPity: 0,
  currentPityMin: null,
  hardPity: 80,
  guarantee: "small",
  ruleStatus: "confirmed",
  ruleStatusLabel: "规则已确认",
  fiveStars: collabFive,
  otherRecords: [],
};

const GROUP_STANDARD: GachaGroup = {
  key: "standard",
  label: "常驻池",
  poolTypeIds: [3, 4],
  stats: computeStats(50, standardFive, { standard: true }),
  currentPity: 8,
  currentPityMin: null,
  hardPity: 80,
  guarantee: null,
  ruleStatus: "confirmed",
  ruleStatusLabel: "规则已确认",
  fiveStars: standardFive,
  otherRecords: [],
};

const EMPTY_GROUP = (key: string, label: string, poolTypeIds: number[]): GachaGroup => ({
  key,
  label,
  poolTypeIds,
  stats: computeStats(0, []),
  currentPity: null,
  currentPityMin: null,
  hardPity: 80,
  guarantee: null,
  ruleStatus: "confirmed",
  ruleStatusLabel: "规则已确认",
  fiveStars: [],
  otherRecords: [],
});

const GROUPS: GachaGroup[] = [
  GROUP_FEATURED,
  GROUP_WEAPON,
  GROUP_COLLAB,
  EMPTY_GROUP("collab-weapon", "联动武器池", [11]),
  EMPTY_GROUP("reverb", "忆旅池", [12, 13]),
  GROUP_STANDARD,
  EMPTY_GROUP("other", "其他池", [5, 6, 7, 8, 9, 14, 15]),
];

const TOTALS: GachaStats = (() => {
  const allFives = [...featuredFive, ...weaponFive, ...collabFive, ...standardFive];
  const base = computeStats(494, allFives);
  return {
    ...base,
    totalPulls: 494,
    fiveStarCount: allFives.length,
    upCount: 5,
    lossCount: 2,
    guaranteedFeaturedCount: 2,
    unknownCount: 0,
    unclassifiedCount: 0,
    standardFiveStarCount: 1,
    inference: { state: "confirmed", reasons: [], reasonsText: [] },
  };
})();

const SUMMARY: GachaSummary = {
  account: ACCOUNT,
  totals: TOTALS,
  groups: GROUPS,
  currentBanners: [BANNER_AEMEATH, BANNER_ANNA, BANNER_POLARIS, BANNER_LUCY, BANNER_STD_RES, BANNER_STD_WEP],
  catalogVersion: CATALOG.catalogVersion,
  gameVersion: CATALOG.gameVersion,
  recordCount: 494,
  firstRecordAt: raw(now - 380 * DAY),
  lastRecordAt: raw(now - 6 * HOUR),
  spanDays: 381,
};

function buildCodex(): Codex {
  const bannerIds = new Map<number, string[]>();
  for (const banner of ALL_BANNERS) {
    for (const id of [...banner.featuredFiveStarIds, ...banner.featuredFourStarIds]) {
      const list = bannerIds.get(id) ?? [];
      if (!list.includes(banner.id)) list.push(banner.id);
      bannerIds.set(id, list);
    }
  }
  const standardIds = new Set([
    ...BANNER_STD_RES.featuredFiveStarIds,
    ...BANNER_STD_WEP.featuredFiveStarIds,
  ]);
  const resources: CodexResource[] = Object.entries(RESOURCE_META).map(([idText, meta]) => {
    const id = Number(idText);
    return {
      id,
      kind: meta.kind,
      rarity: meta.rarity,
      name: meta.zh,
      nameEn: meta.en,
      aliases: [meta.en, meta.zh],
      bannerIds: bannerIds.get(id) ?? [],
      standard: standardIds.has(id),
    };
  });
  return {
    region: "cn",
    catalogVersion: CATALOG.catalogVersion,
    gameVersion: CATALOG.gameVersion,
    banners: ALL_BANNERS,
    resources,
  };
}

const CODEX = buildCodex();

const DEMO_LOGS: LogCandidate[] = [
  {
    path: "C:\\Games\\Wuthering Waves\\Client\\Saved\\Logs\\Client.log",
    exists: true,
    userAdded: true,
    watched: true,
  },
];

function makeSummary(result: SyncSummary["result"]): SyncSummary {
  const finished = iso(Date.now());
  return {
    accountId: "acc-demo",
    provider: "log",
    result,
    errorClass: null,
    errorDetailRedacted: null,
    pools: [
      { poolTypeId: 1, poolTypeKey: "featured_resonator", poolTypeName: "角色活动唤取", status: "ok", recordsInSnapshot: 214, inserted: 0, errorClass: null, errorDetailRedacted: null },
      { poolTypeId: 2, poolTypeKey: "featured_weapon", poolTypeName: "武器活动唤取", status: "ok", recordsInSnapshot: 80, inserted: 0, errorClass: null, errorDetailRedacted: null },
      { poolTypeId: 3, poolTypeKey: "standard_resonator", poolTypeName: "角色常驻唤取", status: "ok", recordsInSnapshot: 50, inserted: 0, errorClass: null, errorDetailRedacted: null },
    ],
    insertedTotal: 0,
    totalPools: 3,
    completedPools: 3,
    catalogSequence: CATALOG.sequence,
    startedAt: finished,
    finishedAt: finished,
    lastFullSyncAt: finished,
    expired: false,
    message: "同步完成，已合并全部卡池记录。",
  };
}

const state: {
  dataDir: string;
  accounts: Account[];
  settings: Settings;
  pendingLinks: PendingLink[];
  cloud: { open: boolean; label: string | null; host: string | null; captured: boolean; openedAt: string | null };
  lastSync: SyncSummary | null;
  logs: LogCandidate[];
} = {
  dataDir: "C:\\Users\\Demo\\AppData\\Roaming\\com.wuwa.gacha-assistant",
  accounts: [ACCOUNT],
  settings: SETTINGS,
  pendingLinks: [],
  cloud: { open: false, label: null, host: null, captured: false, openedAt: null },
  lastSync: null,
  logs: DEMO_LOGS,
};

ACCOUNT.recordCount = 9;

export function isDemoMode(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.__TAURI_INTERNALS__ !== "undefined") return false;
  return true;
}

function bootstrap(): Bootstrap {
  return {
    appVersion: "0.3.0",
    dataDir: state.dataDir,
    accounts: state.accounts,
    settings: state.settings,
    catalog: CATALOG,
    assets: ASSETS,
    pendingLinks: state.pendingLinks,
    logCandidates: state.logs,
    watchedPaths: state.logs.filter((l) => l.watched).map((l) => l.path),
    cloud: state.cloud,
    isFirstRun: state.accounts.length === 0,
    credits: DEMO_CREDITS,
    hasBuiltinAssets: true,
  };
}

function syncState(accountId: string | null): SyncState {
  const account = state.accounts.find((a) => a.id === accountId) ?? state.accounts[0] ?? null;
  const pending = state.pendingLinks.find((p) => !account || p.existingAccountId === account.id) ?? state.pendingLinks[0] ?? null;
  return {
    accountId: account?.id ?? null,
    lastSync: state.lastSync,
    pendingLink: pending,
    hasActiveLink: account?.hasActiveLink ?? false,
    hasRememberedLink: account?.hasRememberedLink ?? false,
    linkReady: Boolean(account?.hasActiveLink || account?.hasRememberedLink),
    logCandidates: state.logs,
    watchedPaths: state.logs.filter((l) => l.watched).map((l) => l.path),
    cloud: state.cloud,
    syncBusy: false,
    recentRuns: [],
  };
}

function err(message: string): never {
  throw new Error(message);
}

type BuiltinManifestAsset = {
  id: string;
  subject: { type: string; id: string | number };
  role: string;
  variants: Array<{ path: string; width: number; height: number }>;
  dominant_color?: string | null;
  lqip?: string | null;
};
let builtinManifest: Promise<BuiltinManifestAsset[]> | null = null;
let builtinManifestStamp = "";
async function resolveBuiltinAsset(subjectType: string, subjectId: string, role: string): Promise<ResolvedAsset | null> {
  if (!builtinManifest) {
    builtinManifest = fetch("/builtin-assets/manifest.json", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : { assets: [] }))
      .then((data: { generated_at?: string; assets?: BuiltinManifestAsset[] }) => {
        builtinManifestStamp = encodeURIComponent(data.generated_at || String(Date.now()));
        return data.assets ?? [];
      })
      .catch(() => []);
  }
  const assets = await builtinManifest;
  const entry = assets.find(
    (asset) => asset.subject.type === subjectType && String(asset.subject.id) === subjectId && asset.role === role,
  );
  if (!entry || !entry.variants.length) return null;
  const variant = entry.variants[0];
  return {
    assetId: entry.id,
    url: `/builtin-assets/${variant.path}?v=${builtinManifestStamp}`,
    width: variant.width,
    height: variant.height,
    dominantColor: entry.dominant_color ?? null,
    lqip: entry.lqip ?? null,
  };
}

export async function demoInvoke<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  const accountId = (args.accountId as string | undefined) ?? state.accounts[0]?.id ?? null;
  switch (command) {
    case "get_bootstrap":
      return bootstrap() as T;
    case "get_gacha_summary": {
      if (!state.accounts.length) err("account_not_found");
      return SUMMARY as T;
    }
    case "get_codex": {
      if (!state.accounts.length) err("account_not_found");
      return CODEX as T;
    }
    case "get_sync_state":
      return syncState(accountId) as T;
    case "start_sync": {
      const account = state.accounts.find((a) => a.id === accountId) ?? state.accounts[0];
      if (!account) err("account_not_found");
      const summary = makeSummary("full");
      state.pendingLinks = [];
      state.lastSync = summary;
      account.lastFullSyncAt = summary.finishedAt;
      account.hasActiveLink = true;
      return summary as T;
    }
    case "submit_manual_link": {
      const text = args.text as string;
      if (!/^https:\/\/aki-gm-resources(-oversea)?\.aki-game\.(com|net)\/aki\/gacha\/index\.html#\/record\?/.test(text.trim())) {
        err("不是官方唤取记录链接");
      }
      const pending: PendingLink = {
        pendingId: "demo-pending",
        playerIdMasked: "••••2345",
        serverIdMasked: "••••9f3a",
        origin: "manual",
        sourceLabel: null,
        capturedAt: iso(Date.now()),
        serverKnown: true,
        region: "cn",
        timezone: "Asia/Shanghai",
        existingAccountId: state.accounts[0]?.id ?? null,
        needsSync: true,
      };
      state.pendingLinks = [pending];
      return pending as T;
    }
    case "confirm_pending_region": {
      state.pendingLinks = [];
      if (!state.accounts.length) state.accounts = [ACCOUNT];
      return state.accounts[0] as T;
    }
    case "discard_pending_link":
      state.pendingLinks = [];
      return undefined as T;
    case "update_account_label": {
      const account = state.accounts.find((a) => a.id === args.accountId);
      if (!account) err("account_not_found");
      account.label = String(args.label).trim();
      return account as T;
    }
    case "set_account_timezone": {
      const account = state.accounts.find((a) => a.id === args.accountId);
      if (!account) err("account_not_found");
      account.timezone = String(args.timezone);
      return account as T;
    }
    case "delete_account": {
      state.accounts = state.accounts.filter((a) => a.id !== args.accountId);
      return undefined as T;
    }
    case "add_log_candidate": {
      const path = String(args.path);
      if (!state.logs.some((l) => l.path === path)) {
        state.logs = [...state.logs, { path, exists: true, userAdded: true, watched: true }];
      }
      return state.logs as T;
    }
    case "remove_log_candidate": {
      state.logs = state.logs.filter((l) => l.path !== args.path);
      return state.logs as T;
    }
    case "refresh_log_candidates":
      return state.logs as T;
    case "open_cloud_window":
      state.cloud = { open: true, label: "cloud-demo", host: "cloud.wutheringwaves.com", captured: false, openedAt: iso(Date.now()) };
      return undefined as T;
    case "close_cloud_window":
      state.cloud = { open: false, label: null, host: null, captured: false, openedAt: null };
      return undefined as T;
    case "get_catalog_status":
      return CATALOG as T;
    case "check_catalog_update":
      err("未配置在线数据更新源");
      break;
    case "import_local_catalog":
      return CATALOG as T;
    case "reset_local_catalog":
      return { ...CATALOG, source: "baseline", degraded: false } as T;
    case "export_current_catalog":
      return undefined as T;
    case "open_local_art_dir":
      return ASSETS.localArtDir as T;
    case "get_asset_status":
      return ASSETS as T;
    case "start_asset_update":
      err("未配置在线图片更新源");
      break;
    case "pause_asset_download":
      return undefined as T;
    case "clear_asset_cache":
      return ASSETS as T;
    case "resolve_asset":
      return (await resolveBuiltinAsset(String(args.subjectType), String(args.subjectId), String(args.role))) as T;
    case "get_settings":
      return state.settings as T;
    case "update_settings": {
      state.settings = { ...state.settings, ...(args.settings as Settings) };
      return state.settings as T;
    }
    case "export_backup":
    case "export_share":
    case "discard_import":
    case "open_external":
      return undefined as T;
    case "change_data_dir": {
      const next = String(args.newDir ?? "").trim();
      const mode = String(args.mode ?? "");
      if (!next) err("请选择新的数据目录。");
      if (mode !== "migrate" && mode !== "fresh") err("无效的数据目录更改方式。");
      state.dataDir = next;
      return next as T;
    }
    case "restart_app":
      return undefined as T;
    case "preview_import":
    case "preview_app_data_import": {
      const isAppData = command === "preview_app_data_import";
      const anchor = state.accounts[0] ?? null;
      const preview: ImportPreview = {
        importId: "demo-import",
        format: isAppData ? "wuwa-gacha-assistant-app-data" : "wuwa_tracker",
        formatLabel: isAppData ? "本应用旧数据目录" : "WuWa Tracker 导出",
        groups: [
          {
            groupIndex: 0,
            label: "导入账号",
            playerIdMasked: "••••2345",
            serverIdMasked: "••••9f3a",
            region: "cn",
            recordCount: 12,
            duplicateEstimate: anchor ? 2 : 0,
            matchStatus: anchor ? "existing" : "new",
            existingAccountId: anchor?.id ?? null,
            existingAccountLabel: anchor?.label ?? null,
          },
        ],
        recordsTotal: 12,
        invalidRecords: 0,
        duplicateEstimate: anchor ? 2 : 0,
        notes: [
          isAppData
            ? "已识别本应用旧数据目录；只导入账号与抽卡记录。"
            : "已识别 WuWa Tracker 导出格式；导入记录会标记来源并单独显示。",
        ],
      };
      return preview as T;
    }
    case "sync_legacy_assistant": {
      const summary: LegacySyncSummary = {
        sourceKind: "database",
        sourcePath: "C:\\Users\\Demo\\AppData\\Roaming\\com.wuwa.gacha-assistant\\gacha.db",
        recordsTotal: 1895,
        inserted: 982,
        skipped: 913,
        dateFrom: "2025-12-14 05:41:22",
        dateTo: "2026-09-30 09:53:30",
        pools: [
          { poolTypeId: 1, poolName: "角色活动唤取", recordsTotal: 1073, inserted: 560, skipped: 513 },
          { poolTypeId: 2, poolName: "武器活动唤取", recordsTotal: 256, inserted: 180, skipped: 76 },
        ],
      };
      return summary as T;
    }
    case "apply_import": {
      const result: ApplyImportResult = {
        added: 10,
        skipped: 2,
        invalidSkipped: 0,
        accountsCreated: 0,
        accountIds: state.accounts.map((a) => a.id),
        accountResults: state.accounts.map((a) => ({
          accountId: a.id,
          label: a.label,
          region: a.region,
          playerIdMasked: a.playerIdMasked,
          created: false,
        })),
      };
      return result as T;
    }
    // Legacy commands kept harmless for older snapshots/tests.
    case "get_overview":
    case "get_banner_list":
    case "get_banner_detail":
    case "get_records":
      err("legacy_command_unused");
      break;
    default:
      err(`unknown_command:${command}`);
  }
}

export function demoEventNames(): string[] {
  return [
    "sync://started",
    "sync://finished",
    "gacha://link-captured",
    "gacha://link-discarded",
    "accounts://updated",
    "records://updated",
    "catalog://updated",
    "catalog://update-failed",
    "asset://status",
    "cloud://opened",
    "cloud://closed",
    "cloud://host",
    "cloud://blocked",
    "cloud://manual-needed",
    "cloud://captured",
    "settings://updated",
    "log://status",
  ];
}

export type { BannerDetail, BannerList, Overview, RecordsDto };
