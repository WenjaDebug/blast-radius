// Set F of the agent evaluation: questions that need three things at once,
// the dependency graph, one real lockfile update (which versions are new) and
// the release history of the updated packages (who uploaded each version,
// and when). Two setups hold the same rows:
//   graph  a Relate store, queried with ./cypher (read-only Cypher, 30 s / 1 GB)
//   shell  the same rows as three CSV files, with a shell
//   npm    the graph rows as CSV files, the release history from the npm registry
//          (prompts written by hand from the shell ones after the first run, see results-f.md)
// The truth is computed here in plain TypeScript, without Relate.
//
//   npx tsx eval/build-f.ts fetch <id> <git clone> <commit>   reads npm once, writes eval/data/f-<id>.json
//   npx tsx eval/build-f.ts                                    builds stores, CSVs, prompts and the truth
//
// The truth goes to eval/out/f/truth-f.json and only its SHA-256 into
// eval/truth-f.sha256, committed before the first run; truth-f.json is
// committed after the runs (it must not sit in the repository while agents work).
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, onRegistry, parseLockfile, ROOT_KEY, type DependencyGraph } from "../src/core/lockfile";
import { fetchLogs } from "../src/core/history";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";

const here = (p: string) => new URL(p, import.meta.url).pathname;
const DAY = 86_400_000;

interface Data {
  id: string; repo: string; commit: string; at: string; subject: string;
  before: string; after: string; // package-lock.json before and after the update
  releases: Record<string, Array<[version: string, at: string, by: string | null]>>; // up to the commit's time
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "fetch") {
  const [id, dir, commit] = args;
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8", maxBuffer: 512 << 20 });
  const at = git("show", "-s", "--format=%cI", commit).trim();
  const after = git("show", `${commit}:package-lock.json`);
  const before = git("show", `${commit}^:package-lock.json`);
  const graph = (t: string) => forPlatform(parseLockfile(t), DEFAULT_PLATFORM);
  const had = new Set(graph(before).packages.map((p) => p.key));
  const fresh = graph(after).packages.filter((p) => !had.has(p.key) && onRegistry(p) && p.version && !p.workspace);
  const logs = await fetchLogs([...new Set(fresh.map((p) => p.name))]);
  const releases: Data["releases"] = {};
  for (const [name, log] of Object.entries(logs)) releases[name] = log.filter((e) => e.at <= new Date(at).toISOString()).map((e) => [e.v, e.at, e.by ?? null]);
  const remote = git("remote", "get-url", "origin").trim().replace(/\.git$/, "").replace("https://github.com/", "");
  const data: Data = { id, repo: remote, commit, at: new Date(at).toISOString(), subject: git("show", "-s", "--format=%s", commit).trim(), before, after, releases };
  mkdirSync(here("data"), { recursive: true });
  writeFileSync(here(`data/f-${id}.json`), JSON.stringify(data) + "\n");
  console.log(`${id}: ${fresh.length} new versions of ${Object.keys(releases).length} packages`);
  process.exit(0);
}

const csv = (rows: Array<Array<string | number | boolean>>) => rows.map((r) => r.map(String).map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";

type Answer = Record<string, number> | string[];
const QUESTIONS: Array<{ id: string; ask: string; format: string }> = [
  {
    id: "f1",
    ask: "Look at the new versions whose package had at least one earlier release. Which of them were uploaded by an account that had uploaded none of those earlier releases? For each of them, how many packages of the project run it: the package itself plus every package that depends on it directly or indirectly?",
    format: 'ANSWER: {"<name@version>": <number>, ...}   (an empty object {} if there are none)',
  },
  {
    id: "f2",
    ask: "Which of the new versions were uploaded by an account whose previous upload of the same package was at least 730 days earlier?",
    format: 'ANSWER: ["<name@version>", ...]   (an empty list [] if there are none)',
  },
  {
    id: "f3",
    ask: "Which of the new versions are the first release of their package after at least 730 days without any release of it? For each of them, how many packages of the project run it: the package itself plus every package that depends on it directly or indirectly?",
    format: 'ANSWER: {"<name@version>": <number>, ...}   (an empty object {} if there are none)',
  },
];

const truth: Record<string, Record<string, Answer>> = {};
const outDir = here("out/f");
mkdirSync(outDir, { recursive: true });
mkdirSync(here("prompts"), { recursive: true });
for (const file of readdirSync(here("data")).filter((f) => /^f-.+\.json$/.test(f)).sort()) {
  const d: Data = JSON.parse(readFileSync(here(`data/${file}`), "utf8"));
  const full = forPlatform(parseLockfile(d.after), DEFAULT_PLATFORM);
  const was = new Set(forPlatform(parseLockfile(d.before), DEFAULT_PLATFORM).packages.map((p) => p.key));
  // Only what a chain from the project reaches.
  const next = new Map<string, string[]>();
  for (const [a, b] of full.edges) next.set(a, [...(next.get(a) ?? []), b]);
  const seen = new Set([ROOT_KEY]);
  const todo = [ROOT_KEY];
  while (todo.length) for (const n of next.get(todo.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  const graph: DependencyGraph = { ...full, packages: full.packages.filter((p) => seen.has(p.key)), edges: full.edges.filter(([a, b]) => seen.has(a) && seen.has(b)) };
  const edges = [...new Set(graph.edges.map(([a, b]) => `${a}\n${b}`))].map((e) => e.split("\n") as [string, string]);
  const fresh = graph.packages.filter((p) => !was.has(p.key) && onRegistry(p) && p.version && !p.workspace && d.releases[p.name]?.some(([v]) => v === p.version));
  const isNew = new Set(fresh.map((p) => p.key));
  const releases = Object.entries(d.releases).flatMap(([name, rs]) => rs.map(([v, at, by]) => ({ name, version: v, at, by, new: isNew.has(`${name}@${v}`) })))
    .sort((a, b) => a.name.localeCompare(b.name) || a.at.localeCompare(b.at));

  // Truth, in plain TypeScript.
  const back = new Map<string, string[]>();
  for (const [a, b] of edges) back.set(b, [...(back.get(b) ?? []), a]);
  const runs = (key: string) => {
    const s = new Set([key]);
    const q = [key];
    while (q.length) for (const n of back.get(q.pop()!) ?? []) if (n !== ROOT_KEY && !s.has(n)) { s.add(n); q.push(n); }
    return s.size;
  };
  const relOf = (name: string) => releases.filter((r) => r.name === name);
  const f1: Record<string, number> = {}, f3: Record<string, number> = {};
  const f2: string[] = [];
  for (const p of fresh) {
    const me = relOf(p.name).find((r) => r.version === p.version)!;
    const earlier = relOf(p.name).filter((r) => Date.parse(r.at) < Date.parse(me.at));
    if (me.by && earlier.length && !earlier.some((r) => r.by === me.by)) f1[p.key] = runs(p.key);
    const mine = earlier.filter((r) => r.by && r.by === me.by).map((r) => Date.parse(r.at));
    if (me.by && mine.length && Date.parse(me.at) - Math.max(...mine) >= 730 * DAY) f2.push(p.key);
    if (earlier.length && Date.parse(me.at) - Math.max(...earlier.map((r) => Date.parse(r.at))) >= 730 * DAY) f3[p.key] = runs(p.key);
  }
  truth[d.id] = { f1, f2: f2.sort(), f3 };

  // The shell setup's files.
  const dir = `${outDir}/${d.id}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/packages.csv`, csv([["key", "name", "version", "new"], ...graph.packages.filter((p) => p.key !== ROOT_KEY).map((p) => [p.key, p.name, p.version, isNew.has(p.key)])]));
  writeFileSync(`${dir}/dependencies.csv`, csv([["from", "to"], ...edges]));
  writeFileSync(`${dir}/releases.csv`, csv([["package", "version", "released_at", "uploader"], ...releases.map((r) => [r.name, r.version, r.at, r.by ?? ""])]));

  // The graph setup's store: the same rows.
  const storePath = `${outDir}/${d.id}.rl`;
  for (const f of [storePath, storePath + "-wal", storePath + ".lock"]) if (existsSync(f)) rmSync(f);
  const store = openNativeStore(storePath);
  const g = new GraphDb(store);
  // Exactly the rows of the CSV files.
  g.run("CREATE INDEX package_key IF NOT EXISTS FOR (p:Package) ON (p.key)");
  g.run("CREATE (:Package {key: $root})", { root: ROOT_KEY });
  g.run("UNWIND $rows AS r CREATE (:Package {key: r[0], name: r[1], version: r[2], new: r[3]})", { rows: graph.packages.filter((p) => p.key !== ROOT_KEY).map((p) => [p.key, p.name, p.version, isNew.has(p.key)]) });
  for (let i = 0; i < edges.length; i += 5000)
    g.run("UNWIND $rows AS r MATCH (a:Package {key: r[0]}), (b:Package {key: r[1]}) CREATE (a)-[:DEPENDS_ON]->(b)", { rows: edges.slice(i, i + 5000) });
  for (let i = 0; i < releases.length; i += 5000) {
    g.run(
      `UNWIND $rows AS r
       CREATE (x:Release {package: r.name, version: r.version, released_at: datetime(r.at)})
       WITH x, r WHERE r.by IS NOT NULL
       MERGE (a:Account {name: r.by})
       CREATE (a)-[:UPLOADED]->(x)`,
      { rows: releases.slice(i, i + 5000) },
    );
  }
  g.run("MATCH (x:Release) WITH x, x.package + '@' + x.version AS k MATCH (p:Package {key: k}) CREATE (x)-[:INSTALLED_AS]->(p)");
  store.checkpoint();
  const n = g.run<{ packages: number; links: number; releases: number; uploads: number }>(
    "MATCH (p:Package) WHERE p.key <> $root WITH count(p) AS packages MATCH ()-[l:DEPENDS_ON]->() WITH packages, count(l) AS links MATCH (r:Release) WITH packages, links, count(r) AS releases MATCH ()-[u:UPLOADED]->() RETURN packages, links, releases, count(u) AS uploads",
    { root: ROOT_KEY },
  )[0];
  const uploads = releases.filter((r) => r.by).length;
  if (n.packages !== graph.packages.length - 1 || n.links !== edges.length || n.releases !== releases.length || n.uploads !== uploads)
    throw new Error(`${d.id}: store and CSV differ ${JSON.stringify(n)} vs ${graph.packages.length - 1}/${edges.length}/${releases.length}/${uploads}`);

  const head = `Project: the npm project ${d.repo}, whose lockfile changed in commit ${d.commit.slice(0, 9)} (${d.at.slice(0, 10)}, "${d.subject}"): ${graph.packages.length - 1} packages it installs on Linux x64 after that update (development tools included), the ${edges.length} dependency links between them, which ${fresh.length} of them are new versions this update brought, and the release history of the ${Object.keys(d.releases).length} packages that got a new version: ${releases.length} releases up to the update, each with its time and the npm account that uploaded it.

Terms:
- A package is one installed version, written name@version. The project itself is <root> and is not a package.
- A new version is a package the lockfile did not have before this update.
- A release is one version of a package published on npm, installed or not. The uploader is the npm account that uploaded it; it is unknown for some releases.
- "Earlier" and "previous" compare release times. 730 days means 730 × 24 hours.`;
  const data = {
    shell: "Data: three CSV files in the current folder. packages.csv (key,name,version,new; key is name@version, new is true for the new versions), dependencies.csv (from,to; one row per dependency link, the project is <root>) and releases.csv (package,version,released_at,uploader; released_at is UTC, uploader is empty when unknown). You have a shell with Node.js and Python 3, and no network. Work only with the files in the current folder.",
    graph: "Data: a graph database (Relate, Cypher), and nothing else: run `./cypher 'QUERY'` in the current folder for one read-only Cypher query (JSON rows back), and `./cypher schema` for the labels, properties and relationships. Nodes: (:Package {key, name, version, new}) where key is name@version and new is true for the new versions, the project is (:Package {key: '<root>'}); (:Package)-[:DEPENDS_ON]->(:Package), one per dependency link; (:Release {package, version, released_at}) with released_at a datetime; (:Account {name})-[:UPLOADED]->(:Release) when the uploader is known; (:Release)-[:INSTALLED_AS]->(:Package) for releases the project installs. Each query is stopped after 30 seconds; prefer ANY SHORTEST for reachability, e.g. MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k:Package {key: 'a@1.0.0'}). Do not read files other than through ./cypher; do not write code to work around it.",
  };
  for (const q of QUESTIONS) for (const setup of ["graph", "shell"] as const)
    writeFileSync(here(`prompts/${d.id}-${q.id}-${setup}.txt`), `${head}\n\n${data[setup]}\n\nQuestion: ${q.ask}\n\nEnd with exactly one line: ${q.format}\n`);
  console.log(`${d.id}: ${graph.packages.length - 1} packages, ${edges.length} links, ${fresh.length} new, ${releases.length} releases; f1 ${Object.keys(f1).length}, f2 ${f2.length}, f3 ${Object.keys(f3).length}`);
}
const text = JSON.stringify(truth, null, 1) + "\n";
writeFileSync(`${outDir}/truth-f.json`, text);
writeFileSync(here("truth-f.sha256"), createHash("sha256").update(text).digest("hex") + "  eval/truth-f.json\n");
