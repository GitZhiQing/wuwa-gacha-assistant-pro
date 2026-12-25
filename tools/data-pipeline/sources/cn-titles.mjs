import { fetchJson, mapLimit } from "../lib/http.mjs";

const CN_BASE = "https://media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh";

const CATEGORY_BY_POOL = {
  1: "resonator-featured",
  2: "weapon-featured",
  10: "resonator-collab",
  11: "weapon-collab",
  12: "resonator-reverb",
  13: "weapon-reverb",
  14: "resonator-anniversary",
  15: "weapon-anniversary",
};

const TEXT_CATEGORY = {
  角色活动唤取: "resonator-featured",
  武器活动唤取: "weapon-featured",
  角色联动唤取: "resonator-collab",
  武器联动唤取: "weapon-collab",
  角色忆旅唤取: "resonator-reverb",
  武器忆旅唤取: "weapon-reverb",
  角色周年唤取: "resonator-anniversary",
  武器周年唤取: "weapon-anniversary",
};

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanHtml(html) {
  return String(html ?? "")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/**
 * Official Chinese banner titles from CN official announcements. Only build-time
 * metadata is extracted; no third-party scraping is involved.
 */
export async function loadCnTitles() {
  const menu = await fetchJson(`${CN_BASE}/ArticleMenu.json`, { cacheKey: "official-cn-ArticleMenu" });
  const byKey = new Map(); // `${kind}|${normalizedName}|${category}` -> title
  const byTitle = new Map(); // normalized EN title -> zh title (manual/bracket map)
  const add = (kind, name, category, title) => {
    if (!name || !category || !title) return;
    const key = `${kind}|${normalize(name)}|${category}`;
    if (!byKey.has(key)) byKey.set(key, title.trim());
  };

  // Individual CN banner articles: [卡池名]角色活动唤取——「角色」概率UP
  for (const article of menu) {
    const match = String(article.articleTitle || "").match(
      /^[\[<]([^\]>]+)[\]>]\s*(角色活动唤取|武器活动唤取|角色联动唤取|武器联动唤取)——「([^」]+)」/,
    );
    if (!match) continue;
    const kind = match[2].startsWith("角色") ? "resonator" : "weapon";
    add(kind, match[3], TEXT_CATEGORY[match[2]], match[1]);
  }

  // Version content articles list every new banner with its 5★ UP name.
  const contentArticles = menu
    .filter((article) => /版本内容说明/.test(article.articleTitle || ""))
    .sort((a, b) => String(a.startTime || "").localeCompare(String(b.startTime || "")));
  await mapLimit(contentArticles, 4, async (article) => {
    let detail;
    try {
      detail = await fetchJson(`${CN_BASE}/article/${article.articleId}.json`, {
        cacheKey: `official-cn-article-${article.articleId}`,
      });
    } catch {
      return;
    }
    const text = cleanHtml(detail.articleContent || "");
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const usedNames = new Set();
    const re =
      /[\[<]([^\]>]+)[\]>]\s*(角色活动唤取|武器活动唤取|角色联动唤取|武器联动唤取|角色忆旅唤取|武器忆旅唤取)/g;
    let match;
    while ((match = re.exec(text))) {
      const category = TEXT_CATEGORY[match[2]];
      const title = match[1].trim();
      const idx = lines.findIndex((line) => line.includes(match[0]));
      if (idx < 0) continue;
      let starName = "";
      for (let k = idx - 1; k >= Math.max(0, idx - 8); k--) {
        if (k !== idx && /(?:可通过|获得|唤取)/.test(lines[k]) && /\[[^\]]+\]/.test(lines[k])) break;
        const star = lines[k].match(/5星(共鸣者|武器)[「『]([^」』]+)[」』]/);
        if (star) {
          if (!starName) starName = star[2];
          break;
        }
      }
      if (!starName || usedNames.has(starName)) continue;
      const kind = match[2].startsWith("角色") ? "resonator" : "weapon";
      add(kind, starName, category, title);
      usedNames.add(starName);
    }
  });

  // Actual version maintenance start times from official CN notices. Used as the
  // authoritative start boundary for "Version X update" banners (the EN menu's
  // article publish date is often several days before the server opens).
  const versionStarts = new Map();
  const maintenanceNotices = menu.filter((article) =>
    /版本更新维护预告/.test(article.articleTitle || ""),
  );
  await mapLimit(maintenanceNotices, 4, async (article) => {
    const title = String(article.articleTitle || "");
    const versionMatch = title.match(/《鸣潮》\s*([0-9]+\.[0-9]+)\s*版本更新维护预告/);
    if (!versionMatch) return;
    let detail;
    try {
      detail = await fetchJson(`${CN_BASE}/article/${article.articleId}.json`, {
        cacheKey: `official-cn-article-${article.articleId}`,
      });
    } catch {
      return;
    }
    const text = String(detail.articleContent || "")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
    const idx = text.indexOf("更新维护时间");
    if (idx < 0) return;
    const match = text
      .slice(idx, idx + 400)
      .match(/(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})/);
    if (!match) return;
    const pad = (n) => String(n).padStart(2, "0");
    versionStarts.set(
      versionMatch[1],
      `${match[1]}-${pad(match[2])}-${pad(match[3])}T${pad(match[4])}:${pad(match[5])}:00+08:00`,
    );
  });

  return {
    byKey,
    byTitle,
    versionStarts,
    categoryByPool: CATEGORY_BY_POOL,
    titleFor(kind, resourceName, poolType) {
      const category = CATEGORY_BY_POOL[poolType];
      if (!category || !resourceName) return null;
      return (
        byKey.get(`${kind}|${normalize(resourceName)}|${category}`) ||
        byKey.get(`${kind}|${normalize(resourceName)}|${kind === "resonator" ? "resonator-featured" : "weapon-featured"}`) ||
        null
      );
    },
    normalize,
    source: {
      id: "official-cn-announcements",
      kind: "official",
      url: `${CN_BASE}/ArticleMenu.json`,
      retrieved_at: new Date().toISOString(),
    },
  };
}
