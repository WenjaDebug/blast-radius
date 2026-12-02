// Builds the agent evaluation: for each repository in eval/repos.json, the
// lockfile at a pinned commit, a Relate store of it, the ground truth for
// every question (from Cypher on that store), and the prompts for both setups.
//
//   npx tsx eval/build.ts            # uses eval/data/*.maintainers.json if present
//   npx tsx eval/build.ts --refresh  # asks npm again and rewrites the snapshots
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, ROOT_KEY } from "../src/core/lockfile";
import { GraphDb, type Maintainers } from "../src/core/graphdb";
import { fetchMaintainers } from "../src/core/npmMeta";
import { openNativeStore } from "../src/cli/relate-node";
import { context, QUESTIONS, preamble, type Repo, type Truth } from "./questions";

const here = (p: string) => new URL(p, import.meta.url).pathname;
const repos: Repo[] = JSON.parse(readFileSync(here("repos.json"), "utf8"));
const refresh = process.argv.includes("--refresh");
mkdirSync(here("out"), { recursive: true });

const truth: Record<string, Record<string, Truth>> = {};
for (const r of repos) {
  const lockPath = here(`out/${r.id}/package-lock.json`);
  if (!existsSync(lockPath)) {
    mkdirSync(here(`out/${r.id}`), { recursive: true });
    for (const f of ["package-lock.json", "package.json"]) {
      const res = await fetch(`https://raw.githubusercontent.com/${r.repo}/${r.sha}/${f}`);
      if (!res.ok) throw new Error(`${r.repo}@${r.sha}: ${f} ${res.status}`);
      writeFileSync(here(`out/${r.id}/${f}`), await res.text());
    }
  }
  const graph = forPlatform(parseLockfile(readFileSync(lockPath, "utf8")), DEFAULT_PLATFORM);

  // npm's answer per package name: the maintainers of its latest release,
  // the same list `npm view <name> maintainers` prints (names only).
  const snapPath = here(`data/${r.id}.maintainers.json`);
  let byName: Record<string, string[]>;
  if (existsSync(snapPath) && !refresh) {
    byName = JSON.parse(readFileSync(snapPath, "utf8")).maintainers;
  } else {
    const m = await fetchMaintainers(graph.packages, { source: "latest" });
    byName = {};
    for (const p of graph.packages) if (m[p.key]) byName[p.name] = [...m[p.key].maintainers].sort();
    byName = Object.fromEntries(Object.entries(byName).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(snapPath, JSON.stringify({ takenAt: new Date().toISOString().slice(0, 10), source: "registry.npmjs.org/<name>/latest maintainers", maintainers: byName }, null, 1) + "\n");
  }
  const maintainers: Maintainers = {};
  for (const p of graph.packages) if (p.key !== ROOT_KEY && byName[p.name]) maintainers[p.key] = { maintainers: byName[p.name] };

  const storePath = here(`out/${r.id}.rl`);
  for (const f of [storePath, storePath + "-wal", storePath + ".lock"]) if (existsSync(f)) rmSync(f);
  const store = openNativeStore(storePath);
  const g = new GraphDb(store);
  g.load(graph, maintainers); // the whole lockfile for Linux x64; Package.dev marks dev packages
  store.checkpoint();

  truth[r.id] = {};
  const ctx = context(graph, byName);
  for (const q of QUESTIONS) {
    const t = q.truth(ctx);
    truth[r.id][q.id] = t;
    for (const setup of ["graph", "baseline"] as const) {
      writeFileSync(here(`prompts/${r.id}-${q.id}-${setup}.txt`), `${preamble(r, setup)}\n\nQuestion: ${q.ask(t.params)}\n\n${q.format}\n`);
    }
  }
  console.log(r.id, graph.packages.length - 1, "packages", Object.keys(byName).length, "names with maintainers");
}
writeFileSync(here("truth.json"), JSON.stringify(truth, null, 1) + "\n");
