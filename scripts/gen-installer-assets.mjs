// Generates self-drawn NSIS installer artwork (no official game assets).
// Usage: node scripts/gen-installer-assets.mjs [--preview]
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const outDir = path.resolve("src-tauri/installer");
fs.mkdirSync(outDir, { recursive: true });
const previewDir = process.argv.includes("--preview") ? path.resolve(".tmp-installer") : null;
if (previewDir) fs.mkdirSync(previewDir, { recursive: true });

const FONT = "'Microsoft YaHei UI','Microsoft YaHei','Noto Sans SC',sans-serif";

// Same BrandMark geometry as src/components/Shell.tsx and scripts/gen-icons.mjs.
function brandMark(x, y, scale) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">
    <rect x="1" y="1" width="34" height="34" rx="10" fill="#333333" />
    <path d="M18 7.5l2.8 7.1L28 18l-7.2 3.4L18 28.5l-2.8-7.1L8 18l7.2-3.4z" fill="#ffffff" />
    <circle cx="26.2" cy="10.2" r="1.9" fill="#00d2d6" />
  </g>`;
}

const sidebarSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#f8f7f5" />
      <stop offset="1" stop-color="#efeeea" />
    </linearGradient>
    <radialGradient id="glow" cx="0.2" cy="0.08" r="0.75">
      <stop offset="0" stop-color="#00d2d6" stop-opacity="0.11" />
      <stop offset="1" stop-color="#00d2d6" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="warm" cx="0.85" cy="0.95" r="0.6">
      <stop offset="0" stop-color="#b79a63" stop-opacity="0.14" />
      <stop offset="1" stop-color="#b79a63" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="164" height="314" fill="url(#bg)" />
  <rect width="164" height="314" fill="url(#glow)" />
  <rect width="164" height="314" fill="url(#warm)" />
  <rect x="163" y="0" width="1" height="314" fill="#e2e0dc" />
  <g opacity="0.55" transform="translate(55 188) scale(2.3)">
    <path d="M18 0l2.8 15.2L36 18l-15.2 2.8L18 36l-2.8-15.2L0 18l15.2-2.8z" fill="#e5e3de" />
  </g>
  ${brandMark(55, 34, 1.5)}
  <rect x="62" y="107" width="24" height="2.5" rx="1.25" fill="#00d2d6" />
  <rect x="90" y="107" width="12" height="2.5" rx="1.25" fill="#b79a63" />
</svg>`;

const headerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="57" viewBox="0 0 150 57">
  <rect width="150" height="57" fill="#ffffff" />
  ${brandMark(102, 11, 0.98)}
</svg>`;

function bmpFromRgb(rgb, width, height) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelSize = rowSize * height;
  const out = Buffer.alloc(54 + pixelSize);
  out.write("BM", 0, "ascii");
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22); // positive height = bottom-up
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(0, 30);
  out.writeUInt32LE(pixelSize, 34);
  out.writeInt32LE(3780, 38);
  out.writeInt32LE(3780, 42);
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    const dstRow = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const src = (srcY * width + x) * 3;
      const dst = dstRow + x * 3;
      out[dst] = rgb[src + 2];
      out[dst + 1] = rgb[src + 1];
      out[dst + 2] = rgb[src];
    }
  }
  return out;
}

// MUI scales the sidebar/header bitmaps to the control size in device pixels.
// Render at 3x so 125%-200% Windows DPI scaling stays sharp instead of showing
// jagged GDI upscaling.
const SCALE = 3;

async function writeAsset(name, svg, width, height) {
  const pixelWidth = width * SCALE;
  const pixelHeight = height * SCALE;
  const image = sharp(Buffer.from(svg), { density: 72 * SCALE })
    .resize(pixelWidth, pixelHeight)
    .flatten({ background: "#ffffff" })
    .removeAlpha();
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  if (info.width !== pixelWidth || info.height !== pixelHeight || info.channels !== 3) {
    throw new Error(`unexpected raster for ${name}: ${info.width}x${info.height} x${info.channels}`);
  }
  fs.writeFileSync(path.join(outDir, name), bmpFromRgb(data, pixelWidth, pixelHeight));
  if (previewDir) {
    fs.writeFileSync(path.join(previewDir, name.replace(/\.bmp$/, ".png")), await image.png().toBuffer());
  }
  console.log(`wrote ${path.join(outDir, name)} (${pixelWidth}x${pixelHeight}, 24-bit BMP, ${SCALE}x)`);
}

await writeAsset("sidebar.bmp", sidebarSvg, 164, 314);
await writeAsset("header.bmp", headerSvg, 150, 57);
