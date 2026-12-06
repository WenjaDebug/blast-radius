// Set G of the agent evaluation: questions across many projects at once (the
// 29 bundled real projects, Neo4j ones left out), on who can publish what,
// which project installs what, and when each account last released each package.
// Two setups hold the same rows:
//   graph  the store `keyholders org` writes (src/core/org.ts), without the
//          precomputed key states, queried with ./cypher (read-only, 30 s / 1 GB)
//   shell  the same rows as three CSV files, with a shell
// The truth is computed here in plain TypeScript, without Relate. Its SHA-256 goes
// to eval/truth-g.sha256 before any run; eval/truth-g.json is committed after.
//
//   npx tsx eval/build-g.ts
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PLATFORM, forPlatform, onRegistry, parseLockfile, productionOnly, ROOT_KEY } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { loadOrg, type OrgProject } from "../src/core/org";
import type { History } from "../src/core/history";

const here = (p: string) => new URL(p, import.meta.url).pathname;
const EX = here("../public/examples/");
const AS_OF = "2026-12-06T00:00:00.000Z";
const out = here("out/g/");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "graph"), { recursive: true });
mkdirSync(join(out, "shell"), { recursive: true });

const projects: OrgProject[] = [];
for (const name of readdirSync(EX).sort()) {
  if (name.startsWith("neo4j") || name === "acme-webshop" || !existsSync(join(EX, name, "maintainers.json"))) continue;
  const dir = join(EX, name);
  const lock = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"].find((f) => existsSync(join(dir, f)))!;
  const read = (f: string) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), "utf8")) : undefined);
  const graph = productionOnly(forPlatform(parseLockfile(readFileSync(join(dir, lock), "utf8"), name, read("manifests.json")), DEFAULT_PLATFORM));
  projects.push({ name, graph, maintainers: read("maintainers.json"), history: read("history.json") });
}

// The rows, exactly as loadOrg reads them.
const runs: Array<[string, string, string]> = [];
const maint = new Set<string>();
const history: History = {};
for (const p of projects) {
  for (const k of p.graph.packages) {
    if (k.key === ROOT_KEY || k.workspace || k.bundled || !onRegistry(k) || !k.version) continue;
    runs.push([p.name, k.key, k.name]);
    for (const a of p.maintainers[k.key]?.maintainers ?? []) maint.add(`${a}\t${k.key}`);
  }
  for (const [name, h] of Object.entries(p.history?.names ?? {})) {
    const had = history[name];
    if (!had || (h.lastRelease ?? "") > (had.lastRelease ?? "")) history[name] = h;
  }
}
const installed = new Set(runs.map((r) => r[2]));
const released: Array<[string, string, string]> = [];
for (const [name, h] of Object.entries(history)) {
  if (!h.lastRelease || !installed.has(name)) continue;
  for (const [person, u] of Object.entries(h.keys)) released.push([person, name, u.last]);
}

// Graph: the org store, with the history only on the packages installed and no derived properties.
const store = join(out, "graph", "org.rl");
const native = openNativeStore(store);
const g = new GraphDb(native);
loadOrg(g, projects.map((p) => ({ ...p, history: undefined })));
g.run(
  `UNWIND $rows AS r MATCH (k:Package {name: r.name}) MERGE (m:Person {name: r.person})
   CREATE (m)-[:RELEASED {last: datetime(r.last)}]->(k)`,
  { rows: released.map(([person, name, last]) => ({ person, name, last })) },
);
native.checkpoint();

// Shell: CSV.
const csv = (rows: string[][]) => rows.map((r) => r.join(",")).join("\n") + "\n";
writeFileSync(join(out, "shell", "installs.csv"), csv([["project", "package", "name"], ...runs]));
writeFileSync(join(out, "shell", "can_publish.csv"), csv([["account", "package"], ...[...maint].map((x) => x.split("\t"))]));
writeFileSync(join(out, "shell", "released.csv"), csv([["account", "name", "last_release"], ...released]));

// Truth.
const reach = new Map<string, Set<string>>();
const owners = new Map<string, Set<string>>(); // name -> accounts
const pubNames = new Map<string, Set<string>>(); // account -> names it can publish
const projName = new Map<string, string>(runs.map((r) => [r[1], r[2]]));
const projsOfKey = new Map<string, Set<string>>();
for (const [p, key] of runs) (projsOfKey.get(key) ?? projsOfKey.set(key, new Set()).get(key)!).add(p);
for (const x of maint) {
  const [a, key] = x.split("\t");
  for (const p of projsOfKey.get(key) ?? []) (reach.get(a) ?? reach.set(a, new Set()).get(a)!).add(p);
  (owners.get(projName.get(key)!) ?? owners.set(projName.get(key)!, new Set()).get(projName.get(key)!)!).add(a);
  (pubNames.get(a) ?? pubNames.set(a, new Set()).get(a)!).add(projName.get(key)!);
}
const lastOf = new Map<string, string>(); // account -> latest release of any installed package
for (const [a, , last] of released) if (!lastOf.has(a) || last > lastOf.get(a)!) lastOf.set(a, last);
const cutoff = new Date(Date.parse(AS_OF) - 730 * 86_400_000).toISOString();

const g1 = [...reach.values()].filter((s) => s.size >= 28).length;
const sleeping = [...reach.entries()].filter(([a]) => !lastOf.has(a) || lastOf.get(a)! < cutoff).map(([a, s]) => [a, s.size] as const);
const best = Math.max(...sleeping.map((s) => s[1]));
const g2 = Object.fromEntries(sleeping.filter((s) => s[1] === best).map(([a, n]) => [a, n]));
const projOfName = new Map<string, Set<string>>();
for (const [p, , name] of runs) (projOfName.get(name) ?? projOfName.set(name, new Set()).get(name)!).add(p);
const g3 = Object.fromEntries([...projOfName.entries()].filter(([name, s]) => s.size >= 25 && owners.get(name)?.size === 1).map(([name]) => [name, [...owners.get(name)!][0]]).sort());
const truth = { g1, g2, g3 };
writeFileSync(join(out, "truth-g.json"), JSON.stringify(truth, null, 1) + "\n");
writeFileSync(here("truth-g.sha256"), createHash("sha256").update(JSON.stringify(truth)).digest("hex") + "\n");

// Prompts.
const n = (x: number) => x.toLocaleString("en");
const intro = `Data: the production packages of ${projects.length} open-source npm projects (lockfiles at pinned commits, Linux x64): ${n(runs.length)} (project, installed package) pairs, ${n(maint.size)} (npm account, package) pairs saying which account can publish the next version of which installed package, and ${n(released.length)} rows saying when an account last released a version of a package name (release history as of ${AS_OF.slice(0, 10)}).

Terms:
- A package is one installed version, written name@version; a package name is the part before the version. A project "installs" a package when it is in its production install.
- An account "reaches" a project when it can publish at least one package that project installs.
- An account's latest release is the latest last-release time over every row for that account in the release history. An account is "asleep" when that time is more than 730 days (730 × 24 hours) before ${AS_OF}, and "never" when it has no row at all.`;
const graphData = `Data access: a graph database (Relate, Cypher), and nothing else: run \`./cypher 'QUERY'\` in the current folder for one read-only Cypher query (JSON rows back), and \`./cypher schema\` for the labels, properties and relationships. Nodes: (:Project {name}), (:Package {key, name, version}) shared by every project that installs it, (:Person {name}) for npm accounts. Relationships: (:Project)-[:RUNS]->(:Package) for each installed package, (:Project)-[:DIRECT]->(:Package) for direct dependencies, (:Person)-[:MAINTAINS]->(:Package) when the account can publish it, (:Person)-[:RELEASED {last}]->(:Package) to every installed package of a name the account released, with last its latest release of that name (a datetime). Each query is stopped after 30 seconds. Do not read files other than through ./cypher; do not write code to work around it.`;
const shellData = `Data access: three CSV files in the current folder and a shell (any standard tools, Python included): installs.csv (project, package, name), can_publish.csv (account, package), released.csv (account, name, last_release as an ISO time).`;
const Q = {
  g1: `Question: How many accounts reach at least 28 of the ${projects.length} projects?

End with exactly one line: ANSWER: <number>`,
  g2: `Question: Among the accounts that are asleep or never, which reaches the most projects, and how many? If several tie, list all of them.

End with exactly one line: ANSWER: {"<account>": <number>, ...}`,
  g3: `Question: Which package names are installed (in any version) by at least 25 of the projects and can be published, across all their installed versions, by exactly one account? Name that account for each.

End with exactly one line: ANSWER: {"<package name>": "<account>", ...}   (an empty object {} if there are none)`,
};
mkdirSync(here("prompts"), { recursive: true });
for (const [id, q] of Object.entries(Q)) {
  writeFileSync(here(`prompts/org-${id}-graph.txt`), `${intro}\n\n${graphData}\n\n${q}\n`);
  writeFileSync(here(`prompts/org-${id}-shell.txt`), `${intro}\n\n${shellData}\n\n${q}\n`);
}
console.log(`projects ${projects.length}, installs ${runs.length}, can_publish ${maint.size}, released ${released.length}`);
console.log("truth hash written; truth in", join(out, "truth-g.json"));
