// "Small world, 2026", step 2: the rows from fetch.ts in one Relate store,
// and the numbers of docs/small-world.md, each from a Cypher query on it.
//   npx tsx scripts/small-world/build.ts            (the committed data, about a minute)
//   npx tsx scripts/small-world/build.ts <rows.jsonl> <names file> [store.rl]
// Package nodes are names (the latest release of each), as in package-level
// studies of npm: (:Package)-[:DEPENDS_ON]->(:Package) from `dependencies`,
// (:Person)-[:MAINTAINS]->(:Package) from the latest release's maintainers.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { openNativeStore } from "../../src/cli/relate-node";
import type { Row } from "./fetch";

const [rowsFile = "data/small-world/rows.jsonl.gz", listFile = "data/small-world/high-impact.txt.gz", storeFile = "small-world-2026.rl"] = process.argv.slice(2);
const text = (f: string) => (f.endsWith(".gz") ? gunzipSync(readFileSync(f)).toString("utf8") : readFileSync(f, "utf8"));
const rows = new Map<string, Row>();
for (const l of text(rowsFile).split("\n")) if (l) { const r = JSON.parse(l) as Row; rows.set(r.name, r); }
const top = new Set(text(listFile).split("\n").map((s) => s.trim()).filter(Boolean));

for (const f of [storeFile, `${storeFile}.wal`]) if (existsSync(f)) rmSync(f);
const db = openNativeStore(storeFile);
console.log(`Building ${storeFile}…`);
const run = <T>(q: string, params: Record<string, unknown> = {}): T[] => {
  const res = JSON.parse(db.execute(q, JSON.stringify(params)));
  if (res.error) throw new Error(`${res.error}\n${q}`);
  return res.rows.map((r: unknown) => (Array.isArray(r) ? Object.fromEntries(res.columns.map((c: string, i: number) => [c, r[i]])) : r)) as T[];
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
const topNames = run<{ name: string }>("MATCH (h:Package {highImpact: true}) RETURN h.name AS name").map((r) => r.name);
const per: Array<{ name: string; packages: number; accounts: string[] }> = [];
for (let i = 0; i < topNames.length; i += 250) {
  per.push(...run<{ name: string; packages: number; accounts: string[] }>(`
    UNWIND $names AS n
    MATCH (h:Package {name: n})
    CALL (h) {
      MATCH ANY SHORTEST (h)-[:DEPENDS_ON]->*(k:Package)
      OPTIONAL MATCH (p:Person)-[:MAINTAINS]->(k)
      RETURN count(DISTINCT k) - 1 AS packages, collect(DISTINCT p.name) AS accounts
    }
    RETURN h.name AS name, packages, accounts`, { names: topNames.slice(i, i + 250) }));
  if (i % 2500 === 0) console.log(`  ${i} of ${topNames.length}, ${Date.now() - t} ms`);
}
console.log(`closures in ${Date.now() - t} ms`);
writeFileSync(`${storeFile}.closures.json`, JSON.stringify(per));

// The numbers. Reach of an account: the high-impact packages that install
// something it can publish (the package itself or anything below it).
const N = per.length;
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const median = (xs: number[]) => sorted(xs)[Math.floor(xs.length / 2)];
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const reach = new Map<string, Set<number>>();
per.forEach((r, i) => { for (const a of r.accounts) { if (!reach.has(a)) reach.set(a, new Set()); reach.get(a)!.add(i); } });

// Greedy maximum coverage, as in Zimmermann et al. (their Def. 3.8): add the
// account that reaches the most packages not yet reached, until half are.
const chosen: string[] = [];
const covered = new Set<number>();
const steps: Array<{ account: string; covered: number }> = [];
while (covered.size < N / 2 && chosen.length < 500) {
  let best = "", gain = -1;
  for (const [a, s] of reach) {
    if (chosen.includes(a)) continue;
    let g = 0; for (const i of s) if (!covered.has(i)) g++;
    if (g > gain || (g === gain && a < best)) { best = a; gain = g; }
  }
  chosen.push(best);
  for (const i of reach.get(best)!) covered.add(i);
  steps.push({ account: best, covered: covered.size });
}
// The recount, in Cypher: how many high-impact packages those accounts reach.
const recount = run<{ reached: number }>(`
  MATCH (p:Person)-[:MAINTAINS]->(k:Package) WHERE p.name IN $chosen
  WITH DISTINCT k
  MATCH ANY SHORTEST (h:Package)-[:DEPENDS_ON]->*(k) WHERE h.highImpact
  RETURN count(DISTINCT h) AS reached`, { chosen })[0].reached;

const publishing = run<{ total: number; trusted: number; provenance: number; scripts: number }>(`
  MATCH (h:Package {highImpact: true})
  RETURN count(h) AS total, sum(CASE WHEN h.trusted THEN 1 ELSE 0 END) AS trusted,
         sum(CASE WHEN h.provenance THEN 1 ELSE 0 END) AS provenance, sum(CASE WHEN h.installScript THEN 1 ELSE 0 END) AS scripts`)[0];
// Of what the chosen accounts can publish: how much was last released through trusted publishing.
const theirs = run<{ total: number; trusted: number; provenance: number }>(`
  MATCH (p:Person)-[:MAINTAINS]->(k:Package) WHERE p.name IN $chosen
  WITH DISTINCT k
  RETURN count(k) AS total, sum(CASE WHEN k.trusted THEN 1 ELSE 0 END) AS trusted, sum(CASE WHEN k.provenance THEN 1 ELSE 0 END) AS provenance`, { chosen })[0];

// Bus factor 1: high-impact packages one account alone can publish, and how
// many of them were last released straight from that account.
const single = run<{ packages: number; bare: number; accounts: number }>(`
  MATCH (h:Package {highImpact: true})<-[:MAINTAINS]-(p:Person)
  WITH h, collect(p.name) AS owners WHERE size(owners) = 1
  RETURN count(h) AS packages, sum(CASE WHEN h.trusted THEN 0 ELSE 1 END) AS bare, count(DISTINCT owners[0]) AS accounts`)[0];

const ranked = [...reach].map(([a, s]) => ({ account: a, reach: s.size })).sort((x, y) => y.reach - x.reach || x.account.localeCompare(y.account));
const summary = {
  store: stats,
  highImpact: { listed: top.size, present: N },
  perPackage: {
    packagesMean: mean(per.map((r) => r.packages)), packagesMedian: median(per.map((r) => r.packages)),
    accountsMean: mean(per.map((r) => r.accounts.length)), accountsMedian: median(per.map((r) => r.accounts.length)),
    noDependencies: per.filter((r) => r.packages === 0).length,
  },
  half: { accounts: chosen.length, covered: covered.size, recount, steps: steps.slice(0, 25) },
  over1000: ranked.filter((r) => r.reach > 1000).length,
  over10pct: ranked.filter((r) => r.reach > N / 10).length,
  top: ranked.slice(0, 25),
  publishing, theirs, single,
};
writeFileSync(`${storeFile}.summary.json`, JSON.stringify(summary, null, 2));
// For the page: every account that reaches 50 or more high-impact packages, by rank.
const reachFile = process.env.REACH_OUT ?? "public/small-world-reach.json";
writeFileSync(reachFile, JSON.stringify({ takenAt: "2026-12-03", highImpact: N, half: chosen, accounts: Object.fromEntries(ranked.filter((r) => r.reach >= 50).map((r, i) => [r.account, [r.reach, i + 1]])) }));
console.log(JSON.stringify({ ...summary, top: summary.top.slice(0, 10), half: { ...summary.half, steps: summary.half.steps.map((s) => `${s.account}:${s.covered}`).join(" ") } }, null, 1));
