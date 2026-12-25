import { fetchJson } from "../lib/http.mjs";

const BASE = "https://static.nanoka.cc";

export function nanokaImageUrl(gamePath) {
  if (!gamePath) return null;
  const suffix = gamePath.replace("/Game/Aki/UI", "").split(".")[0];
  return `${BASE}/assets/ww${suffix}.webp`;
}

function normalizeName(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export async function loadNanoka() {
  const manifest = await fetchJson(`${BASE}/manifest.json`, { cacheKey: "nanoka-manifest" });
  const info = manifest.ww;
  const version = info.latest;
  const [characters, weapons] = await Promise.all([
    fetchJson(`${BASE}/ww/${version}/character.json`, { cacheKey: `nanoka-${version}-character` }),
    fetchJson(`${BASE}/ww/${version}/weapon.json`, { cacheKey: `nanoka-${version}-weapon` }),
  ]);

  const resources = [];
  const characterIndex = new Map();
  const weaponIndex = new Map();
  const byId = new Map();

  for (const [id, item] of Object.entries(characters)) {
    if (!/^\d+$/.test(id) || !item.zh || ![3, 4, 5].includes(item.rank)) continue;
    const entry = {
      id: Number(id),
      kind: "resonator",
      rarity: item.rank,
      name: { "zh-Hans": item.zh, en: item.en || item.zh },
      aliases: [item.en, item.zh].filter(Boolean),
      iconPath: item.icon || null,
      portraitPath: item.portrait || item.background || null,
    };
    resources.push(entry);
    byId.set(`${entry.kind}:${entry.id}`, entry);
    entry._nickname = item.nickname || null;
    // Official names always take priority over community nicknames; nicknames are
    // indexed in a second pass so a 5★ nickname (e.g. Qingxiao -> "Lumi") can never
    // shadow the real 4★ Lumi (1504).
    for (const name of [item.en, item.zh]) {
      if (!name) continue;
      const key = normalizeName(name);
      if (!characterIndex.has(key)) characterIndex.set(key, entry);
    }
  }
  for (const entry of resources) {
    if (entry.kind !== "resonator" || !entry._nickname) continue;
    const key = normalizeName(entry._nickname);
    if (key && !characterIndex.has(key)) characterIndex.set(key, entry);
  }
  for (const entry of resources) delete entry._nickname;
  for (const [id, item] of Object.entries(weapons)) {
    if (!/^\d+$/.test(id) || !item.zh || ![3, 4, 5].includes(item.rank)) continue;
    const entry = {
      id: Number(id),
      kind: "weapon",
      rarity: item.rank,
      name: { "zh-Hans": item.zh, en: item.en || item.zh },
      aliases: [item.en, item.zh].filter(Boolean),
      iconPath: item.icon || null,
      portraitPath: null,
    };
    resources.push(entry);
    byId.set(`${entry.kind}:${entry.id}`, entry);
    for (const name of [item.en, item.zh]) {
      if (!name) continue;
      const key = normalizeName(name);
      if (!weaponIndex.has(key)) weaponIndex.set(key, entry);
    }
  }
  resources.sort((a, b) => a.kind.localeCompare(b.kind) || a.id - b.id);

  return {
    version,
    hotfix: info.new?.hotfix ?? null,
    resources,
    byId,
    characterIndex,
    weaponIndex,
    normalizeName,
    source: {
      id: "nanoka",
      kind: "community",
      url: "https://static.nanoka.cc/manifest.json",
      retrieved_at: new Date().toISOString(),
    },
  };
}
