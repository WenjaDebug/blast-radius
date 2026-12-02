// Shai-Hulud 2.0, step 3: the same data as a Relate store, stores/shai-hulud-2.rl,
// so the reach question is one Cypher query anyone can rerun.
//   (:Package {name, infectedAt, group, groupEntry})-[:DEPENDS_ON {kind}]->(:Package)
//   (:Person {name})-[:MAINTAINS]->(:Package)
// infectedAt: first malicious publish (victims only). group: victims linked by a
// shared account; groupEntry: the group's first infection.
//   npx tsx scripts/worm/build-store.ts <cache-dir>
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { GraphDb } from "../../src/core/graphdb";
import { openNativeStore } from "../../src/cli/relate-node";

const dir = process.argv[2];
const AFTER_THE_FACT = new Set(["npm-support"]);
const groups: Record<string, { group: string; entry: string; infectedAt: string }> = JSON.parse(readFileSync(join(dir, "groups.json"), "utf8"));
const recs = readdirSync(join(dir, "doc")).map((f) => JSON.parse(readFileSync(join(dir, "doc", f), "utf8"))).filter(Boolean);
const names = new Set(recs.map((r) => r.name));

const file = new URL("../../stores/shai-hulud-2.rl", import.meta.url).pathname;
for (const f of [file, file + "-wal", file + ".lock"]) if (existsSync(f)) rmSync(f);
const store = openNativeStore(file);
const g = new GraphDb(store);
g.run("CREATE INDEX package_name IF NOT EXISTS FOR (p:Package) ON (p.name)");
g.run("CREATE INDEX person_name IF NOT EXISTS FOR (m:Person) ON (m.name)");
g.run("UNWIND $rows AS r CREATE (:Package {name: r.name, infectedAt: r.infectedAt, group: r.group, groupEntry: r.entry})", {
  rows: recs.map((r) => ({ name: r.name, infectedAt: groups[r.name]?.infectedAt ?? null, group: groups[r.name]?.group ?? null, entry: groups[r.name]?.entry ?? null })),
});
// Edges only between packages the data set has a record for.
const edges = recs.flatMap((r) => [
  ...r.deps.map((d: string) => [r.name, d, "prod"]),
  ...r.optionalDeps.map((d: string) => [r.name, d, "optional"]),
  ...r.peerDeps.map((d: string) => [r.name, d, "peer"]),
  ...r.devDeps.map((d: string) => [r.name, d, "dev"]),
]).filter(([, d]) => names.has(d));
for (let i = 0; i < edges.length; i += 5000) {
  g.run("UNWIND $rows AS r MATCH (a:Package {name: r[0]}), (b:Package {name: r[1]}) CREATE (a)-[:DEPENDS_ON {kind: r[2]}]->(b)", { rows: edges.slice(i, i + 5000) });
}
// Who can publish what: the victims' accounts, from npm's records and search.
const owned: Record<string, string[]> = JSON.parse(readFileSync(join(dir, "owned.json"), "utf8"));
const maintains = new Set<string>();
for (const r of recs) if (groups[r.name]) for (const m of r.maintainers) if (!AFTER_THE_FACT.has(m)) maintains.add(`${m}\n${r.name}`);
for (const [m, ps] of Object.entries(owned)) if (!AFTER_THE_FACT.has(m)) for (const p of ps) if (names.has(p)) maintains.add(`${m}\n${p}`);
g.run("UNWIND $rows AS r MATCH (p:Package {name: r[1]}) MERGE (m:Person {name: r[0]}) CREATE (m)-[:MAINTAINS]->(p)", { rows: [...maintains].map((x) => x.split("\n")) });
store.checkpoint();
console.log(g.run("MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n"), "edges", edges.length, "maintains", maintains.size);
