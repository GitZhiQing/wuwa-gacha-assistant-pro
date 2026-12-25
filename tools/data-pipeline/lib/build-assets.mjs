import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { fetchBuffer, mapLimit, writeJson } from "./http.mjs";
import { nanokaImageUrl } from "../sources/nanoka.mjs";

const OUT_ROOT = path.resolve("src-tauri/resources/builtin/assets");
const OVERRIDES_ROOT = path.resolve("tools/data-pipeline");
const ICON_MAX_BYTES = 48 * 1024;
const PORTRAIT_MAX_BYTES = 260 * 1024;
const KEY_VISUAL_MAX_BYTES = 650 * 1024;
const KEY_VISUAL_WIDTH = 1920;
const KEY_VISUAL_QUALITIES = [94, 92, 90, 88, 86, 84, 80, 76, 72, 66, 60];
const gamekeeUrl = "https://www.gamekee.com/mc/631088.html";
const spaceUrl = "https://space.bilibili.com/1955897084";

function toHex(color) {
  if (!color) return null;
  const h = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${h(color.r)}${h(color.g)}${h(color.b)}`;
}

async function encodeWebp(
  raw,
  {
    width,
    height,
    square = false,
    maxBytes,
    minWidth = 0,
    qualities = [84, 78, 72, 66, 60, 54, 48, 42, 36],
  },
) {
  let factor = 1;
  for (let round = 0; round < 6; round++) {
    for (const quality of qualities) {
      let pipeline = sharp(raw, { limitInputPixels: 64 * 1024 * 1024 }).rotate();
      if (width || height) {
        const options = square
          ? { width: Math.round(width * factor), height: Math.round(height * factor), fit: "cover" }
          : {
              width: width ? Math.round(width * factor) : undefined,
              height: height ? Math.round(height * factor) : undefined,
              fit: "inside",
              withoutEnlargement: true,
            };
        pipeline = pipeline.resize(options);
      }
      const { data, info } = await pipeline.webp({ quality, effort: 4 }).toBuffer({ resolveWithObject: true });
      if (info.width < minWidth) continue;
      if (data.length <= maxBytes) {
        return { data, width: info.width, height: info.height, bytes: data.length };
      }
    }
    factor *= 0.85;
  }
  throw new Error(`could not fit image into ${maxBytes} bytes`);
}

async function dominantColor(buffer) {
  try {
    const stats = await sharp(buffer).stats();
    return toHex(stats.dominant);
  } catch {
    return null;
  }
}

async function saveFile(relativePath, data) {
  const file = path.join(OUT_ROOT, relativePath);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
}

function fallbackSvg(banner, palette) {
  const accent = palette.accent;
  const soft = palette.soft;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#f7fafc"/>
          <stop offset="0.55" stop-color="${soft}"/>
          <stop offset="1" stop-color="#eef3f6"/>
        </linearGradient>
        <linearGradient id="wave" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="${accent}" stop-opacity="0.20"/>
          <stop offset="1" stop-color="${accent}" stop-opacity="0"/>
        </linearGradient>
        <radialGradient id="glow" cx="0.82" cy="0.45" r="0.55">
          <stop offset="0" stop-color="${accent}" stop-opacity="0.24"/>
          <stop offset="1" stop-color="${accent}" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="1280" height="720" fill="url(#bg)"/>
      <rect width="1280" height="720" fill="url(#glow)"/>
      <path d="M0 540 C260 470 420 620 720 540 C940 482 1090 500 1280 450 L1280 720 L0 720 Z" fill="url(#wave)"/>
      <path d="M0 600 C280 540 470 680 760 600 C980 540 1120 560 1280 520 L1280 720 L0 720 Z" fill="${accent}" fill-opacity="0.08"/>
      <circle cx="1020" cy="360" r="280" fill="#ffffff" fill-opacity="0.62"/>
      <circle cx="1020" cy="360" r="244" fill="none" stroke="${accent}" stroke-opacity="0.32" stroke-width="2"/>
      <circle cx="1020" cy="360" r="206" fill="none" stroke="${accent}" stroke-opacity="0.16" stroke-width="2"/>
      <g fill="${accent}" fill-opacity="0.55">
        <path d="M150 150 l10 24 24 10 -24 10 -10 24 -10 -24 -24 -10 24 -10z"/>
        <circle cx="250" cy="240" r="4"/>
        <circle cx="340" cy="130" r="3"/>
        <circle cx="120" cy="330" r="3"/>
      </g>
      <g fill="${accent}" fill-opacity="0.12">
        <path d="M0 90 H420 L360 132 H0 Z"/>
        <path d="M0 144 H360 L300 186 H0 Z"/>
      </g>
      <rect x="0" y="0" width="1280" height="720" fill="none"/>
    </svg>`,
  );
}

async function generateFallbackCover({ resource, isWeapon }) {
  const palettes = isWeapon
    ? [
        { accent: "#c99a3c", soft: "#f6eedf" },
        { accent: "#2a9d98", soft: "#e7f4f3" },
      ]
    : [
        { accent: "#12aaa5", soft: "#e5f5f4" },
        { accent: "#c99a3c", soft: "#f7efe0" },
      ];
  const palette = palettes[(resource?.id ?? 0) % palettes.length];
  const layers = [];
  if (resource) {
    const gamePath = resource.iconPath;
    if (gamePath) {
      try {
        const raw = await fetchBuffer(nanokaImageUrl(gamePath), { cacheKey: `nanoka-img-${gamePath}` });
        const mask = Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="420"><rect width="420" height="420" rx="44" fill="#fff"/></svg>`,
        );
        const art = await sharp(raw)
          .resize(420, 420, { fit: "cover" })
          .composite([{ input: mask, blend: "dest-in" }])
          .png()
          .toBuffer();
        layers.push({ input: art, left: 800, top: 140 });
      } catch {
        // fall through to abstract cover
      }
    }
  }
  let composed = sharp(fallbackSvg(null, palette));
  if (layers.length) composed = composed.composite(layers);
  const raw = await composed.png().toBuffer();
  return encodeWebp(raw, { width: 1280, maxBytes: KEY_VISUAL_MAX_BYTES });
}

export async function buildAssets({ nanoka, official, catalog, bannerImageUrls, cnBannerImages, overrides }) {
  console.log("→ building bundled art assets…");
  await fs.rm(OUT_ROOT, { recursive: true, force: true });
  await fs.mkdir(OUT_ROOT, { recursive: true });

  const assets = [];
  const missing = [];
  const generatedCovers = [];
  const sourceInfo = {
    name: "Nanoka",
    url: "https://static.nanoka.cc/",
    retrieved_at: new Date().toISOString(),
    credit: "Nanoka (nanoka.cc) 公开数据索引；游戏美术归库洛游戏所有",
  };
  const licenseNote = "非商业同人展示；素材版权归库洛游戏所有，来源方或权利方要求时可移除";

  // Character avatars/portraits and weapon icons.
  const resourceTasks = [];
  for (const resource of nanoka.resources) {
    if (resource.iconPath) {
      resourceTasks.push({ resource, role: resource.kind === "weapon" ? "weapon_icon" : "avatar", path: resource.iconPath });
    }
    if (resource.kind === "resonator" && resource.portraitPath) {
      resourceTasks.push({ resource, role: "portrait", path: resource.portraitPath });
    }
  }

  await mapLimit(resourceTasks, 6, async (task) => {
    const { resource, role, path: gamePath } = task;
    const url = nanokaImageUrl(gamePath);
    try {
      const raw = await fetchBuffer(url, { cacheKey: `nanoka-img-${gamePath}` });
      const isPortrait = role === "portrait";
      const encoded = await encodeWebp(
        raw,
        isPortrait
          ? { height: 1080, maxBytes: PORTRAIT_MAX_BYTES }
          : { width: 256, height: 256, square: true, maxBytes: ICON_MAX_BYTES, minWidth: 256 },
      );
      const relative = `${resource.kind}/${resource.id}/${role}.webp`;
      await saveFile(relative, encoded.data);
      const color = await dominantColor(encoded.data);
      assets.push({
        id: `${resource.kind}-${resource.id}-${role}`,
        subject: { type: resource.kind, id: resource.id },
        role,
        variants: [{ path: relative, width: encoded.width, height: encoded.height, bytes: encoded.bytes }],
        focus: null,
        dominant_color: color,
        lqip: null,
        source: sourceInfo,
        license_note: licenseNote,
      });
    } catch (error) {
      missing.push({ kind: resource.kind, id: resource.id, role, reason: error.message });
    }
  });
  console.log(`  resources: ${assets.length} assets, ${missing.length} missing`);

  // Banner key visuals: every banner gets a bundled Simplified Chinese cover.
  // Official Bilibili dynamic art (1920×1080 / 2560×1440 / 3840×2160 originals) is
  // encoded at 1920×1080 WebP with quality 86–94 (<=650 KB); Wiki/local art and
  // official announcement art act as fallbacks.
  const bannerImages = official.bannerImages || new Map();
  const resourceByKindId = new Map();
  for (const resource of nanoka.resources) resourceByKindId.set(`${resource.kind}:${resource.id}`, resource);
  const processedBannerImages = new Map();
  const localBannerImages = overrides?.bannerImageFiles || {};
  const wikiBannerImages = overrides?.wikiBannerImages || {};
  const bannerTasks = [];
  let wikiKeyVisuals = 0;
  let bilibiliKeyVisuals = 0;
  for (const banner of catalog.banners) {
    const cnEntry = cnBannerImages?.get(banner.id) || null;
    const cnImageUrl = cnEntry?.url || null;
    const imageUrl =
      cnImageUrl ||
      bannerImageUrls?.get(banner.id) ||
      bannerImages.get(banner.title.en) ||
      bannerImages.get(banner.title["zh-Hans"]);
    const wikiEntry = cnImageUrl ? null : wikiBannerImages[banner.title["zh-Hans"]] || null;
    const localFile = wikiEntry?.file || (cnImageUrl ? null : localBannerImages[String(banner.pool_type)]) || null;
    if (cnEntry) bilibiliKeyVisuals += 1;
    if (wikiEntry) wikiKeyVisuals += 1;
    bannerTasks.push({ banner, imageUrl: imageUrl || null, localFile, wikiEntry, cnEntry });
  }
  const savedBannerPaths = new Set();
  await mapLimit(bannerTasks, 4, async ({ banner, imageUrl, localFile, wikiEntry, cnEntry }) => {
    let relative = `banner/${banner.id}/key_visual.webp`;
    try {
      let encoded;
      let source;
      let color = null;
      if (localFile || imageUrl) {
        const sourceKey = localFile ? `local:${localFile}` : imageUrl;
        let processedPromise = processedBannerImages.get(sourceKey);
        if (!processedPromise) {
          processedPromise = (async () => {
            const raw = localFile
              ? await fs.readFile(path.join(OVERRIDES_ROOT, localFile))
              : await fetchBuffer(imageUrl, {
                  cacheKey: `official-img-${imageUrl}`,
                  headers: cnEntry ? { Referer: "https://www.bilibili.com/" } : undefined,
                });
            const result = await encodeWebp(raw, {
              width: KEY_VISUAL_WIDTH,
              maxBytes: KEY_VISUAL_MAX_BYTES,
              qualities: KEY_VISUAL_QUALITIES,
            });
            const hash = crypto.createHash("sha256").update(result.data).digest("hex").slice(0, 24);
            return {
              encoded: result,
              color: await dominantColor(result.data),
              relative: `banner/shared/${hash}/key_visual.webp`,
            };
          })();
          processedBannerImages.set(sourceKey, processedPromise);
        }
        const processed = await processedPromise;
        encoded = processed.encoded;
        color = processed.color;
        relative = processed.relative;
        source = cnEntry
          ? {
              name: "Wuthering Waves Official Bilibili Dynamic",
              url: `https://t.bilibili.com/${cnEntry.postId}`,
              retrieved_at: new Date().toISOString(),
              credit: "库洛游戏官方 Bilibili 动态简体中文卡池宣传图（仅作个人非商业同人展示）",
            }
          : localFile
            ? wikiEntry
              ? {
                  name: `Wuthering Waves Official CN Banner Artwork (${wikiEntry.source} Wiki)`,
                  url: wikiEntry.page,
                  retrieved_at: new Date().toISOString(),
                  credit: `库洛游戏官方简体中文卡池宣传图（${wikiEntry.source} Wiki 收录，仅作个人非商业同人展示）`,
                }
              : {
                  name: "Wuthering Waves Official Standard Banner Artwork",
                  url: "https://wutheringwaves.kurogames.com/",
                  retrieved_at: new Date().toISOString(),
                  credit: "库洛游戏官方常驻卡池宣传图（经公开媒体收录，仅作同人展示）",
                }
            : {
                name: "Wuthering Waves Official Website",
                url: imageUrl,
                retrieved_at: new Date().toISOString(),
                credit: "库洛游戏官方公告图片",
              };
      } else {
        const isStandard = [3, 4].includes(banner.pool_type);
        const resource = isStandard ? null : resourceByKindId.get(`${banner.kind || (banner.pool_type % 2 === 0 ? "weapon" : "resonator")}:${banner.featured_five_star_ids?.[0]}`);
        const kind = resource?.kind;
        const target = resource || (isStandard ? null : { id: banner.featured_five_star_ids?.[0] ?? 0, kind });
        encoded = await generateFallbackCover({
          resource: target,
          isWeapon: kind === "weapon" || [2, 4, 9, 11, 13, 15].includes(banner.pool_type),
        });
        source = {
          name: "Generated fallback art",
          url: "https://wutheringwaves.kurogames.com/",
          retrieved_at: new Date().toISOString(),
          credit: "应用自绘卡池封面（官方未提供可解析主视觉时使用）",
        };
        generatedCovers.push({ id: banner.id, title: banner.title["zh-Hans"] || banner.title.en });
      }
      if (!savedBannerPaths.has(relative)) {
        savedBannerPaths.add(relative);
        await saveFile(relative, encoded.data);
      }
      if (!color) color = await dominantColor(encoded.data);
      assets.push({
        id: `banner-${banner.id}-key_visual`,
        subject: { type: "banner", id: banner.id },
        role: "key_visual",
        variants: [{ path: relative, width: encoded.width, height: encoded.height, bytes: encoded.bytes }],
        focus: [0.5, 0.4],
        dominant_color: color,
        lqip: null,
        source,
        license_note: licenseNote,
      });
    } catch (error) {
      missing.push({ kind: "banner", id: banner.id, role: "key_visual", reason: error.message });
    }
  });
  console.log(`  banner key visuals: ${bannerTasks.length} tasks (${generatedCovers.length} generated fallback)`);

  assets.sort(
    (a, b) =>
      String(a.subject.type).localeCompare(String(b.subject.type)) ||
      String(a.subject.id).localeCompare(String(b.subject.id)) ||
      a.role.localeCompare(b.role),
  );

  const manifest = {
    schema_version: 1,
    version: catalog.catalog_version,
    generated_at: new Date().toISOString(),
    assets,
  };
  await writeJson(path.join(OUT_ROOT, "manifest.json"), manifest);

  const credits = {
    copyright:
      "本应用是非商业同人工具，与库洛游戏不存在隶属、授权或认可关系。《鸣潮》名称、角色、武器与游戏美术归库洛游戏所有。",
    updated_at: new Date().toISOString(),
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
        url: spaceUrl,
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
        url: gamekeeUrl,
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
  await writeJson(path.resolve("src-tauri/resources/builtin/credits.json"), credits);

  const report = {
    generated_at: new Date().toISOString(),
    asset_count: assets.length,
    banner_key_visuals: bannerTasks.length,
    official_key_visuals: bannerTasks.length - generatedCovers.length,
    bilibili_cn_key_visuals: bilibiliKeyVisuals,
    wiki_cn_key_visuals: wikiKeyVisuals,
    generated_fallback_covers: generatedCovers,
    missing,
  };
  await writeJson(path.resolve("data/snapshot/assets-report.json"), report);
  const counts = await countFiles(OUT_ROOT);
  console.log(`→ bundled assets written: ${counts.files} files, ${(counts.bytes / 1024 / 1024).toFixed(2)} MB`);
  return { assets, missing, report };
}

async function countFiles(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await countFiles(full);
      files += sub.files;
      bytes += sub.bytes;
    } else {
      files += 1;
      bytes += (await fs.stat(full)).size;
    }
  }
  return { files, bytes };
}
