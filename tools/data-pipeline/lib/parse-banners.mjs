const TYPE_MAP = {
  "featured resonator": { poolType: 1, kind: "resonator", category: "featured" },
  "featured weapon": { poolType: 2, kind: "weapon", category: "featured" },
  "collab resonator": { poolType: 10, kind: "resonator", category: "provisional" },
  "collab weapon": { poolType: 11, kind: "weapon", category: "provisional" },
  "reverb resonator": { poolType: 12, kind: "resonator", category: "provisional" },
  "reverb weapon": { poolType: 13, kind: "weapon", category: "provisional" },
};

function decodeEntities(value) {
  return value
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

export function htmlToLines(html) {
  const text = String(html ?? "")
    .replace(/<\s*(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|h[1-6]|tr|section|article)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function offsetDate(date, time) {
  return `${date}T${time}:00+08:00`;
}

function plusOneMinute(date, time) {
  const d = new Date(`${date}T${time}:00+08:00`);
  d.setMinutes(d.getMinutes() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  // Render in +08:00 explicitly.
  const local = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:00+08:00`;
}

export function parseDuration(value, versionDates, fallbackDate) {
  const text = String(value ?? "").replace(/\(server time\)/gi, "").trim();
  const range = text.match(
    /(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::\d{2})?\s*[-–—]\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::\d{2})?/,
  );
  if (range) {
    return {
      start: offsetDate(range[1], range[2]),
      end: plusOneMinute(range[3], range[4]),
    };
  }
  const versioned = text.match(
    /(?:Version\s+)?([0-9]+\.[0-9]+)\s+update\s*[-–—]\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::\d{2})?/i,
  );
  if (versioned) {
    const version = versioned[1];
    const startValue = versionDates.get(version) || fallbackDate;
    if (!startValue) return null;
    const start = /T\d{2}:\d{2}/.test(startValue)
      ? startValue
      : offsetDate(startValue, "10:00");
    return {
      start,
      end: plusOneMinute(versioned[2], versioned[3]),
    };
  }
  return null;
}

function splitNames(raw) {
  return raw
    .replace(/\b4-Star\s+(?:Resonator|Weapon)s?\s*:/gi, "")
    .split(/,|\band\b/i)
    .map((s) => s.replace(/[.。;；!！]+$/g, "").trim())
    .filter((s) => s.length >= 2 && s.length <= 60 && !/receive|boosted|drop rate/i.test(s));
}

function extractNames(sectionText, star) {
  const results = [];
  const re = new RegExp(`${star}-Star\\s+(?:Resonator|Weapon)s?\\s*:\\s*([^\\n]+)`, "gi");
  let match;
  while ((match = re.exec(sectionText))) {
    let chunk = match[1];
    const cut = chunk.search(/\b4-Star\s+(?:Resonator|Weapon)s?\s*:/i);
    if (cut >= 0) chunk = chunk.slice(0, cut);
    const tail = chunk.search(/\b(?:receive|will receive|boosted drop|drop rates?)\b/i);
    if (tail >= 0) chunk = chunk.slice(0, tail);
    for (const name of splitNames(chunk)) results.push(name);
  }
  return Array.from(new Set(results));
}

function extractDuration(sectionText) {
  const lines = sectionText.split(/\n+/);
  const dateOrUpdate = (line) => /\d{4}-\d{2}-\d{2}/.test(line) || /(?:Version\s+)?[\d.]+\s+update/i.test(line);
  for (let i = 0; i < lines.length; i++) {
    if (/duration/i.test(lines[i])) {
      if (dateOrUpdate(lines[i])) return lines[i];
      for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
        const line = lines[j];
        if (dateOrUpdate(line)) return line;
      }
    }
  }
  const inline = sectionText.match(/(?:(?:Version\s+)?[\d.]+\s+update\s*[-–—]\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?|\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s*[-–—]\s*\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})/i);
  return inline ? inline[0] : "";
}

function typeInfoFromHeading(value) {
  const key = value.toLowerCase().replace(/\s+/g, " ").trim();
  return TYPE_MAP[key] || null;
}

function parseAnniversary(article, versionDates) {
  const rawTitle = String(article.articleTitle || "").trim();
  const match = rawTitle.match(/^\[Anniversary (Resonator|Weapon) Convene[^\]]*\]/i);
  if (!match) return [];
  const kind = match[1].toLowerCase() === "resonator" ? "resonator" : "weapon";
  const titleEn = rawTitle.replace(/^\[|\]$/g, "").trim();
  const text = htmlToLines(article.articleContent || "").join("\n");
  const upFive = extractNames(text, 5);
  const upFour = extractNames(text, 4).filter((name) => !upFive.includes(name));
  const duration = parseDuration(extractDuration(text), versionDates, null);
  if (!upFive.length || !duration) return [];
  return [
    {
      titleEn,
      poolType: kind === "resonator" ? 14 : 15,
      kind,
      category: "provisional",
      upFive,
      upFour,
      start: duration.start,
      end: duration.end,
      articleId: article.articleId,
      articleTitle: article.articleTitle,
      sourceUrl: article.url || null,
    },
  ];
}

/** Parses an official article into raw banner records (English names, UTC+8 times). */
export function parseArticleBanners(article, versionDates) {
  const anniversary = parseAnniversary(article, versionDates);
  if (anniversary.length) return anniversary;
  const lines = htmlToLines(article.articleContent || "");
  if (!lines.length) return [];
  const headingPattern =
    /^\[([^\]]+)\]\s+(Featured Resonator|Featured Weapon|Collab Resonator|Collab Weapon|Reverb Resonator|Reverb Weapon)\s+Conven/i;
  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(headingPattern);
    if (match) headings.push({ index: i, title: match[1].trim(), typeText: match[2] });
  }
  // Single-banner articles sometimes carry the heading only in the article title.
  if (!headings.length) {
    const titleMatch = (article.articleTitle || "").match(headingPattern);
    if (titleMatch) {
      headings.push({ index: 0, title: titleMatch[1].trim(), typeText: titleMatch[2] });
    }
  }
  const fallbackDate = (() => {
    const d = article.startTime ? new Date(article.startTime.replace(" ", "T") + "+08:00") : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    d.setDate(d.getDate() + 1);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();

  const banners = [];
  for (let h = 0; h < headings.length; h++) {
    const heading = headings[h];
    const endIndex = h + 1 < headings.length ? headings[h + 1].index : lines.length;
    const sectionLines = lines.slice(heading.index, endIndex);
    const sectionText = sectionLines.join("\n");
    const tenured = typeInfoFromHeading(heading.typeText);
    if (!tenured) continue;
    const upFive = extractNames(sectionText, 5);
    const upFour = extractNames(sectionText, 4).filter((name) => !upFive.includes(name));
    const duration = parseDuration(extractDuration(sectionText), versionDates, fallbackDate);
    if (!upFive.length || !duration) continue;
    banners.push({
      titleEn: heading.title,
      poolType: tenured.poolType,
      kind: tenured.kind,
      category: tenured.category,
      upFive,
      upFour,
      start: duration.start,
      end: duration.end,
      articleId: article.articleId,
      articleTitle: article.articleTitle,
      sourceUrl: article.url || null,
    });
  }
  return banners;
}

export function buildVersionDates(menu) {
  const map = new Map();
  const sorted = [...menu].sort((a, b) =>
    String(a.startTime || "").localeCompare(String(b.startTime || "")),
  );
  for (const article of sorted) {
    const title = article.articleTitle || "";
    let version = null;
    let match = title.match(/Patch Notes for Version\s+([0-9.]+)/i);
    if (match) version = match[1];
    if (!version) {
      match = title.match(/Version\s+([0-9.]+)\s+Update Maintenance Notice/i);
      if (match) version = match[1];
    }
    if (!version) continue;
    const date = String(article.startTime || "").slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) map.set(version, date);
  }
  return map;
}
