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

function png(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const i = row + 1 + x * 4;
      const nx = (x + 0.5 - cx) / (size / 2);
      const ny = (y + 0.5 - cy) / (size / 2);
      const r = Math.sqrt(nx * nx + ny * ny);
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
      // rounded-square mask
      const maskRadius = 0.22;
      const qx = Math.max(Math.abs(nx) - (1 - maskRadius), 0);
      const qy = Math.max(Math.abs(ny) - (1 - maskRadius), 0);
      const inCorner = Math.sqrt(qx * qx + qy * qy) <= maskRadius;
      const alpha = r <= 1 && inCorner ? 255 : 0;
      raw[i] = R; raw[i + 1] = G; raw[i + 2] = B; raw[i + 3] = alpha;
    }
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

const p32 = png(32);
const p128 = png(128);
const p256 = png(256);
fs.writeFileSync(path.join(outDir, "32x32.png"), p32);
fs.writeFileSync(path.join(outDir, "128x128.png"), p128);
fs.writeFileSync(path.join(outDir, "128x128@2x.png"), p256);
fs.writeFileSync(path.join(outDir, "icon.png"), p256);
fs.writeFileSync(path.join(outDir, "icon.ico"), ico([{ size: 32, data: p32 }, { size: 256, data: p256 }]));
console.log("icons written to", outDir);
