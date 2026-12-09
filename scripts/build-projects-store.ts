// One Relate store for several real projects: stores/projects.rl.
// Packages are shared nodes (one per name@version, the same code wherever it
// is installed), accounts are shared Person nodes, and every DEPENDS_ON edge
// lists the projects whose lockfile has it, so a path can be kept inside one
// project: -[e:DEPENDS_ON WHERE p.name IN e.projects]->+
// (:Project)-[:RUNS]->(:Package) links each project to every package it runs
// (in its lockfile, and not only as a bundled copy), so "which accounts reach
// all five" is a relationship query.
// Production packages for Linux x64, from lockfiles at pinned commits, with
// npm's write-access lists as of the build. A package that ships inside
// another package's tarball in a project lists that project in `bundledIn`
// (with a BUNDLES edge from the bundler): there, a new release of it changes
// nothing until the bundler publishes again, so queries leave it out as a way in.
//   npx tsx scripts/build-projects-store.ts
import { existsSync, rmSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly, ROOT_KEY } from "../src/core/lockfile";
import { fetchMaintainers, type Publishers } from "../src/core/npmMeta";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { PROJECTS as REAL } from "../src/data/projects";

const PROJECTS = REAL.filter((p) => p.store).map((p) => ({ name: p.id, repo: p.repo, sha: p.sha }));

const packages = new Map<string, { key: string; name: string; version: string; license: string; projects: string[]; bundledIn: string[] }>();
const bundles = new Map<string, { a: string; b: string; projects: string[] }>();
const edges = new Map<string, { a: string; b: string; kind: string; projects: string[] }>();
const direct: Array<{ project: string; key: string; kind: string; range: string }> = [];
const known = new Map<string, Publishers>();
const owners = new Map<string, string[]>(); // package key -> accounts

for (const p of PROJECTS) {
  const res = await fetch(`https://raw.githubusercontent.com/${p.repo}/${p.sha}/package-lock.json`);
  if (!res.ok) throw new Error(`${p.repo}: ${res.status}`);
  const graph = productionOnly(forPlatform(parseLockfile(await res.text()), DEFAULT_PLATFORM));
  const inProject = new Set<string>();
  for (const k of graph.packages) {
    if (k.key === ROOT_KEY || k.workspace) continue;
    const row = packages.get(k.key) ?? { key: k.key, name: k.name, version: k.version, license: k.license, projects: [], bundledIn: [] };
    row.projects.push(p.name);
    if (k.bundled) {
      row.bundledIn.push(p.name);
      const b = bundles.get(`${k.bundledBy}\n${k.key}`) ?? { a: k.bundledBy!, b: k.key, projects: [] };
      b.projects.push(p.name);
      bundles.set(`${k.bundledBy}\n${k.key}`, b);
    }
    packages.set(k.key, row);
    inProject.add(k.key);
  }
  for (const [a, b, range, kind] of graph.edges) {
    if (!inProject.has(b)) continue;
    if (a === ROOT_KEY) { direct.push({ project: p.name, key: b, kind: kind ?? "prod", range: range ?? "" }); continue; }
    if (!inProject.has(a)) continue;
    const id = `${a}\n${b}`;
    const row = edges.get(id) ?? { a, b, kind: kind ?? "prod", projects: [] };
    if (!row.projects.includes(p.name)) row.projects.push(p.name);
    edges.set(id, row);
  }
  const m = await fetchMaintainers(graph.packages, {
    source: "collaborators",
    cache: { get: (k) => known.get(k), set: (k, v) => void known.set(k, v) },
  });
  for (const [key, info] of Object.entries(m)) owners.set(key, info.maintainers);
  console.log(p.name, inProject.size, "packages");
}

const file = new URL("../stores/projects.rl", import.meta.url).pathname;
for (const f of [file, file + "-wal", file + ".lock"]) if (existsSync(f)) rmSync(f);
const store = openNativeStore(file);
const g = new GraphDb(store);
g.run("CREATE INDEX package_key IF NOT EXISTS FOR (p:Package) ON (p.key)");
g.run("CREATE INDEX person_name IF NOT EXISTS FOR (m:Person) ON (m.name)");
g.run("CREATE INDEX project_name IF NOT EXISTS FOR (p:Project) ON (p.name)");
g.run("UNWIND $rows AS r CREATE (:Project {name: r.name, repo: r.repo, commit: r.sha})", { rows: PROJECTS });
g.run("UNWIND $rows AS r CREATE (:Package {key: r.key, name: r.name, version: r.version, license: r.license, projects: r.projects, bundledIn: r.bundledIn})", { rows: [...packages.values()] });
g.run(
  "UNWIND $rows AS r MATCH (a:Package {key: r.a}), (b:Package {key: r.b}) CREATE (a)-[:BUNDLES {projects: r.projects}]->(b)",
  { rows: [...bundles.values()] },
);
g.run(
  "UNWIND $rows AS r MATCH (a:Package {key: r.a}), (b:Package {key: r.b}) CREATE (a)-[:DEPENDS_ON {kind: r.kind, projects: r.projects}]->(b)",
  { rows: [...edges.values()] },
);
g.run(
  "UNWIND $rows AS r MATCH (p:Project {name: r.project}), (b:Package {key: r.key}) CREATE (p)-[:DEPENDS_ON {kind: r.kind, range: r.range, projects: [r.project]}]->(b)",
  { rows: direct },
);
g.run(
  "UNWIND $rows AS r MATCH (k:Package {key: r[1]}) MERGE (m:Person {name: r[0]}) CREATE (m)-[:MAINTAINS]->(k)",
  // No MAINTAINS edge where the package is bundled in every project that has it.
  { rows: [...owners].filter(([key]) => { const r = packages.get(key); return r && r.bundledIn.length < r.projects.length; }).flatMap(([key, people]) => people.map((person) => [person, key])) },
);
// What each project runs, as relationships: the package is in its lockfile and not only as a bundled copy.
g.run("MATCH (p:Project), (k:Package) WHERE p.name IN k.projects AND NOT p.name IN k.bundledIn CREATE (p)-[:RUNS]->(k)");
store.checkpoint();
console.log("bundled package versions:", [...packages.values()].filter((r) => r.bundledIn.length).length);
console.log("accounts that can publish code running in all five:", g.run(`
  MATCH (p:Project) WITH collect(p) AS projects
  MATCH (m:Person) WHERE all(p IN projects WHERE EXISTS { (p)-[:RUNS]->(:Package)<-[:MAINTAINS]-(m) })
  RETURN count(m) AS n`)[0]);
console.log(g.run("MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n"));
