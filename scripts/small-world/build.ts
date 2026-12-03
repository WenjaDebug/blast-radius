// "Small world, 2026", step 2: the rows from fetch.ts in one Relate store,
// and the numbers of docs/small-world.md, each from a Cypher query on it.
//   npx tsx scripts/small-world/build.ts <rows.jsonl> <high-impact names file> [store.rl]
// Package nodes are names (the latest release of each), as in package-level
// studies of npm: (:Package)-[:DEPENDS_ON]->(:Package) from `dependencies`,
// (:Person)-[:MAINTAINS]->(:Package) from the latest release's maintainers.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { openNativeStore } from "../../src/cli/relate-node";
import type { Row } from "./fetch";

const [rowsFile, listFile, storeFile = "stores/small-world-2026.rl"] = process.argv.slice(2);
const rows = new Map<string, Row>();
for (const l of readFileSync(rowsFile, "utf8").split("\n")) if (l) { const r = JSON.parse(l) as Row; rows.set(r.name, r); }
const top = new Set(readFileSync(listFile, "utf8").split("\n").map((s) => s.trim()).filter(Boolean));

for (const f of [storeFile, `${storeFile}.wal`]) if (existsSync(f)) rmSync(f);
const db = openNativeStore(storeFile);
const run = <T>(q: string, params: Record<string, unknown> = {}): T[] => {
  const res = JSON.parse(db.execute(q, JSON.stringify(params)));
  if (res.error) throw new Error(`${res.error}\n${q}`);
  return res.rows.map((r: unknown[]) => Object.fromEntries(res.columns.map((c: string, i: number) => [c, r[i]]))) as T[];
};
const batch = <T>(items: T[], q: string, size = 2000) => { for (let i = 0; i < items.length; i += size) run(q, { rows: items.slice(i, i + size) }); };

const present = [...rows.values()].filter((r) => !r.missing);
run("CREATE INDEX package_name IF NOT EXISTS FOR (p:Package) ON (p.name)");
run("CREATE INDEX person_name IF NOT EXISTS FOR (p:Person) ON (p.name)");
batch(present.map((r) => ({ name: r.name, version: r.version, highImpact: top.has(r.name), trusted: !!r.trusted, provenance: !!r.provenance, installScript: !!r.installScript, publishedBy: r.publishedBy ?? null })),
  "UNWIND $rows AS r CREATE (:Package {name: r.name, version: r.version, highImpact: r.highImpact, trusted: r.trusted, provenance: r.provenance, installScript: r.installScript, publishedBy: r.publishedBy})");
const people = [...new Set(present.flatMap((r) => r.maintainers ?? []))];
batch(people.map((name) => ({ name })), "UNWIND $rows AS r CREATE (:Person {name: r.name})");
batch(present.flatMap((r) => (r.maintainers ?? []).map((m) => ({ a: m, b: r.name }))),
  "UNWIND $rows AS r MATCH (a:Person {name: r.a}), (b:Package {name: r.b}) CREATE (a)-[:MAINTAINS]->(b)");
batch(present.flatMap((r) => (r.deps ?? []).filter((d) => rows.get(d) && !rows.get(d)!.missing).map((d) => ({ a: r.name, b: d }))),
  "UNWIND $rows AS r MATCH (a:Package {name: r.a}), (b:Package {name: r.b}) CREATE (a)-[:DEPENDS_ON]->(b)");
db.checkpoint();

const stats = run<{ packages: number; people: number; deps: number; maint: number }>(
  "MATCH (p:Package) WITH count(p) AS packages MATCH (q:Person) WITH packages, count(q) AS people MATCH ()-[d:DEPENDS_ON]->() WITH packages, people, count(d) AS deps MATCH ()-[m:MAINTAINS]->() RETURN packages, people, deps, count(m) AS maint")[0];
console.log(stats);

// Per high-impact package: what installing it brings (its closure, itself
// excluded) and every account that can publish it or anything in it.
const t = Date.now();
const per = run<{ name: string; packages: number; accounts: string[] }>(`
  MATCH (h:Package {highImpact: true})
  CALL (h) {
    MATCH (h)-[:DEPENDS_ON]->*(k:Package)
    OPTIONAL MATCH (p:Person)-[:MAINTAINS]->(k)
    RETURN count(DISTINCT k) - 1 AS packages, collect(DISTINCT p.name) AS accounts
  }
  RETURN h.name AS name, packages, accounts`);
console.log(`closures in ${Date.now() - t} ms`);
writeFileSync(`${storeFile}.closures.json`, JSON.stringify(per));
