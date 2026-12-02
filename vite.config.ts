import react from "@vitejs/plugin-react";
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig } from "vite";

// The page shows download progress for the Relate engine. Pages serves it
// gzipped, so the response has no usable length; the real size comes from here.
const wasmBytes = statSync(createRequire(import.meta.url).resolve("@relate/relate-wasm/relate_bg.wasm")).size;

// GitHub Pages serves the app from /<repo>/, so assets use relative paths.
export default defineConfig({
  base: "./",
  define: { __RELATE_WASM_BYTES__: JSON.stringify(wasmBytes) },
  plugins: [react()],
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@relate/relate-wasm"] },
});
