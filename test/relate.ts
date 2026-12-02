// Loads Relate's WebAssembly build synchronously for Node tests.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { initSync, RelateDb } from "@relate/relate-wasm";

const require = createRequire(import.meta.url);
let ready = false;
export function newRelate(): RelateDb {
  if (!ready) {
    const wasmPath = require.resolve("@relate/relate-wasm/relate_bg.wasm");
    initSync({ module: readFileSync(wasmPath) });
    ready = true;
  }
  return new RelateDb();
}
