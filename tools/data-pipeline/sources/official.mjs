import { fetchJson, mapLimit } from "../lib/http.mjs";
import { buildVersionDates, parseArticleBanners } from "../lib/parse-banners.mjs";

const GLOBAL_BASE =
  "https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/en/";

const ARTICLE_SELECT =
  /\[[^\]]+\]\s+(?:Featured|Collab|Reverb)\s+(?:Resonator|Weapon)\s+Convene|Featured Resonator\/Weapon Convene|Collab Convene|Reverb (?:Resonator|Weapon) Convene|^\[Anniversary (?:Resonator|Weapon) Convene/i;

export async function loadOfficial(options = {}) {
  const menu = await fetchJson(`${GLOBAL_BASE}ArticleMenu.json`, { cacheKey: "official-en-ArticleMenu" });
  const versionDates = buildVersionDates(menu);
  for (const [version, startIso] of options.versionStarts || []) {
    versionDates.set(version, startIso);
  }
  const selected = menu
    .filter((article) => ARTICLE_SELECT.test(article.articleTitle || ""))
    .sort((a, b) => String(a.startTime || "").localeCompare(String(b.startTime || "")));
  const unmatchedArticles = menu
    .filter(
      (article) =>
        /Convene/i.test(article.articleTitle || "") &&
        !ARTICLE_SELECT.test(article.articleTitle || "") &&
        !/Convene Details|Event Preview|Event Notice|Anniversary Event|Login Event|^Anniversary (?:Resonator|Weapon) Convene/i.test(article.articleTitle || ""),
    )
    .map((article) => ({
      articleId: article.articleId,
      title: article.articleTitle,
      startTime: article.startTime,
    }));

  const raw = await mapLimit(selected, 6, async (item) => {
    try {
      const article = await fetchJson(`${GLOBAL_BASE}article/${item.articleId}.json`, {
        cacheKey: `official-en-article-${item.articleId}`,
      });
      const merged = {
        ...article,
        articleId: item.articleId,
        articleTitle: item.articleTitle,
        startTime: item.startTime,
        url: `https://wutheringwaves.kurogames.com/en/main/news/detail/${item.articleId}`,
      };
      const banners = parseArticleBanners(merged, versionDates);
      const images = Array.from(String(merged.articleContent || "").matchAll(/<img[^>]+src="([^"]+)"/g)).map((m) => m[1]);
      return { article: merged, banners, images };
    } catch (error) {
      return { article: null, banners: [], error: `${item.articleId}: ${error.message}` };
    }
  });

  const rawBanners = raw.flatMap((entry) => entry.banners);
  const bannerImages = new Map();
  const imageReport = { articlesWithBanners: 0, mappedArticles: 0, unmappedArticles: [] };
  for (const entry of raw) {
    const banners = entry.banners || [];
    const images = entry.images || [];
    if (!banners.length) continue;
    imageReport.articlesWithBanners += 1;
    const attach = (banner, url) => {
      if (!url) return;
      banner.imageUrl = url;
      if (!bannerImages.has(banner.titleEn)) bannerImages.set(banner.titleEn, url);
    };
    if (banners.length === images.length) {
      banners.forEach((banner, index) => attach(banner, images[index]));
      imageReport.mappedArticles += 1;
    } else if (banners.length === 1 && images.length >= 1) {
      attach(banners[0], images[0]);
      imageReport.mappedArticles += 1;
    } else if (images.length > banners.length) {
      banners.forEach((banner, index) => attach(banner, images[index]));
      imageReport.mappedArticles += 1;
    } else {
      imageReport.unmappedArticles.push({
        articleId: entry.article?.articleId ?? null,
        title: entry.article?.articleTitle ?? null,
        banners: banners.length,
        images: images.length,
      });
    }
  }
  const errors = raw.filter((entry) => entry.error).map((entry) => entry.error);
  return {
    rawBanners,
    bannerImages,
    imageReport,
    unmatchedArticles,
    versionDates,
    errors,
    menu,
    source: {
      id: "official-articles",
      kind: "official",
      url: `${GLOBAL_BASE}ArticleMenu.json`,
      retrieved_at: new Date().toISOString(),
    },
  };
}

export async function fetchOfficialRulesArticle() {
  const article = await fetchJson(`${GLOBAL_BASE}article/758.json`, {
    cacheKey: "official-en-article-758",
  });
  return article;
}
