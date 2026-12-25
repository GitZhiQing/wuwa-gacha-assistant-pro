//! Online audit helpers: fetch recent official 鸣潮 Bilibili dynamics that are
//! individual banner announcements and compare them with the bundled catalog.
//!
//! Used only by `tools/data-pipeline/audit.mjs --online` during maintenance.

import { USER_AGENT } from "./http.mjs";
import { bootstrapCookies } from "../sources/bilibili.mjs";

const MID = "1955897084";
const FEATURES =
  "itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote,forwardListHidden,decorationCard";

const clean = (text) =>
  String(text ?? "")
    .replace(/#[^#\n]+#/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const normalizeName = (name) =>
  String(name ?? "")
    .replace(/[・•‧∙]/g, "·")
    .replace(/\s+/g, "");

function pubLocal(pub) {
  const n = Number(pub);
  if (!Number.isFinite(n) || n <= 0) return { y: 2026, mo: 1, da: 1, iso: "unknown" };
  const d = new Date((n + 8 * 3600) * 1000);
  if (Number.isNaN(d.getTime())) return { y: 2026, mo: 1, da: 1, iso: "unknown" };
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    da: d.getUTCDate(),
    iso: d.toISOString().slice(0, 10),
  };
}

function parseRange(text, pub) {
  const idx = text.indexOf("活动时间");
  if (idx < 0) return null;
  const seg = text.slice(idx, idx + 90);
  const p = pubLocal(pub);
  let m = seg.match(
    /(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d{2})\s*[~～\-—]\s*(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d{2})/,
  );
  if (m) {
    const sy = m[1] ? +m[1] : p.y;
    let ey = m[6] ? +m[6] : p.y;
    if (!m[6] && +m[7] < +m[2]) ey = sy + 1;
    return {
      start: { y: sy, mo: +m[2], da: +m[3], h: +m[4], mi: +m[5] },
      end: { y: ey, mo: +m[7], da: +m[8], h: +m[9], mi: +m[10] },
      kind: "explicit",
    };
  }
  m = seg.match(
    /(\d+\.\d+)版本更新后\s*[~～\-—]\s*(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(\d{1,2}):(\d{2})/,
  );
  if (m) {
    let ey = m[2] ? +m[2] : p.y;
    if (!m[2] && +m[3] < p.mo - 1) ey = p.y + 1;
    return {
      start: null,
      end: { y: ey, mo: +m[3], da: +m[4], h: +m[5], mi: +m[6] },
      version: m[1],
      kind: "version",
    };
  }
  return null;
}

function parsePool(text) {
  const head = text.split("活动期间")[0];
  const weaponFive = /5星武器/.test(text);
  if (/周年角色活动唤取|角色周年唤取/.test(head)) return 14;
  if (/周年武器活动唤取|武器周年唤取/.test(head)) return 15;
  if (/武器联动唤取/.test(head)) return 11;
  if (/角色联动唤取/.test(head)) return 10;
  if (/武器忆旅唤取/.test(head)) return 13;
  if (/角色忆旅唤取/.test(head)) return 12;
  if (/角色活动唤取/.test(head)) return 1;
  if (/武器活动唤取/.test(head)) return 2;
  if (/武器联动唤取/.test(text) && weaponFive) return 11;
  if (/角色联动唤取/.test(text) && !weaponFive) return 10;
  if (/武器活动唤取/.test(text) && weaponFive && !/周年/.test(text)) return 2;
  if (/角色活动唤取/.test(text) && !weaponFive && !/周年/.test(text)) return 1;
  return null;
}

function parseFive(text) {
  let m = text.match(/5星(?:角色|武器)「([^」]+)」/);
  if (m) return [m[1]];
  m = text.match(/可选择5星(?:角色|武器)([^。✦]+)/);
  if (m) return [...m[1].matchAll(/「([^」]+)」/g)].map((x) => x[1]);
  return [];
}

function parseFour(text) {
  const m = text.match(/4星(?:角色|武器)([^。✦]*?)(?:唤取概率|概率提升|概率|$)/);
  if (!m) return [];
  return [...m[1].matchAll(/「([^」]+)」/g)].map((x) => x[1]);
}

function parseTitle(text, pool) {
  if ([2, 11, 13, 15].includes(pool)) return parseFive(text)[0] || "";
  const head = text.split("活动期间")[0];
  const m = head.match(
    /(?:\[([^\]]+)\]|「([^」]+)」|【([^】]+)】|〈([^〉]+)〉)\s*角色(?:活动|联动|忆旅|周年)唤取/,
  );
  return m ? (m[1] || m[2] || m[3] || m[4]).trim() : "";
}

/** Parses one simplified dynamic item `{ id, type, pub, text, pics }`. */
export function parseBannerPost(item) {
  const text = clean(item.text);
  const pics = item.pics || [];
  if (!/唤取/.test(text) || pics.length !== 1) return null;
  if (/^【[^】]*版本】.*唤取/.test(text)) return null; // phase summary post
  if (!/活动期间/.test(text) || !/活动时间/.test(text) || !/5星/.test(text)) return null;
  if (/档案回顾|即将开启|互动抽奖|万端造物|展示PV|版本前瞻/.test(text)) return null;
  const pool = parsePool(text);
  if (!pool) return null;
  const range = parseRange(text, item.pub);
  const five = parseFive(text);
  if (!range || !five.length) return null;
  return {
    id: item.id,
    pub: Number(item.pub),
    pool,
    title: parseTitle(text, pool),
    five,
    four: parseFour(text),
    start: range.start,
    end: range.end,
    version: range.version || null,
    kind: range.kind,
  };
}

async function fetchSearchPage(page, cookie) {
  const url =
    `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space/search?host_mid=${MID}` +
    `&page=${page}&offset=&keyword=${encodeURIComponent("唤取")}&features=${FEATURES}&web_location=333.1387`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Referer: `https://space.bilibili.com/${MID}/`,
          Cookie: cookie,
        },
      });
      const payload = await response.json();
      if (payload.code === 0) return payload.data || {};
      if (attempt === 2) throw new Error(`Bilibili API ${payload.code}: ${payload.message || "unknown"}`);
    } catch (error) {
      if (attempt === 2) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  return {};
}

/**
 * Fetches official posts matching "唤取" (usually ~16 pages) and extracts all
 * individual banner announcements. Phase summaries and non-banner posts are skipped.
 */
export async function fetchOfficialBannerPosts({ maxPages = 40, delayMs = 150, onProgress } = {}) {
  const cookie = await bootstrapCookies();
  const seen = new Set();
  const posts = [];
  let rawCount = 0;
  for (let page = 1; page <= maxPages; page++) {
    const data = await fetchSearchPage(page, cookie);
    const items = data.items || [];
    for (const item of items) {
      if (seen.has(item.id_str)) continue;
      seen.add(item.id_str);
      rawCount++;
      const md = item.modules?.module_dynamic || {};
      const text = md.desc?.text ?? md.major?.opus?.summary?.text ?? "";
      const pics = (md.major?.draw?.items ?? md.major?.opus?.pics ?? [])
        .map((pic) => pic.src || pic.url)
        .filter(Boolean);
      const pub = item.modules?.module_author?.pub_ts ?? 0;
      const parsed = parseBannerPost({ id: item.id_str, type: item.type, pub, text, pics });
      if (parsed) posts.push(parsed);
    }
    onProgress?.({ page, rawCount, posts: posts.length });
    if (!data.has_more) break;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  return { posts, rawCount };
}

function toMinutes(dt) {
  return Math.round(Date.UTC(dt.y, dt.mo - 1, dt.da, dt.h, dt.mi) / 60000);
}

function catalogEnd(banner) {
  const m = String(banner.ends_at).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return toMinutes({ y: +m[1], mo: +m[2], da: +m[3], h: +m[4], mi: +m[5] });
}

/**
 * Compares parsed official individual posts with the catalog (CN region).
 * Returns missing banners plus title / 4-star divergences.
 */
export function comparePostsToCatalog(posts, catalog) {
  const resById = new Map(catalog.resources.map((r) => [r.id, r]));
  const cn = catalog.banners.filter((b) => b.region === "cn" && ![3, 4].includes(b.pool_type));
  const matchPost = (post) => {
    const end = toMinutes(post.end);
    const endMatches = cn.filter((b) => {
      if (b.pool_type !== post.pool) return false;
      const c = catalogEnd(b);
      return c !== null && Math.abs(c - end) <= 2;
    });
    return endMatches.filter((b) => {
      const names = b.featured_five_star_ids.map((id) => normalizeName(resById.get(id)?.name?.["zh-Hans"]));
      return post.five.every((name) => names.includes(normalizeName(name)));
    });
  };
  const missingPosts = [];
  const titleDiffs = [];
  const fourDiffs = [];
  let matched = 0;
  for (const post of posts) {
    const matches = matchPost(post);
    if (!matches.length) {
      missingPosts.push(post);
      continue;
    }
    matched++;
    const banner = matches[0];
    if ([1, 10, 12, 14].includes(post.pool) && post.title) {
      if (normalizeName(post.title) !== normalizeName(banner.title["zh-Hans"])) {
        titleDiffs.push({
          bannerId: banner.id,
          start: banner.starts_at.slice(0, 10),
          catalog: banner.title["zh-Hans"],
          bilibili: post.title,
        });
      }
    }
    const catFour = banner.featured_four_star_ids
      .map((id) => normalizeName(resById.get(id)?.name?.["zh-Hans"]))
      .sort();
    const postFour = post.four.map(normalizeName).sort();
    if (JSON.stringify(catFour) !== JSON.stringify(postFour)) {
      fourDiffs.push({
        bannerId: banner.id,
        title: banner.title["zh-Hans"],
        catalog: catFour,
        bilibili: postFour,
      });
    }
  }
  return { matched, missingPosts, titleDiffs, fourDiffs };
}
