import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Dev/preview-only route so the browser demo can show the same bundled art as the
// desktop app. Production Tauri builds serve these bytes from the Rust asset store.
function builtinAssetsPlugin() {
  const assetsRoot = fileURLToPath(new URL("./src-tauri/resources/builtin/assets", import.meta.url));
  const middleware = (req: { url?: string }, res: any, next: () => void) => {
    const raw = decodeURIComponent((req.url || "").split("?")[0]).replace(/^\/+/, "");
    const file = path.resolve(assetsRoot, raw);
    if (!file.startsWith(assetsRoot + path.sep)) return next();
    try {
      if (!fs.statSync(file).isFile()) return next();
    } catch {
      return next();
    }
    const ext = path.extname(file).toLowerCase();
    res.setHeader("Content-Type", ext === ".webp" ? "image/webp" : ext === ".json" ? "application/json" : "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    fs.createReadStream(file).pipe(res);
  };
  return {
    name: "wuwa-builtin-assets-demo",
    configureServer(server: any) {
      server.middlewares.use("/builtin-assets", middleware);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use("/builtin-assets", middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), builtinAssetsPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2021",
    sourcemap: false,
  },
  test: {
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
