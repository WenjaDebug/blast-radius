// Set B: truth and prompts for the multi-hop questions, and a store holding
// all three projects for the cross-project ones. Run after eval/build.ts
// (it reuses the lockfiles in eval/out/ and the snapshots in eval/data/).
//   npx tsx eval/build-b.ts
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly, ROOT_KEY } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { context, preamble, type Context, type Repo, type Truth } from "./questions";
import { CROSS_B, QUESTIONS_B } from "./questions-b";

const here = (p: string) => new URL(p, import.meta.url).pathname;
const repos: Repo[] = JSON.parse(readFileSync(here("repos.json"), "utf8"));

const truth: Record<string, Record<string, Truth>> = {};
const ctxs: Record<string, Context> = {};
for (const r of repos) {
  const full = forPlatform(parseLockfile(readFileSync(here(`out/${r.id}/package-lock.json`), "utf8")), DEFAULT_PLATFORM);
  const byName: Record<string, string[]> = JSON.parse(readFileSync(here(`data/${r.id}.maintainers.json`), "utf8")).maintainers;
  const ctx = context(full, byName);
  ctxs[r.id] = ctx;
  truth[r.id] = {};
  for (const q of QUESTIONS_B) {
    const t = q.truth(ctx);
    truth[r.id][q.id] = t;
    for (const setup of ["graph", "baseline"] as const) {
      writeFileSync(here(`prompts/${r.id}-${q.id}-${setup}.txt`), `${preamble(r, setup)}\n\nQuestion: ${q.ask(t.params)}\n\n${q.format}\n`);
    }
  }
  console.log(r.id, Object.fromEntries(Object.entries(truth[r.id]).map(([k, v]) => [k, v.params])));
}

// One store with the three projects: shared Package and Person nodes, and
// DEPENDS_ON edges that list the projects whose lockfile has them.
const file = here("out/all.rl");
for (const f of [file, file + "-wal", file + ".lock"]) if (existsSync(f)) rmSync(f);
const store = openNativeStore(file);
const g = new GraphDb(store);
const packages = new Map<string, { key: string; name: string; version: string; projects: string[] }>();
const edges = new Map<string, { a: string; b: string; projects: string[] }>();
const direct: Array<{ project: string; key: string }> = [];
const owners = new Map<string, string[]>();
for (const r of repos) {
  const { graph, maintainers } = ctxs[r.id];
  for (const p of graph.packages) {
    if (p.key === ROOT_KEY) continue;
    const row = packages.get(p.key) ?? { key: p.key, name: p.name, version: p.version, projects: [] };
    row.projects.push(r.id);
    packages.set(p.key, row);
    if (maintainers[p.name]) owners.set(p.key, maintainers[p.name]);
  }
  for (const [a, b] of graph.edges) {
    if (a === ROOT_KEY) { direct.push({ project: r.id, key: b }); continue; }
    const row = edges.get(`${a}\n${b}`) ?? { a, b, projects: [] };
    if (!row.projects.includes(r.id)) row.projects.push(r.id);
    edges.set(`${a}\n${b}`, row);
  }
}
g.run("CREATE INDEX package_key IF NOT EXISTS FOR (p:Package) ON (p.key)");
g.run("CREATE INDEX person_name IF NOT EXISTS FOR (m:Person) ON (m.name)");
g.run("UNWIND $rows AS r CREATE (:Project {name: r.id, repo: r.repo, commit: r.sha})", { rows: repos });
g.run("UNWIND $rows AS r CREATE (:Package {key: r.key, name: r.name, version: r.version, projects: r.projects})", { rows: [...packages.values()] });
g.run("UNWIND $rows AS r MATCH (a:Package {key: r.a}), (b:Package {key: r.b}) CREATE (a)-[:DEPENDS_ON {projects: r.projects}]->(b)", { rows: [...edges.values()] });
g.run("UNWIND $rows AS r MATCH (p:Project {name: r.project}), (b:Package {key: r.key}) CREATE (p)-[:DEPENDS_ON {projects: [r.project]}]->(b)", { rows: direct });
g.run("UNWIND $rows AS r MATCH (k:Package {key: r[1]}) MERGE (m:Person {name: r[0]}) CREATE (m)-[:MAINTAINS]->(k)", {
  rows: [...owners].flatMap(([key, people]) => people.map((person) => [person, key])),
});
store.checkpoint();

truth.all = {};
const crossPreamble = (setup: "graph" | "baseline") => [
  "Projects: three npm projects, by project id:",
  ...repos.map((r) => `- ${r.id}: ${r.repo} at commit ${r.sha.slice(0, 12)}`),
  "",
  "Definitions for this question:",
  '- Production packages: the packages in a project\'s package-lock.json that npm marks neither "dev": true nor "devOptional": true, for Linux x64 with glibc (leave out optional packages whose os, cpu or libc exclude that platform), not counting the project itself. Count packages by name.',
  "- An npm account can publish a package if it is listed in the maintainers of the package's latest release (registry.npmjs.org/<name>/latest).",
  "- Dependency chains run through production packages only.",
  "",
  setup === "graph"
    ? "Data: a graph database of the three projects' production packages and npm's maintainer lists, through the tools get_schema and read_cypher (read-only Cypher). Each project is a (:Project {name}) node with DEPENDS_ON edges to its direct dependencies; packages are shared between projects, and every DEPENDS_ON edge has a `projects` list naming the projects whose lockfile has it, so a chain belongs to project p only if every edge on it lists p. Use only these tools."
    : "Data: one folder per project id in the current folder, each with package.json and package-lock.json, and the npm registry through the npm CLI or https://registry.npmjs.org with curl.",
].join("\n");
for (const q of CROSS_B) {
  const t = q.truth(ctxs);
  truth.all[q.id] = t;
  for (const setup of ["graph", "baseline"] as const) writeFileSync(here(`prompts/all-${q.id}-${setup}.txt`), `${crossPreamble(setup)}\n\nQuestion: ${q.ask(t.params)}\n\n${q.format}\n`);
}
writeFileSync(here("truth-b.json"), JSON.stringify(truth, null, 1) + "\n");
console.log("all", truth.all);
