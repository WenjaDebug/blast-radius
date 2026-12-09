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

describe("stores/projects.rl", () => {
  it("answers the README's 37 with relationships: accounts that can publish code all five projects run", () => {
    const store = readOnlyStore(new URL("../stores/projects.rl", import.meta.url).pathname);
    const res = JSON.parse(store.execute(`MATCH (p:Project) WITH collect(p) AS projects
      MATCH (m:Person) WHERE all(p IN projects WHERE EXISTS { (p)-[:RUNS]->(:Package)<-[:MAINTAINS]-(m) })
      RETURN count(m) AS n`));
    expect(res.error).toBeNull();
    expect(res.rows[0].n).toBe(37);
  });
});

describe("stores/node-red.rl", () => {
  it("answers the README's why-a-graph query: 87 accounts come in only through chains", () => {
    const store = readOnlyStore(new URL("../stores/node-red.rl", import.meta.url).pathname);
    const res = JSON.parse(store.execute(`MATCH (m:Person)-[:MAINTAINS]->(k:Package) WHERE NOT k.dev
      WITH DISTINCT m
      WHERE NOT EXISTS { MATCH (:Package {key: '<root>'})-[:DEPENDS_ON]->(d:Package)<-[:MAINTAINS]-(m) WHERE NOT d.dev }
      RETURN count(m) AS n`));
    expect(res.error).toBeNull();
    expect(res.rows[0].n).toBe(87);
  });
});
