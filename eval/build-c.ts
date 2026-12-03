// Set C: the same rows for three setups. For each project, the production
// packages the project reaches, their dependency links and their maintainers
// go into a Relate store (graph setup) and into three CSV files (files and
// shell setups); the truth comes from those rows in plain TypeScript.
// Run after eval/build.ts, which fetches the lockfiles.
//   npx tsx eval/build-c.ts
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly, ROOT_KEY, type DependencyGraph } from "../src/core/lockfile";
import { GraphDb, type Maintainers } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { helpers, preamble, QUESTIONS_C, QUESTIONS_D, type Rows, type Setup, type Truth } from "./questions-c";

// --full builds set D: the whole lockfile (development tools included), one more setup.
const full = process.argv.includes("--full");
const set = full ? "d" : "c";

const here = (p: string) => new URL(p, import.meta.url).pathname;
const repos: Array<{ id: string; repo: string; sha: string }> = JSON.parse(readFileSync(here("repos.json"), "utf8"));
const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";

const truth: Record<string, Record<string, Truth>> = {};
for (const r of repos) {
  const all = forPlatform(parseLockfile(readFileSync(here(`out/${r.id}/package-lock.json`), "utf8")), DEFAULT_PLATFORM);
  const scoped = full ? all : productionOnly(all);
  // Only what a chain from the project reaches (a lockfile can list more).
  const next = new Map<string, string[]>();
  for (const [a, b] of scoped.edges) next.set(a, [...(next.get(a) ?? []), b]);
  const seen = new Set([ROOT_KEY]);
  const todo = [ROOT_KEY];
  while (todo.length) for (const n of next.get(todo.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  const graph: DependencyGraph = { ...scoped, packages: scoped.packages.filter((p) => seen.has(p.key)), edges: scoped.edges.filter(([a, b]) => seen.has(a) && seen.has(b)) };

  // Maintainers as the app loads them: none for a copy bundled in another
  // package's tarball, because a new release of it does not reach the project.
  const byName: Record<string, string[]> = JSON.parse(readFileSync(here(`data/${r.id}.maintainers.json`), "utf8")).maintainers;
  const maintainers: Maintainers = {};
  for (const p of graph.packages) if (p.key !== ROOT_KEY && !p.bundled && byName[p.name]) maintainers[p.key] = { maintainers: byName[p.name] };

  const edges = [...new Set(graph.edges.map(([a, b]) => `${a}\n${b}`))].map((e) => e.split("\n") as [string, string]);
  const rows: Rows = {
    packages: graph.packages.map((p) => p.key).filter((k) => k !== ROOT_KEY).sort(),
    edges,
    maintainers: Object.entries(maintainers).flatMap(([key, m]) => m.maintainers.map((a) => [a, key] as [string, string])).sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1])),
  };

  const dir = here(`out/${set}/${r.id}`);
  mkdirSync(dir, { recursive: true });
  const names = new Map(graph.packages.map((p) => [p.key, p]));
  writeFileSync(`${dir}/packages.csv`, csv([["key", "name", "version"], ...rows.packages.map((k) => [k, names.get(k)!.name, names.get(k)!.version])]));
  writeFileSync(`${dir}/dependencies.csv`, csv([["from", "to"], ...rows.edges]));
  writeFileSync(`${dir}/maintainers.csv`, csv([["account", "package"], ...rows.maintainers]));

  const storePath = here(`out/${set}/${r.id}.rl`);
  for (const f of [storePath, storePath + "-wal", storePath + ".lock"]) if (existsSync(f)) rmSync(f);
  const store = openNativeStore(storePath);
  const g = new GraphDb(store);
  g.load(graph, maintainers);
  store.checkpoint();
  // The store holds exactly the rows of the CSV files.
  const n = g.run<{ packages: number; links: number; keys: number }>(
    "MATCH (p:Package) WHERE p.key <> '<root>' WITH count(p) AS packages MATCH (:Package)-[d:DEPENDS_ON]->(:Package) WITH packages, count(d) AS links MATCH (:Person)-[m:MAINTAINS]->(:Package) RETURN packages, links, count(m) AS keys",
  )[0];
  if (n.packages !== rows.packages.length || n.links !== graph.edges.length || n.keys !== rows.maintainers.length) throw new Error(`${r.id}: store and CSV rows differ ${JSON.stringify(n)}`);

  const h = helpers(rows);
  truth[r.id] = {};
  for (const q of full ? QUESTIONS_D : QUESTIONS_C) {
    const t = q.truth(h);
    truth[r.id][q.id] = t;
    for (const setup of (full ? ["tools", "graph", "files", "shell"] : ["graph", "files", "shell"]) as Setup[]) {
      writeFileSync(here(`prompts/${r.id}-${q.id}-${setup}.txt`), `${preamble(r, rows, setup, full)}\n\nQuestion: ${q.ask(t.params)}\n\n${q.format}\n`);
    }
  }
  console.log(r.id, rows.packages.length, "packages", rows.edges.length, "links", h.accounts.length, "accounts", JSON.stringify(truth[r.id]));
}
writeFileSync(here(`truth-${set}.json`), JSON.stringify(truth, null, 1) + "\n");
