import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CACHE_DIR = path.resolve(".cache/data");

function cachePath(key) {
  const hash = crypto.createHash("sha256").update(key).digest("hex").slice(0, 24);
  return path.join(CACHE_DIR, hash);
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchBuffer(url, options = {}) {
  const { cache = true, cacheKey = url, timeoutMs = 45000, retries = 3, headers = {} } = options;
  const file = cachePath(cacheKey);
  if (cache) {
    try {
      return await fs.readFile(file);
    } catch {
      // miss
    }
  }
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "*/*",
          ...headers,
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (cache) {
        await fs.mkdir(CACHE_DIR, { recursive: true });
        await fs.writeFile(file, buffer);
      }
      return buffer;
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(500 * (attempt + 1));
    }
  }
  throw lastError;
}

export async function fetchText(url, options = {}) {
  return (await fetchBuffer(url, options)).toString("utf8");
}

export async function fetchJson(url, options = {}) {
  const text = await fetchText(url, options);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON from ${url}: ${error.message}`);
  }
}

export async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

export async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2) + "\n");
}

export async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
