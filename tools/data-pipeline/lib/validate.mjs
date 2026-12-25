const REQUIRED_SOURCE_FIELDS = ["id", "kind", "url", "retrieved_at"];

function parseTime(value) {
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

export function validateCatalog(catalog, options = {}) {
  const errors = [];
  const warnings = [];
  const now = options.now ? new Date(options.now).getTime() : Date.now();

  if (catalog.schema_version !== 2) errors.push("schema_version must be 2");
  if (!catalog.catalog_version) errors.push("catalog_version required");
  if (parseTime(catalog.published_at) === null) errors.push("published_at must be RFC3339");
  if (!/^\d+\.\d+\.\d+/.test(catalog.min_app_version || "")) errors.push("min_app_version must be semver");

  const uniq = (items, key, label) => {
    const seen = new Set();
    for (const item of items || []) {
      if (!item[key] && item[key] !== 0) errors.push(`empty ${label}`);
      const value = String(item[key]);
      if (seen.has(value)) errors.push(`duplicate ${label} '${value}'`);
      seen.add(value);
    }
    return seen;
  };
  const sourceIds = uniq(catalog.sources, "id", "source id");
  const sourceById = new Map((catalog.sources || []).map((s) => [s.id, s]));
  for (const source of catalog.sources || []) {
    for (const field of REQUIRED_SOURCE_FIELDS) {
      if (source[field] === undefined || source[field] === null || source[field] === "") {
        errors.push(`source '${source.id}' missing ${field}`);
      }
    }
    try {
      const url = new URL(source.url);
      if (!/^https?:$/.test(url.protocol)) throw new Error("scheme");
    } catch {
      errors.push(`source '${source.id}' has invalid URL`);
    }
  }
  const isOfficialSource = (id) => sourceById.get(id)?.kind === "official";

  const resourceById = new Map();
  for (const r of catalog.resources || []) {
    if (!Number.isInteger(r.id) || r.id < 0) errors.push(`resource id invalid: ${r.id}`);
    if (!["resonator", "weapon"].includes(r.kind)) errors.push(`resource ${r.id} has invalid kind`);
    if (![3, 4, 5].includes(r.rarity)) errors.push(`resource ${r.id} has invalid rarity`);
    if (!r.name || !(r.name["zh-Hans"] || r.name.en)) errors.push(`resource ${r.id} has no name`);
    if (resourceById.has(r.id)) errors.push(`duplicate resource id ${r.id}`);
    resourceById.set(r.id, r);
  }
  if (resourceById.size < 180) errors.push(`resource registry too small (${resourceById.size})`);
  const resonatorCount = (catalog.resources || []).filter((r) => r.kind === "resonator").length;
  const weaponCount = (catalog.resources || []).filter((r) => r.kind === "weapon").length;
  if (resonatorCount < 60) errors.push(`resonator coverage too small (${resonatorCount})`);
  if (weaponCount < 120) errors.push(`weapon coverage too small (${weaponCount})`);

  const rosterById = new Map();
  for (const roster of catalog.rosters || []) {
    if (rosterById.has(roster.id)) errors.push(`duplicate roster '${roster.id}'`);
    rosterById.set(roster.id, roster);
    if (!(roster.resource_ids || []).length) errors.push(`roster '${roster.id}' is empty`);
    for (const id of roster.resource_ids || []) {
      if (!resourceById.has(id)) errors.push(`roster '${roster.id}' references unknown resource ${id}`);
    }
  }
  for (const required of ["standard-resonators", "standard-weapons"]) {
    if (!rosterById.has(required)) errors.push(`missing roster '${required}'`);
  }
  for (const roster of catalog.rosters || []) {
    const expectedKind = roster.id.includes("weapon") ? "weapon" : roster.id.includes("resonator") ? "resonator" : null;
    if (!expectedKind) continue;
    for (const id of roster.resource_ids || []) {
      const resource = resourceById.get(id);
      if (!resource) continue;
      if (resource.rarity !== 5) errors.push(`roster '${roster.id}' resource ${id} must be 5-star`);
      if (resource.kind !== expectedKind) errors.push(`roster '${roster.id}' resource ${id} kind mismatch`);
    }
  }
  const standardIds = new Set();
  for (const roster of catalog.rosters || []) {
    for (const id of roster.resource_ids || []) standardIds.add(id);
  }

  const poolIds = new Set();
  const poolById = new Map();
  for (const pool of catalog.pool_types || []) {
    if (poolIds.has(pool.id)) errors.push(`duplicate pool type ${pool.id}`);
    poolIds.add(pool.id);
    poolById.set(pool.id, pool);
    if (pool.default_rule_pack && !(catalog.rule_packs || []).some((r) => r.id === pool.default_rule_pack)) {
      errors.push(`pool type ${pool.id} references unknown rule pack '${pool.default_rule_pack}'`);
    }
  }
  if (poolIds.size !== 15) errors.push(`expected 15 pool types, got ${poolIds.size}`);

  const ruleById = new Map();
  for (const rule of catalog.rule_packs || []) {
    if (ruleById.has(rule.id)) errors.push(`duplicate rule pack '${rule.id}'`);
    ruleById.set(rule.id, rule);
    for (const sid of rule.sources || []) {
      if (!sourceIds.has(sid)) errors.push(`rule pack '${rule.id}' references unknown source '${sid}'`);
    }
    if (rule.standard_roster && !rosterById.has(rule.standard_roster)) {
      errors.push(`rule pack '${rule.id}' references unknown roster '${rule.standard_roster}'`);
    }
    if (rule.status === "confirmed") {
      if (!(rule.sources || []).some(isOfficialSource)) errors.push(`confirmed rule pack '${rule.id}' needs official source`);
      if (rule.hard_pity === null || rule.hard_pity === undefined) errors.push(`confirmed rule pack '${rule.id}' missing hard_pity`);
      if (rule.featured_policy === "unknown") errors.push(`confirmed rule pack '${rule.id}' has unknown featured_policy`);
      if (rule.carry?.mode === "unknown") errors.push(`confirmed rule pack '${rule.id}' has unknown carry`);
      if (rule.featured_policy === "coin_flip_with_guarantee" && !rule.standard_roster) {
        errors.push(`confirmed coin-flip rule pack '${rule.id}' needs standard_roster`);
      }
    } else if (
      rule.hard_pity !== null ||
      rule.featured_policy !== "unknown" ||
      rule.carry?.mode !== "unknown" ||
      rule.standard_roster
    ) {
      errors.push(`unconfirmed rule pack '${rule.id}' must keep values null/unknown`);
    }
  }

  const bannerIds = new Set();
  const timing = [];
  for (const banner of catalog.banners || []) {
    if (bannerIds.has(banner.id)) errors.push(`duplicate banner id '${banner.id}'`);
    bannerIds.add(banner.id);
    const pool = poolById.get(banner.pool_type);
    if (!pool) errors.push(`banner '${banner.id}' references unknown pool type ${banner.pool_type}`);
    if (!["cn", "global"].includes(banner.region)) errors.push(`banner '${banner.id}' invalid region`);
    if (!ruleById.has(banner.rule_pack)) errors.push(`banner '${banner.id}' references unknown rule pack`);
    for (const sid of banner.sources || []) {
      if (!sourceIds.has(sid)) errors.push(`banner '${banner.id}' references unknown source '${sid}'`);
    }
    if (!banner.title || !(banner.title["zh-Hans"] || banner.title.en)) errors.push(`banner '${banner.id}' missing title`);
    if ([3, 4].includes(banner.pool_type)) {
      if (banner.version !== "常驻") errors.push(`banner '${banner.id}' standard pool version must be 常驻`);
    } else if (!/^\d+\.\d+$/.test(banner.version || "")) {
      errors.push(`banner '${banner.id}' missing or invalid version '${banner.version || ""}'`);
    }
    if (![3, 4].includes(banner.pool_type)) {
      const zhTitle = banner.title?.["zh-Hans"];
      if (!zhTitle) errors.push(`banner '${banner.id}' missing zh-Hans title`);
      else if (zhTitle === banner.title.en) errors.push(`banner '${banner.id}' falls back to English title`);
    }
    const start = parseTime(banner.starts_at);
    const end = parseTime(banner.ends_at);
    if (start === null || end === null || end <= start) errors.push(`banner '${banner.id}' has invalid time range`);
    else timing.push({ banner, start, end });
    if (banner.verification === "confirmed") {
      if (!(banner.sources || []).some(isOfficialSource)) errors.push(`confirmed banner '${banner.id}' needs official source`);
      if (!(banner.featured_five_star_ids || []).length) errors.push(`confirmed banner '${banner.id}' has no featured five stars`);
    }
    const expectedKind = pool?.resource_kind;
    for (const id of banner.featured_five_star_ids || []) {
      const resource = resourceById.get(id);
      if (!resource) errors.push(`banner '${banner.id}' references unknown resource ${id}`);
      else {
        if (resource.rarity !== 5) errors.push(`banner '${banner.id}' featured five-star ${id} is not 5-star`);
        if (expectedKind && resource.kind !== expectedKind) {
          errors.push(`banner '${banner.id}' resource ${id} kind ${resource.kind} does not match pool kind ${expectedKind}`);
        }
        if (![3, 4].includes(banner.pool_type) && standardIds.has(id)) errors.push(`banner '${banner.id}' featured five-star ${id} overlaps standard roster`);
      }
    }
    for (const id of banner.featured_four_star_ids || []) {
      const resource = resourceById.get(id);
      if (!resource) errors.push(`banner '${banner.id}' references unknown resource ${id}`);
      else {
        if (resource.rarity !== 4) errors.push(`banner '${banner.id}' featured four-star ${id} is not 4-star`);
        if (expectedKind && resource.kind !== expectedKind) {
          errors.push(`banner '${banner.id}' resource ${id} kind ${resource.kind} does not match pool kind ${expectedKind}`);
        }
      }
    }
    if (![3, 4].includes(banner.pool_type) && !(banner.featured_four_star_ids || []).length) {
      errors.push(`banner '${banner.id}' has no featured four-star list`);
    }
    if (banner.attribution) {
      if (!(banner.attribution.strategy === "featured_resource" && banner.attribution.scope === "five_star")) {
        errors.push(`banner '${banner.id}' has unsupported attribution`);
      }
    }
    if (banner.run_kind === "rerun" && banner.rerun_ordinal === null) {
      warnings.push(`banner '${banner.id}' rerun ordinal unknown`);
    }
  }

  for (let i = 0; i < timing.length; i++) {
    for (let j = i + 1; j < timing.length; j++) {
      const a = timing[i];
      const b = timing[j];
      if (a.banner.pool_type !== b.banner.pool_type || a.banner.region !== b.banner.region) continue;
      if (a.start < b.end && b.start < a.end) {
        const ok = (x) => x.banner.attribution?.strategy === "featured_resource" && x.banner.attribution?.scope === "five_star";
        if (!ok(a) || !ok(b)) {
          errors.push(`overlapping banners '${a.banner.id}' and '${b.banner.id}' must declare attribution`);
        }
      }
    }
  }

  // Current featured resonator/weapon banners must exist in both regions.
  for (const region of ["cn", "global"]) {
    for (const poolType of [1, 2]) {
      const active = timing.some(
        (x) => x.banner.region === region && x.banner.pool_type === poolType && x.start <= now && now < x.end,
      );
      if (!active) errors.push(`no active banner for region=${region} pool_type=${poolType}`);
    }
  }

  // Coverage gaps for featured banners over the last two years.
  const gaps = [];
  const allowances = options.gapAllowances || [];
  for (const region of ["cn", "global"]) {
    for (const poolType of [1, 2]) {
      const spans = timing
        .filter((x) => x.banner.region === region && x.banner.pool_type === poolType)
        .map((x) => [x.start, Math.min(x.end, now)])
        .sort((a, b) => a[0] - b[0]);
      if (!spans.length) continue;
      let cursor = spans[0][0];
      for (const [start, end] of spans) {
        if (start > cursor) {
          const gapDays = (start - cursor) / 86_400_000;
          if (gapDays > 21) {
            const gap = { region, poolType, from: new Date(cursor).toISOString(), to: new Date(start).toISOString(), days: Math.round(gapDays) };
            const allowed = allowances.some(
              (a) =>
                a.region === region &&
                a.poolType === poolType &&
                Date.parse(a.from) <= cursor + 86_400_000 &&
                Date.parse(a.to) >= start - 86_400_000,
            );
            gaps.push({ ...gap, allowed });
            if (!allowed && options.strictGaps !== false) {
              errors.push(`coverage gap ${gap.days}d for region=${region} pool_type=${poolType} ${gap.from} -> ${gap.to}`);
            }
          }
        }
        cursor = Math.max(cursor, end);
      }
    }
  }

  const stats = {
    resources: resourceById.size,
    resonators: resonatorCount,
    weapons: weaponCount,
    banners: (catalog.banners || []).length,
    active_cn: timing.filter((x) => x.banner.region === "cn" && x.start <= now && now < x.end).length,
    active_global: timing.filter((x) => x.banner.region === "global" && x.start <= now && now < x.end).length,
  };

  return { ok: errors.length === 0, errors, warnings, gaps, stats };
}
