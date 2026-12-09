// The committed single-file store must answer the same questions as the
// in-browser WebAssembly build.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { GraphDb, type RelateLike } from "../src/core/graphdb";
import { forPlatform, parseLockfile } from "../src/core/lockfile";
import { newRelate } from "./relate";

const require = createRequire(import.meta.url);

function readOnlyStore(path: string): RelateLike {
  const { Database } = require("@relate/relate");
  const conn = Database.open(path, { readOnly: true }).connect();
  return {
    execute(q: string, p?: string | null) {
      try {
        const r = conn.query(q, p ? JSON.parse(p) : {});
        return JSON.stringify({ rows: r.rows, error: null });
      } catch (e) {
        return JSON.stringify({ rows: [], error: (e as Error).message });
      }
    },
  };
}

describe.each(["acme-webshop", "node-red"])("stores/%s.rl", (name) => {
  it("matches the WebAssembly build on the same example", () => {
    const store = new GraphDb(readOnlyStore(new URL(`../stores/${name}.rl`, import.meta.url).pathname));
    const dir = new URL(`../public/examples/${name}/`, import.meta.url);
    const wasm = new GraphDb(newRelate());
    wasm.load(
      forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8"))),
      JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8")),
    );
    wasm.addReleases(JSON.parse(readFileSync(new URL("releases.json", dir), "utf8")));
    expect(store.stats()).toEqual(wasm.stats());
    expect(store.publishing()).toEqual(wasm.publishing());
    expect(store.rankUploaders(5)).toEqual(wasm.rankUploaders(5));
    expect(store.rankPackages(5)).toEqual(wasm.rankPackages(5));
    expect(store.rankPeople(5)).toEqual(wasm.rankPeople(5));
  });
});
