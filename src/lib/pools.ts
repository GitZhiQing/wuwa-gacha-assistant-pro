import type { Banner, GachaFiveStar } from "./types";

export const WEAPON_POOL_TYPES = [2, 4, 9, 11, 13, 15];

export function isWeaponPool(poolTypeId: number): boolean {
  return WEAPON_POOL_TYPES.includes(poolTypeId);
}

export function poolKind(poolTypeId: number): "resonator" | "weapon" {
  return isWeaponPool(poolTypeId) ? "weapon" : "resonator";
}

export function resourceRoleForPool(poolTypeId: number): "weapon_icon" | "avatar" {
  return isWeaponPool(poolTypeId) ? "weapon_icon" : "avatar";
}

export function poolCategoryLabel(poolTypeId: number): string {
  switch (poolTypeId) {
    case 1:
      return "角色活动唤取";
    case 2:
      return "武器活动唤取";
    case 3:
      return "角色常驻唤取";
    case 4:
      return "武器常驻唤取";
    case 5:
    case 6:
      return "新手唤取";
    case 7:
      return "感恩定向唤取";
    case 8:
      return "角色新旅调谐";
    case 9:
      return "武器新旅调谐";
    case 10:
      return "角色联动唤取";
    case 11:
      return "武器联动唤取";
    case 12:
      return "角色忆旅唤取";
    case 13:
      return "武器忆旅唤取";
    case 14:
      return "角色周年唤取";
    case 15:
      return "武器周年唤取";
    default:
      return "其他唤取";
  }
}

export type CostBand = "green" | "mid" | "red" | "unknown";

export function costBand(cost: number | null | undefined): CostBand {
  if (cost === null || cost === undefined) return "unknown";
  if (cost <= 40) return "green";
  if (cost <= 65) return "mid";
  return "red";
}

export function costBarWidth(cost: number | null | undefined, hardPity = 80): string {
  if (cost === null || cost === undefined) return "8%";
  const pct = Math.max(6, Math.min(100, Math.round((cost / hardPity) * 100)));
  return `${pct}%`;
}

export type FiveStarBadgeTone = "t1" | "t2" | "t3" | "t4" | "t5" | "t6";

export interface FiveStarBadge {
  label: string;
  tone: FiveStarBadgeTone;
}

const FIVE_STAR_BADGE_LABELS: Record<FiveStarBadgeTone, string> = {
  t1: "欧皇",
  t2: "很欧",
  t3: "不错",
  t4: "小非",
  t5: "很非",
  t6: "非酋",
};

/** Only dramatic tier outcomes show a badge; losses, pending and non-dramatic costs stay clean. */
export function fiveStarBadge(record: GachaFiveStar): FiveStarBadge | null {
  if (record.inferenceState !== "confirmed" || record.cost === null) return null;
  const cost = record.cost;

  if (record.outcome === "not_applicable") {
    if (cost <= 30) return { label: FIVE_STAR_BADGE_LABELS.t1, tone: "t1" };
    if (cost <= 60) return { label: FIVE_STAR_BADGE_LABELS.t2, tone: "t2" };
    return null;
  }

  if (record.isLoss || record.outcome !== "featured") return null;

  if (record.guaranteeBefore === "large") {
    if (cost <= 60) return { label: FIVE_STAR_BADGE_LABELS.t4, tone: "t4" };
    if (cost <= 70) return { label: FIVE_STAR_BADGE_LABELS.t5, tone: "t5" };
    return { label: FIVE_STAR_BADGE_LABELS.t6, tone: "t6" };
  }

  if (record.guaranteeBefore === "small" || record.guaranteeBefore === "featured_guaranteed") {
    if (cost <= 30) return { label: FIVE_STAR_BADGE_LABELS.t1, tone: "t1" };
    if (cost <= 60) return { label: FIVE_STAR_BADGE_LABELS.t2, tone: "t2" };
    return { label: FIVE_STAR_BADGE_LABELS.t3, tone: "t3" };
  }

  return null;
}

/** Remaining time text for a banner; uses UTC instants and Chinese units. */
export function bannerCountdown(banner: Banner, now = Date.now()): string {
  const start = Date.parse(banner.startsAt);
  const end = Date.parse(banner.endsAt);
  if (Number.isNaN(start) || Number.isNaN(end)) return "";
  if (now < start) {
    const diff = start - now;
    return `${formatDuration(diff)}后开放`;
  }
  if (now >= end) return "已结束";
  return `剩余${formatDuration(end - now)}`;
}

export function bannerAvailability(banner: Banner, now = Date.now()): string {
  if ([3, 4].includes(banner.poolTypeId)) return "长期开放";
  return bannerCountdown(banner, now);
}

function formatDuration(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return `${days}天${hours}小时`;
  if (hours > 0) return `${hours}小时${mins}分钟`;
  return `${mins}分钟`;
}

export function yearOf(raw: string | null | undefined): string {
  const match = /^(\d{4})/.exec(raw ?? "");
  return match ? match[1] : "更早";
}

export function bannerPhaseLabel(phase: Banner["phase"]): string {
  switch (phase) {
    case "current":
      return "进行中";
    case "upcoming":
      return "即将开放";
    default:
      return "已结束";
  }
}

export function ruleSummaryText(banner: Banner): string {
  switch (banner.rulePackId) {
    case "featured-resonator-2026":
      return "80 抽必出五星；50% 概率为当期 UP，歪了下一个五星必为 UP；同类角色活动池共享保底。";
    case "featured-weapon-2026":
      return "80 抽必出五星；五星武器必为当期 UP；同类武器活动池共享保底。";
    case "standard-resonator-2026":
    case "standard-weapon-2026":
      return "80 抽必出五星；常驻池没有 UP 与歪卡概念，保底独立计算。";
    default:
      return "特殊卡池规则与普通限定池不同（可在游戏内唤取详情查看）；本应用仅统计抽数与出卡，不推断歪卡或大保底。";
  }
}

export const POOL_GROUP_ORDER = [
  "featured-resonator",
  "featured-weapon",
  "collab-resonator",
  "collab-weapon",
  "reverb",
  "standard",
  "other",
];
