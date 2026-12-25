import { USER_AGENT, fetchJson, mapLimit } from "../lib/http.mjs";

const MID = "1955897084"; // 鸣潮官方 Bilibili 账号
const PAGE_FEATURES =
  "itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote,forwardListHidden,decorationCard";
const SPACE_URL = `https://space.bilibili.com/${MID}`;
const WEAPON_POOL_TYPES = new Set([2, 11, 13, 15]);

// Catalog titles that intentionally use a curated/short name instead of the
// exact wording of the official dynamic post. Each entry tells the build-time
// search which post title to look for; the matched visual still maps back to
// the catalog title.
const TITLE_ALIASES = {
  "周年角色活动唤取·上篇": { keyword: "周年角色活动唤取 第一期", matchTitle: "周年角色活动唤取・第一期" },
  "周年角色活动唤取·下篇": { keyword: "周年角色活动唤取 第二期", matchTitle: "周年角色活动唤取・第二期" },
  "周年武器活动唤取·上篇": { keyword: "周年武器活动唤取 第一期", matchTitle: "周年武器活动唤取・第一期" },
  "周年武器活动唤取·下篇": { keyword: "周年武器活动唤取 第二期", matchTitle: "周年武器活动唤取・第二期" },
  蜃影: { keyword: "蜃影 概率UP", matchTitle: "蜃影" },
};

function compact(text) {
  return String(text ?? "")
    .replace(/#[^#\n]+#/g, " ")
    .replace(/\s+/g, "");
}

function picsOf(item) {
  const major = item.modules?.module_dynamic?.major;
  return (major?.draw?.items ?? major?.opus?.pics ?? []).map((pic) => pic.src || pic.url).filter(Boolean);
}

function textOf(item) {
  const dynamic = item.modules?.module_dynamic;
  return dynamic?.desc?.text ?? dynamic?.major?.opus?.summary?.text ?? "";
}

function isBannerPost(text, matchTitle, isWeapon) {
  const body = compact(text);
  const title = compact(matchTitle);
  if (!title || !body.includes(title)) return false;
  const quoted =
    body.includes(`「${title}」`) ||
    body.includes(`[${title}]`) ||
    body.includes(`【${title}】`) ||
    body.includes(`《${title}》`) ||
    body.includes(`<${title}>`);
  if (!quoted) return false;
  if (isWeapon) return /武器(?:活动|联动|忆旅|周年)唤取/.test(body);
  return /角色(?:活动|联动|忆旅|周年|常驻)唤取/.test(body);
}

function scorePost(text) {
  const body = compact(text);
  if (/档案回顾|即将开启|互动抽奖|万端造物|展示PV|版本前瞻/.test(body)) return -1;
  let score = 0;
  if (/活动期间/.test(body)) score += 4;
  if (/活动时间/.test(body)) score += 2;
  if (/概率提升|概率UP/i.test(body)) score += 2;
  return score;
}

function findBannerPost(items, matchTitle, isWeapon) {
  let best = null;
  let bestScore = 0;
  for (const item of items) {
    if (item.type === "DYNAMIC_TYPE_FORWARD" || item.type === "DYNAMIC_TYPE_AV") continue;
    const pics = picsOf(item);
    if (pics.length !== 1) continue;
    const text = textOf(item);
    if (!isBannerPost(text, matchTitle, isWeapon)) continue;
    const score = scorePost(text);
    if (score > bestScore) {
      best = { item, pic: pics[0], text };
      bestScore = score;
    }
  }
  return bestScore >= 3 ? best : null;
}

export async function bootstrapCookies() {
  const response = await fetch("https://www.bilibili.com/", {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
  });
  if (!response.ok) throw new Error(`Bilibili home HTTP ${response.status}`);
  const raw = response.headers.getSetCookie?.() ?? [];
  await response.arrayBuffer();
  return raw
    .map((cookie) => cookie.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

async function searchDynamics(keyword, headers, monthKey) {
  const url =
    `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space/search?host_mid=${MID}` +
    `&page=1&offset=&keyword=${encodeURIComponent(keyword)}&features=${PAGE_FEATURES}&web_location=333.1387`;
  const payload = await fetchJson(url, {
    headers,
    cacheKey: `bilibili-dynamic-${monthKey}-${keyword}`,
    timeoutMs: 20000,
    retries: 2,
  });
  if (payload.code !== 0) throw new Error(`Bilibili API ${payload.code}: ${payload.message || "unknown"}`);
  return payload.data?.items ?? [];
}

/**
 * Build-time Simplified Chinese banner key visuals from the official 鸣潮
 * Bilibili account's public dynamics. Every banner title is looked up through
 * the account's dynamic search; the matching official banner post's image is
 * mapped back to all catalog entries with that title (including reruns).
 */
export async function loadBilibiliBannerImages({ catalog }) {
  const titles = new Map(); // zh title -> isWeapon
  for (const banner of catalog.banners) {
    if ([3, 4].includes(banner.pool_type)) continue;
    const title = banner.title?.["zh-Hans"];
    if (!title) continue;
    if (!titles.has(title)) titles.set(title, WEAPON_POOL_TYPES.has(banner.pool_type));
  }

  let cookieHeader = "";
  let cookieError = null;
  try {
    cookieHeader = await bootstrapCookies();
  } catch (error) {
    cookieError = error.message;
  }
  const headers = {
    Referer: `${SPACE_URL}/search`,
    Origin: SPACE_URL,
    Cookie: cookieHeader,
  };
  const monthKey = new Date().toISOString().slice(0, 7);
  const results = await mapLimit([...titles.entries()], 2, async ([title, isWeapon], index) => {
    await new Promise((resolve) => setTimeout(resolve, 80 + (index % 2) * 40));
    if (cookieError) return { title, matched: false, error: cookieError };
    const alias = TITLE_ALIASES[title];
    const plan = [];
    if (alias) plan.push(alias);
    plan.push({ keyword: title, matchTitle: title });
    plan.push({ keyword: `${title} 概率UP`, matchTitle: title });
    let lastError = null;
    for (const step of plan) {
      try {
        const items = await searchDynamics(step.keyword, headers, monthKey);
        const match = findBannerPost(items, step.matchTitle, isWeapon);
        if (match) {
          const picUrl = String(match.pic).startsWith("//") ? `https:${match.pic}` : String(match.pic).replace(/^http:/, "https:");
          return {
            title,
            matched: true,
            url: picUrl,
            postId: match.item.id_str,
            keyword: step.keyword,
          };
        }
      } catch (error) {
        lastError = error.message;
      }
    }
    return { title, matched: false, error: lastError };
  });

  const byTitle = new Map();
  const errors = [];
  for (const entry of results) {
    if (entry.matched) byTitle.set(entry.title, entry);
    else if (entry.error) errors.push({ title: entry.title, error: entry.error });
  }

  const imagesByBannerId = new Map();
  for (const banner of catalog.banners) {
    const title = banner.title?.["zh-Hans"];
    const entry = title ? byTitle.get(title) : null;
    if (!entry) continue;
    imagesByBannerId.set(banner.id, { url: entry.url, postId: entry.postId, keyword: entry.keyword });
  }

  const unmatchedTitles = results.filter((entry) => !entry.matched).map((entry) => entry.title);
  return {
    imagesByBannerId,
    report: {
      source: "official-bilibili-dynamic",
      account: MID,
      titles_total: titles.size,
      matched_titles: byTitle.size,
      entries_covered: imagesByBannerId.size,
      unmatched_titles: unmatchedTitles,
      errors,
    },
    source: {
      id: "official-bilibili-dynamic",
      kind: "official",
      url: SPACE_URL,
      retrieved_at: new Date().toISOString(),
    },
  };
}
