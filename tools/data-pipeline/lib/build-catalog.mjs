import { POOL_TYPES, RULE_PACKS } from "./pool-types.mjs";
import { validateCatalog } from "./validate.mjs";

const DEFAULT_RULE_PACK_BY_POOL = new Map(POOL_TYPES.map((pool) => [pool.id, pool.default_rule_pack]));

function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function normalizeTitle(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveName(nanoka, kind, name) {
  const index = kind === "weapon" ? nanoka.weaponIndex : nanoka.characterIndex;
  return index.get(nanoka.normalizeName(name)) || null;
}

export function dedupeRawBanners(rawBanners) {
  const map = new Map();
  for (const banner of rawBanners) {
    const key = `${banner.poolType}|${normalizeTitle(banner.titleEn)}|${banner.start}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...banner, upFour: [...(banner.upFour || [])] });
    } else {
      existing.upFour = Array.from(new Set([...(existing.upFour || []), ...(banner.upFour || [])]));
      if ((banner.upFive || []).length > (existing.upFive || []).length) {
        existing.upFive = [...banner.upFive];
      }
      if (banner.rulePack) existing.rulePack = banner.rulePack;
      if (banner.verification) existing.verification = banner.verification;
      if (banner.sources?.length) existing.sources = Array.from(new Set([...(existing.sources || []), ...banner.sources]));
    }
  }
  return Array.from(map.values());
}

function buildSources(official, nanoka, datamine, overrides, rawBanners) {
  const now = new Date().toISOString();
  const sources = new Map();
  const add = (source) => {
    if (!sources.has(source.id)) sources.set(source.id, source);
  };
  add({
    id: "official-convene-details",
    kind: "official",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/758",
    retrieved_at: now,
  });
  add({
    id: "official-featured-convene-rules",
    kind: "official",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/6027",
    retrieved_at: now,
  });
  add({
    id: "official-cn-convene-probabilities",
    kind: "official",
    url: "https://media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/zh/article/4954.json",
    retrieved_at: now,
  });
  add({
    id: "official-bilibili-giveback-2024",
    kind: "official",
    url: "https://t.bilibili.com/935070352407527440",
    retrieved_at: now,
  });
  add({
    id: "official-bilibili-reverb-3-5-resonator",
    kind: "official",
    url: "https://t.bilibili.com/1222899597942194182",
    retrieved_at: now,
  });
  add({
    id: "official-bilibili-reverb-3-5-weapon",
    kind: "official",
    url: "https://t.bilibili.com/1222900886440771592",
    retrieved_at: now,
  });
  add({
    id: "official-bilibili-reverb-3-8-resonator",
    kind: "official",
    url: "https://t.bilibili.com/1269285244720119815",
    retrieved_at: now,
  });
  add({
    id: "official-bilibili-reverb-3-8-weapon",
    kind: "official",
    url: "https://t.bilibili.com/1269286533211357200",
    retrieved_at: now,
  });
  add({
    id: "official-articles-menu",
    kind: "official",
    url: "https://hw-media-cdn-mingchao.kurogame.com/akiwebsite/website2.0/json/G152/en/ArticleMenu.json",
    retrieved_at: official.source?.retrieved_at || now,
  });
  add({
    id: "official-bilibili-dynamic",
    kind: "official",
    url: "https://space.bilibili.com/1955897084",
    retrieved_at: now,
  });
  add({
    id: "official-collab-rerun-4-0",
    kind: "official",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/5878",
    retrieved_at: now,
  });
  add({
    id: "manual-override-collab-rerun",
    kind: "manual",
    url: "https://wutheringwaves.kurogames.com/en/main/news/detail/5878",
    retrieved_at: now,
  });
  add(nanoka.source);
  add(datamine.source);
  for (const raw of rawBanners) {
    if (raw.articleId && raw.sourceUrl) {
      add({
        id: `official-article-${raw.articleId}`,
        kind: "official",
        url: raw.sourceUrl,
        retrieved_at: now,
      });
    }
    for (const sid of raw.sources || []) {
      if (sid === "manual-override-collab-rerun") continue;
      if (!sources.has(sid) && sid === "official-collab-rerun-4-0") {
        add({
          id: sid,
          kind: "official",
          url: "https://wutheringwaves.kurogames.com/en/main/news/detail/5878",
          retrieved_at: now,
        });
      }
    }
  }
  return sources;
}

function buildVersionTimeline(versionDates) {
  const entries = Array.from((versionDates || new Map()).entries())
    .map(([version, value]) => [version, String(value)])
    .filter(([version, value]) => /^\d+\.\d+$/.test(version) && /^\d{4}-\d{2}-\d{2}/.test(value))
    .map(([version, value]) => [
      version,
      value.slice(0, 10),
      /T\d{2}:\d{2}/.test(value) ? value : `${value}T10:00:00+08:00`,
    ]);
  if (!entries.some(([version]) => version === "1.0")) {
    entries.push(["1.0", "2024-05-23", "2024-05-23T10:00:00+08:00"]);
  }
  return entries.sort((a, b) => a[1].localeCompare(b[1]));
}

// Version-launch banners say "Version X update". Their authoritative start is the
// CN maintenance start time (e.g. 04:00, or 06:00 for 1.1/1.2), because servers can
// open before the announced end of maintenance. If a parsed banner still carries the
// generic 10:00 launch placeholder on a known version date, move it to that start.
function normalizeVersionLaunchStart(startIso, timeline) {
  const date = String(startIso || "").slice(0, 10);
  if (!String(startIso).endsWith("T10:00:00+08:00")) return startIso;
  const hit = timeline.find(([, versionDate]) => versionDate === date);
  return hit ? hit[2] : startIso;
}

function versionForDate(startIso, timeline) {
  const date = String(startIso || "").slice(0, 10);
  let picked = timeline[0]?.[0] ?? "1.0";
  for (const [version, versionDate] of timeline) {
    if (versionDate <= date) picked = version;
    else break;
  }
  return picked;
}

export function buildCatalog({ nanoka, official, datamine, overrides, cnTitles }) {
  const cn = cnTitles || { titleFor: () => null };
  const errors = [];
  const warnings = [];
  const versionTimeline = buildVersionTimeline(official.versionDates);
  const missingZhTitles = new Set();
  const unresolvedFive = [];
  const unresolvedFour = [];

  const standardResonators = (overrides.standardRosterOverrides?.resonators || [])
    .map((name) => resolveName(nanoka, "resonator", name))
    .filter(Boolean)
    .map((r) => r.id);
  const standardWeapons = (overrides.standardRosterOverrides?.weapons || [])
    .map((name) => resolveName(nanoka, "weapon", name))
    .filter(Boolean)
    .map((r) => r.id);
  if (!standardResonators.length) errors.push("standard resonator roster is empty");
  if (!standardWeapons.length) errors.push("standard weapon roster is empty");

  const rawAll = [];
  for (const raw of official.rawBanners) {
    rawAll.push({
      ...raw,
      verification: raw.poolType === 1 || raw.poolType === 2 ? "confirmed" : "confirmed",
      rulePack: DEFAULT_RULE_PACK_BY_POOL.get(raw.poolType) || "provisional-special",
      sources: raw.articleId ? [`official-article-${raw.articleId}`] : [],
      fromOverride: false,
    });
  }
  for (const raw of overrides.banners || []) {
    const original = (official.rawBanners || []).find(
      (item) =>
        item.poolType === raw.poolType && normalizeTitle(item.titleEn) === normalizeTitle(raw.titleEn),
    );
    rawAll.push({
      ...raw,
      upFour: raw.upFour?.length ? raw.upFour : [...(original?.upFour || [])],
      verification: raw.verification || "provisional",
      rulePack: raw.rulePack || "provisional-special",
      sources: raw.sources || [],
      fromOverride: true,
    });
  }
  const deduped = dedupeRawBanners(rawAll);

  const titleOverrides = overrides.bannerTitleZh || {};
  const banners = [];
  const bannerImageUrls = new Map();
  const usedIds = new Set();

  for (const raw of deduped) {
    const kind = raw.kind;
    const fiveResources = [];
    for (const name of raw.upFive || []) {
      const resource = resolveName(nanoka, kind, name);
      if (!resource) unresolvedFive.push({ title: raw.titleEn, name, kind });
      else fiveResources.push(resource);
    }
    if (!fiveResources.length) continue;

    const fourResources = [];
    for (const name of raw.upFour || []) {
      const resource = resolveName(nanoka, kind, name);
      if (resource) {
        if (!fiveResources.some((r) => r.id === resource.id) && !fourResources.some((r) => r.id === resource.id)) {
          fourResources.push(resource);
        }
      } else {
        unresolvedFour.push({ title: raw.titleEn, name, kind });
      }
    }

    let titleEn = raw.titleEn;
    let titleZh;
    const singleFeaturedWeapon =
      kind === "weapon" && [2, 11].includes(raw.poolType) && fiveResources.length === 1;
    if (singleFeaturedWeapon) {
      // Single-UP weapon banners are named after the featured 5-star weapon.
      titleEn = fiveResources[0].name.en || titleEn;
      titleZh = fiveResources[0].name["zh-Hans"];
    } else {
      const key = normalizeTitle(titleEn);
      const primaryZh = fiveResources[0].name["zh-Hans"];
      titleZh =
        raw.titleZh ||
        titleOverrides[key] ||
        titleOverrides[raw.titleEn] ||
        cn.titleFor(kind, primaryZh, raw.poolType) ||
        datamine.titleZh.get(key) ||
        null;
      if (!titleZh) {
        if (kind === "resonator" || kind === "weapon") {
          // Last-resort display name: the featured character/weapon name is always
          // localized and more useful to players than an English event title.
          titleZh = primaryZh;
        }
        missingZhTitles.add(raw.titleEn);
      }
    }

    for (const region of ["cn", "global"]) {
      let id = `${region}-${slugify(titleEn)}-${String(raw.start).slice(0, 10)}`;
      if (usedIds.has(id)) {
        let n = 2;
        while (usedIds.has(`${id}-${n}`)) n++;
        id = `${id}-${n}`;
      }
      usedIds.add(id);
      if (raw.imageUrl) bannerImageUrls.set(id, raw.imageUrl);
      banners.push({
        id,
        pool_type: raw.poolType,
        region,
        version: [3, 4].includes(raw.poolType) ? "常驻" : versionForDate(raw.start, versionTimeline),
        verification: raw.verification,
        title: { "zh-Hans": titleZh, en: titleEn },
        run_kind: "special",
        rerun_ordinal: null,
        starts_at: normalizeVersionLaunchStart(raw.start, versionTimeline),
        ends_at: raw.end,
        featured_five_star_ids: fiveResources.map((r) => r.id),
        featured_four_star_ids: fourResources.map((r) => r.id),
        attribution: null,
        rule_pack: raw.rulePack,
        sources: raw.sources?.length ? raw.sources : ["official-articles-menu"],
      });
    }
  }

  // Standard always-open banners.
  for (const region of ["cn", "global"]) {
    banners.push({
      id: `${region}-standard-resonator-2026`,
      pool_type: 3,
      region,
      version: "常驻",
      verification: "confirmed",
      title: { "zh-Hans": "角色常驻唤取", en: "Standard Resonator Convene" },
      run_kind: "special",
      rerun_ordinal: null,
      starts_at: "2024-05-23T10:00:00+08:00",
      ends_at: "2099-12-31T23:59:59+08:00",
      featured_five_star_ids: standardResonators,
      featured_four_star_ids: [],
      attribution: null,
      rule_pack: "standard-resonator-2026",
      sources: ["official-convene-details"],
    });
    banners.push({
      id: `${region}-standard-weapon-2026`,
      pool_type: 4,
      region,
      version: "常驻",
      verification: "confirmed",
      title: { "zh-Hans": "武器常驻唤取", en: "Standard Weapon Convene" },
      run_kind: "special",
      rerun_ordinal: null,
      starts_at: "2024-05-23T10:00:00+08:00",
      ends_at: "2099-12-31T23:59:59+08:00",
      featured_five_star_ids: standardWeapons,
      featured_four_star_ids: [],
      attribution: null,
      rule_pack: "standard-weapon-2026",
      sources: ["official-convene-details"],
    });
  }

  // Rerun ordinals derived from featured 5-star history.
  const histories = new Map();
  const ordered = [...banners].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  for (const banner of ordered) {
    if (![1, 2, 10, 11].includes(banner.pool_type)) continue;
    const primary = banner.featured_five_star_ids[0];
    if (primary === undefined) continue;
    const key = `${banner.region}|${banner.pool_type}|${primary}`;
    const count = histories.get(key) || 0;
    if (count === 0) {
      banner.run_kind = "debut";
      banner.rerun_ordinal = null;
    } else {
      banner.run_kind = "rerun";
      banner.rerun_ordinal = count;
    }
    histories.set(key, count + 1);
  }

  // Any overlapping banners of the same region/pool type need explicit attribution.
  const byGroup = new Map();
  banners.forEach((banner, index) => {
    const key = `${banner.region}|${banner.pool_type}`;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push({ banner, index });
  });
  for (const items of byGroup.values()) {
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i].banner;
        const b = items[j].banner;
        if (Date.parse(a.starts_at) < Date.parse(b.ends_at) && Date.parse(b.starts_at) < Date.parse(a.ends_at)) {
          if (!a.attribution) a.attribution = { strategy: "featured_resource", scope: "five_star" };
          if (!b.attribution) b.attribution = { strategy: "featured_resource", scope: "five_star" };
        }
      }
    }
  }

  banners.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id));

  const sources = buildSources(official, nanoka, datamine, overrides, rawAll);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const datePart = `${now.getUTCFullYear()}.${pad(now.getUTCMonth() + 1)}.${pad(now.getUTCDate())}`;
  const seqPart = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}01`;

  const catalog = {
    schema_version: 2,
    sequence: Number(seqPart),
    catalog_version: `${datePart}.1`,
    published_at: now.toISOString(),
    min_app_version: "0.1.0",
    game_version: nanoka.version,
    servers: [],
    pool_types: POOL_TYPES,
    resources: nanoka.resources.map((r) => ({
      id: r.id,
      kind: r.kind,
      rarity: r.rarity,
      name: r.name,
      aliases: r.aliases,
    })),
    rosters: [
      { id: "standard-resonators", resource_ids: standardResonators },
      { id: "standard-weapons", resource_ids: standardWeapons },
    ],
    rule_packs: RULE_PACKS,
    banners,
    sources: Array.from(sources.values()),
  };

  const validation = validateCatalog(catalog, {
    gapAllowances: overrides.gapAllowances || [],
  });
  if (unresolvedFive.length) {
    for (const item of unresolvedFive) {
      errors.push(`unresolved 5-star UP '${item.name}' (${item.kind}) in '${item.title}'`);
    }
  }

  return {
    catalog,
    bannerImageUrls,
    validation,
    errors,
    warnings,
    report: {
      generated_at: now.toISOString(),
      game_version: nanoka.version,
      nanoka_hotfix: nanoka.hotfix,
      raw_official_banners: official.rawBanners.length,
      deduped_banners: deduped.length,
      override_banners: (overrides.banners || []).length,
      unresolved_five: unresolvedFive,
      unresolved_four: unresolvedFour,
      missing_zh_titles: Array.from(missingZhTitles),
      official_errors: official.errors,
      image_report: official.imageReport || null,
      unmatched_official_articles: official.unmatchedArticles || [],
      upcoming_banners: banners.filter((b) => Date.parse(b.starts_at) > now.getTime()).length,
      versions: Array.from(new Set(banners.map((b) => b.version))).sort(),
      validation,
    },
  };
}
