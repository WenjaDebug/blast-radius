// Adapts the native Node.js client (@relate/relate) to the same `execute`
// interface the WebAssembly build has, so src/core/graphdb.ts runs unchanged
// against a file-backed store.
import { createRequire } from "node:module";
import type { RelateLike } from "../src/core/graphdb";

const require = createRequire(import.meta.url);

export function openNativeStore(uri: string): RelateLike & { checkpoint(): void } {
  const { Database } = require("@relate/relate");
  const db = Database.open(uri);
  const conn = db.connect();
  return {
    execute(query: string, paramsJson?: string | null): string {
      try {
        const res = conn.query(query, paramsJson ? JSON.parse(paramsJson) : {});
        return JSON.stringify({ columns: res.columns, rows: res.rows, error: null });
      } catch (e) {
        return JSON.stringify({ columns: [], rows: [], error: (e as Error).message });
      }
    },
    checkpoint: () => db.checkpoint(),
  };
}
