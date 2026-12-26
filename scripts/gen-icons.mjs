// Generates self-drawn app icons (no official game assets). Usage: node scripts/gen-icons.mjs
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const outDir = path.resolve("src-tauri/icons");
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
}

function shade(nx, ny) {
  const r = Math.sqrt(nx * nx + ny * ny);
  // rounded-square mask
  const maskRadius = 0.22;
  const qx = Math.max(Math.abs(nx) - (1 - maskRadius), 0);
  const qy = Math.max(Math.abs(ny) - (1 - maskRadius), 0);
  const inCorner = Math.sqrt(qx * qx + qy * qy) <= maskRadius;
  if (r > 1 || !inCorner) return [0, 0, 0, 0];

  // deep graphite base with a soft teal halo
  let R = 11, G = 13, B = 16;
  const halo = Math.max(0, 1 - r / 0.95);
  R += Math.round(35 * halo * halo);
  G += Math.round(86 * halo * halo);
  B += Math.round(79 * halo * halo);
  // four-point star (self-drawn motif)
  const ax = Math.abs(nx), ay = Math.abs(ny);
  const star = Math.pow(ax, 0.62) + Math.pow(ay, 0.62);
  if (star < 0.52) {
    R = 121; G = 215; B = 200;
  } else if (star < 0.58) {
    R = 64; G = 116; B = 110;
  }
  // small warm gold dot at upper-right
  const dx = nx - 0.42, dy = ny + 0.42;
  if (dx * dx + dy * dy < 0.018) {
    R = 217; G = 181; B = 109;
  }
  return [R, G, B, 255];
}

// Supersample every frame so circle/star/dot edges are anti-aliased instead of
// relying on the Windows shell to scale a hard-edged 32px bitmap.
function raster(size) {
  const ss = size <= 48 ? 8 : size <= 128 ? 4 : 2;
  const cx = size / 2;
  const cy = size / 2;
  const samples = ss * ss;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let pr = 0, pg = 0, pb = 0, pa = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          const nx = (px - cx) / (size / 2);
          const ny = (py - cy) / (size / 2);
          const [r, g, b, a] = shade(nx, ny);
          pr += r * a;
          pg += g * a;
          pb += b * a;
          pa += a;
        }
      }
      const i = (y * size + x) * 4;
      const alpha = Math.round(pa / samples);
      if (alpha > 0) {
        rgba[i] = Math.round(pr / pa);
        rgba[i + 1] = Math.round(pg / pa);
        rgba[i + 2] = Math.round(pb / pa);
        rgba[i + 3] = alpha;
      }
    }
  }
  return rgba;
}

const cache = new Map();
function pixels(size) {
  if (!cache.has(size)) cache.set(size, raster(size));
  return cache.get(size);
}

function png(size) {
  const rgba = pixels(size);
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    rgba.copy(raw, row + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// 32-bit bottom-up DIB (XOR + AND mask) used by Windows shell for sizes below 256.
function dib(size) {
  const rgba = pixels(size);
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4, 20);
  header.writeInt32LE(0, 24);
  header.writeInt32LE(0, 28);
  header.writeUInt32LE(0, 32);
  header.writeUInt32LE(0, 36);

  const xor = Buffer.alloc(size * size * 4);
  const andRow = Math.ceil(size / 32) * 4;
  const and = Buffer.alloc(andRow * size);
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const src = (srcY * size + x) * 4;
      const dst = (y * size + x) * 4;
      xor[dst] = rgba[src + 2];
      xor[dst + 1] = rgba[src + 1];
      xor[dst + 2] = rgba[src];
      xor[dst + 3] = rgba[src + 3];
      if (rgba[src + 3] === 0) {
        and[y * andRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([header, xor, and]);
}

function ico(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const entries = [];
  let offset = 6 + 16 * count;
  for (const { size, data } of images) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e[2] = 0; e[3] = 0;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

const icoSizes = [16, 20, 24, 32, 40, 48, 60, 64, 72, 96, 128, 256];
const p32 = png(32);
const p128 = png(128);
const p256 = png(256);
fs.writeFileSync(path.join(outDir, "32x32.png"), p32);
fs.writeFileSync(path.join(outDir, "128x128.png"), p128);
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), p256);
fs.writeFileSync(path.join(outDir, "icon.png"), p256);
fs.writeFileSync(
  path.join(outDir, "icon.ico"),
  ico(icoSizes.map((size) => ({ size, data: size >= 256 ? png(size) : dib(size) }))),
);
console.log("icons written to", outDir, "ico sizes:", icoSizes.join(", "));
