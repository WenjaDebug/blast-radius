import react from "@vitejs/plugin-react";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vite";

// The page shows download progress for the Relate engine. Pages serves it
// gzipped, so the response has no usable length; the real size comes from here.
const req = createRequire(import.meta.url);
const wasmBytes = statSync(req.resolve("@relate/relate-wasm/relate_bg.wasm")).size;
const wasmPath = req.resolve("@relate/relate-wasm/relate_bg.wasm");
const relateVersion: string = JSON.parse(readFileSync(join(dirname(wasmPath), "package.json"), "utf8")).version;

// GitHub Pages serves the app from /<repo>/, so assets use relative paths.
export default defineConfig({
  base: "./",
  define: { __RELATE_WASM_BYTES__: JSON.stringify(wasmBytes), __RELATE_VERSION__: JSON.stringify(relateVersion) },
  plugins: [react()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@relate/relate-wasm"] },
});
