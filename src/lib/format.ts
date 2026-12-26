import type { Inference, Pity } from "./types";

export function formatNumber(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return new Intl.NumberFormat("zh-CN").format(n);
}

export function formatPercent(rate: number | null | undefined, digits = 1): string {
  if (rate === null || rate === undefined || Number.isNaN(rate)) return "—";
  return `${(rate * 100).toFixed(digits)}%`;
}

export function formatAverage(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toFixed(1);
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  // Server-local raw times have no zone; display them as written, not in browser zone.
  const naive = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (naive) {
    return new Date(
      Number(naive[1]),
      Number(naive[2]) - 1,
      Number(naive[3]),
      Number(naive[4]),
      Number(naive[5]),
      Number(naive[6] ?? 0),
    );
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function formatDateTime(value: string | null | undefined): string {
  const d = parseDate(value);
  if (!d) return "—";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDate(value: string | null | undefined): string {
  const d = parseDate(value);
  if (!d) return "—";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatShortDate(value: string | null | undefined): string {
  const d = parseDate(value);
  if (!d) return "—";
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function formatTimeOnly(value: string | null | undefined): string {
  const d = parseDate(value);
  if (!d) return "—";
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatDateRange(start: string, end: string): string {
  return `${formatDateTime(start)} — ${formatDateTime(end)}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "尚无";
  const d = parseDate(iso);
  if (!d) return "—";
  const diff = Date.now() - d.getTime();
  if (diff < 0) return formatDateTime(iso);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return formatDate(iso);
}

export function guaranteeLabel(g: Pity["guarantee"] | string | null | undefined): string {
  switch (g) {
    case "small":
      return "小保底";
    case "large":
      return "大保底";
    case "featured_guaranteed":
      return "必出 UP";
    default:
      return "—";
  }
}

export function rarityTier(quality: number | null | undefined): 3 | 4 | 5 {
  if (quality !== null && quality !== undefined && quality >= 5) return 5;
  if (quality === 4) return 4;
  return 3;
}

export function rarityLabel(quality: number): string {
  if (quality >= 5) return "五星";
  if (quality === 4) return "四星";
  if (quality === 3) return "三星";
  return `${quality} 星`;
}

export function inferenceLabel(inference: Inference | string | null | undefined): string {
  const state = typeof inference === "string" ? inference : inference?.state;
  switch (state) {
    case "confirmed":
      return "已确认";
    case "uncertain":
      return "待确认";
    case "facts_only":
      return "仅事实";
    default:
      return "—";
  }
}

export function inferenceTone(inference: Inference | string | null | undefined): "confirmed" | "pending" | "uncertain" {
  const state = typeof inference === "string" ? inference : inference?.state;
  if (state === "confirmed") return "confirmed";
  if (state === "uncertain") return "pending";
  return "uncertain";
}

export function ruleStatusTone(status: string): "confirmed" | "pending" | "uncertain" {
  if (status === "confirmed") return "confirmed";
  if (status === "provisional") return "pending";
  return "uncertain";
}

export function originLabel(origin: string): string {
  switch (origin) {
    case "log":
      return "本地日志";
    case "cloud":
      return "云鸣潮";
    case "manual":
      return "粘贴唤取记录链接";
    case "remembered":
      return "已保存唤取记录链接";
    default:
      return origin;
  }
}

export function sourceLabel(source: string): string {
  if (source === "official") return "官方同步";
  if (source === "import:wuwa_tracker") return "导入 · WuWa Tracker";
  if (source === "import:legacy-assistant") return "导入 · 旧版助手";
  if (source === "import:app-data-dir") return "导入 · 本应用旧数据";
  if (source.startsWith("import:")) return `导入 · ${source.slice(7)}`;
  return source;
}

export function syncResultLabel(result: string): string {
  switch (result) {
    case "full":
      return "完整成功";
    case "partial":
      return "部分完成";
    case "expired":
      return "唤取记录链接已过期";
    case "failed":
      return "同步失败";
    case "running":
      return "进行中";
    default:
      return result;
  }
}

/** Deterministic self-drawn placeholder palette derived from a resource/banner id. */
export function placeholderPalette(seed: string | number): { from: string; to: string; accent: string; text: string } {
  const text = String(seed);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = Math.abs(hash) % 360;
  const hue2 = (hue + 38) % 360;
  return {
    from: `hsl(${hue} 46% 90%)`,
    to: `hsl(${hue2} 42% 78%)`,
    accent: `hsl(${hue} 42% 38%)`,
    text: `hsl(${hue} 36% 24%)`,
  };
}

export function initials(name: string, fallbackId: string | number): string {
  const trimmed = name.trim();
  if (trimmed && !/^资源 #/.test(trimmed)) {
    return Array.from(trimmed).slice(0, 1).join("").toUpperCase();
  }
  const idText = String(fallbackId);
  return idText.slice(-2).padStart(2, "0");
}

export function shortPath(path: string, max = 46): string {
  if (path.length <= max) return path;
  const keep = Math.floor((max - 1) / 2);
  return `${path.slice(0, keep)}…${path.slice(-keep)}`;
}

export function reasonList(reasons: string[], reasonsText?: string[]): string[] {
  if (reasonsText && reasonsText.length) return reasonsText;
  return reasons;
}
