// Set E: the questions of sets C and D at the scale of the registry. The rows
// are the "small world" data (docs/small-world.md): npm's high-impact packages
// and everything they depend on, by name, with the accounts that can publish
// each. The same rows go into a Relate store (graph setup) and into three CSV
// files (files and shell setups); the truth is computed here in plain
// TypeScript, without Relate. Each question is asked twice, with the first and
// the second choice of its parameters (e1 to e6, e7 to e12).
// Committed with truth-e.json before any run of set E.
//   npx tsx eval/build-e.ts
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { openNativeStore } from "../src/cli/relate-node";

const here = (p: string) => new URL(p, import.meta.url).pathname;
const gz = (f: string) => gunzipSync(readFileSync(here(`../data/small-world/${f}`))).toString("utf8");
interface Row { name: string; missing?: boolean; deps?: string[]; maintainers?: string[] }
const all = gz("rows.jsonl.gz").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Row).filter((r) => !r.missing);
const known = new Set(all.map((r) => r.name));
const top = new Set(gz("high-impact.txt.gz").split("\n").map((s) => s.trim()).filter((s) => known.has(s)));

const packages = [...known].sort();
const edges = all.flatMap((r) => [...new Set(r.deps ?? [])].filter((d) => known.has(d)).map((d) => [r.name, d] as [string, string]));
const keys = all.flatMap((r) => [...new Set(r.maintainers ?? [])].map((a) => [a, r.name] as [string, string])).sort((x, y) => x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));

// ---- the truth, in plain TypeScript ----
const down = new Map<string, string[]>(), up = new Map<string, string[]>();
for (const [a, b] of edges) { down.set(a, [...(down.get(a) ?? []), b]); up.set(b, [...(up.get(b) ?? []), a]); }
const owns = new Map<string, string[]>(), owners = new Map<string, string[]>();
for (const [a, p] of keys) { owns.set(a, [...(owns.get(a) ?? []), p]); owners.set(p, [...(owners.get(p) ?? []), a]); }
// Everything reached from `from` along `next`, the start included, never entering `skip`.
const walk = (from: string[], next: Map<string, string[]>, skip?: string) => {
  const seen = new Set(from.filter((k) => k !== skip));
  const todo = [...seen];
  while (todo.length) for (const n of next.get(todo.pop()!) ?? []) if (!seen.has(n) && n !== skip) { seen.add(n); todo.push(n); }
  return seen;
};
const high = (s: Set<string>) => [...s].filter((k) => top.has(k));
// An account reaches a high-impact package that it can publish or that depends,
// directly or through a chain, on a package it can publish.
const reach = new Map<string, Set<string>>();
for (const [a, ps] of owns) reach.set(a, new Set(high(walk(ps, up))));
const byReach = [...reach.keys()].sort((x, y) => reach.get(y)!.size - reach.get(x)!.size || x.localeCompare(y));
const closure = (p: string) => { const s = walk([p], down); s.delete(p); return s; };
const dist = (from: string) => {
  const d = new Map([[from, 0]]), ways = new Map([[from, 1]]), queue = [from];
  while (queue.length) {
    const k = queue.shift()!;
    for (const n of down.get(k) ?? []) {
      if (!d.has(n)) { d.set(n, d.get(k)! + 1); ways.set(n, 0); queue.push(n); }
      if (d.get(n) === d.get(k)! + 1) ways.set(n, ways.get(n)! + ways.get(k)!);
    }
  }
  return { d, ways };
};

type Answer = Record<string, number | string>;
interface Truth { params: Record<string, string>; answer: Answer; accept?: Answer[] }
interface Question { ask: (p: Record<string, string>) => string; format: string; truth: (variant: 0 | 1) => Truth }

const topList = [...top].sort();
const closures = new Map(topList.map((p) => [p, closure(p)]));
const byClosure = [...topList].sort((x, y) => closures.get(y)!.size - closures.get(x)!.size || x.localeCompare(y));
const dependents = (p: string, skip?: string) => { const s = new Set(high(walk([p], up, skip))); s.delete(p); return s; };
const byDependents = packages.map((p) => ({ p, n: dependents(p).size })).sort((x, y) => y.n - x.n || x.p.localeCompare(y.p));

const QUESTIONS: Question[] = [
  {
    ask: (p) => `How many high-impact packages does the account \`${p.account}\` reach?`,
    format: 'End with exactly one line: ANSWER: {"packages": <number>}',
    // The accounts at rank 10 and 20 by reach.
    truth: (v) => { const account = byReach[v ? 19 : 9]; return { params: { account }, answer: { packages: reach.get(account)!.size } }; },
  },
  {
    ask: (p) => `Leave aside every high-impact package the account \`${p.account}\` reaches. Which other account reaches the most of the remaining high-impact packages, and how many of them?`,
    format: 'End with exactly one line: ANSWER: {"account": "<name>", "packages": <number>}',
    // After the accounts at rank 3 and 4.
    truth: (v) => {
      const account = byReach[v ? 3 : 2];
      const rest = (a: string) => [...reach.get(a)!].filter((k) => !reach.get(account)!.has(k)).length;
      const best = Math.max(...byReach.filter((a) => a !== account).map(rest));
      const winners = byReach.filter((a) => a !== account && rest(a) === best).sort();
      return { params: { account }, answer: { account: winners[0], packages: best }, accept: winners.map((a) => ({ account: a, packages: best })) };
    },
  },
  {
    ask: (p) => `Installing \`${p.package}\` brings in every package it depends on, directly or through a chain. How many packages is that (not counting \`${p.package}\` itself), and how many accounts can publish \`${p.package}\` or at least one of them?`,
    format: 'End with exactly one line: ANSWER: {"packages": <number>, "accounts": <number>}',
    // The high-impact packages with the largest and the 50th largest closure.
    truth: (v) => {
      const pkg = byClosure[v ? 49 : 0];
      const accounts = new Set([pkg, ...closures.get(pkg)!].flatMap((k) => owners.get(k) ?? []));
      return { params: { package: pkg }, answer: { packages: closures.get(pkg)!.size, accounts: accounts.size } };
    },
  },
  {
    ask: (p) => `How long is the shortest dependency chain from \`${p.from}\` to \`${p.to}\` (its number of links), and how many different chains of exactly that length are there?`,
    format: 'End with exactly one line: ANSWER: {"links": <number>, "chains": <number>}',
    // From the package with the largest (second largest) closure to the package
    // furthest below it; among those, the one with the most shortest chains.
    truth: (v) => {
      const from = byClosure[v ? 1 : 0];
      const { d, ways } = dist(from);
      const far = Math.max(...d.values());
      const to = [...d.keys()].filter((k) => d.get(k) === far).sort((x, y) => ways.get(y)! - ways.get(x)! || x.localeCompare(y))[0];
      return { params: { from, to }, answer: { links: far, chains: ways.get(to)! } };
    },
  },
  {
    ask: (p) => `How many high-impact packages depend on \`${p.package}\`, directly or through a chain (not counting \`${p.package}\` itself)? And how many of those would no longer depend on it if \`${p.through}\` did not exist, because every chain from them to \`${p.package}\` passes through \`${p.through}\`? Count \`${p.through}\` itself among them if it is high-impact.`,
    format: 'End with exactly one line: ANSWER: {"dependents": <number>, "only_through": <number>}',
    // The package with the most (10th most) high-impact dependents, and the
    // package that depends on it directly whose absence loses the most.
    truth: (v) => {
      const pkg = byDependents[v ? 9 : 0].p;
      const before = dependents(pkg);
      const lost = (q: string) => before.size - dependents(pkg, q).size;
      const through = [...new Set(up.get(pkg) ?? [])].sort((x, y) => lost(y) - lost(x) || x.localeCompare(y))[0];
      return { params: { package: pkg, through }, answer: { dependents: before.size, only_through: lost(through) } };
    },
  },
  {
    ask: (p) => `How many accounts each reach more than ${p.threshold} high-impact packages?`,
    format: 'End with exactly one line: ANSWER: {"accounts": <number>}',
    truth: (v) => { const threshold = v ? 2000 : 500; return { params: { threshold: String(threshold) }, answer: { accounts: byReach.filter((a) => reach.get(a)!.size > threshold).length } }; },
  },
];

// ---- the rows, twice ----
const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n") + "\n";
const dir = here("out/e/small-world");
mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/packages.csv`, csv([["name", "high_impact"], ...packages.map((p) => [p, top.has(p) ? "true" : "false"])]));
writeFileSync(`${dir}/dependencies.csv`, csv([["from", "to"], ...edges]));
writeFileSync(`${dir}/maintainers.csv`, csv([["account", "package"], ...keys]));

const storePath = here("out/e/small-world.rl");
for (const f of [storePath, storePath + "-wal", storePath + ".wal", storePath + ".lock"]) if (existsSync(f)) rmSync(f);
const store = openNativeStore(storePath);
const run = (q: string, params: Record<string, unknown> = {}) => {
  const res = JSON.parse(store.execute(q, JSON.stringify(params)));
  if (res.error) throw new Error(`${res.error}\n${q}`);
  return res.rows as unknown[][];
};
const batch = <T>(items: T[], q: string) => { for (let i = 0; i < items.length; i += 2000) run(q, { rows: items.slice(i, i + 2000) }); };
run("CREATE CONSTRAINT package_name IF NOT EXISTS FOR (p:Package) REQUIRE p.name IS UNIQUE");
run("CREATE CONSTRAINT person_name IF NOT EXISTS FOR (p:Person) REQUIRE p.name IS UNIQUE");
batch(packages.map((name) => ({ name, highImpact: top.has(name) })), "UNWIND $rows AS r CREATE (:Package {name: r.name, highImpact: r.highImpact})");
batch([...owns.keys()].map((name) => ({ name })), "UNWIND $rows AS r CREATE (:Person {name: r.name})");
batch(keys.map(([a, b]) => ({ a, b })), "UNWIND $rows AS r MATCH (a:Person {name: r.a}), (b:Package {name: r.b}) CREATE (a)-[:MAINTAINS]->(b)");
batch(edges.map(([a, b]) => ({ a, b })), "UNWIND $rows AS r MATCH (a:Package {name: r.a}), (b:Package {name: r.b}) CREATE (a)-[:DEPENDS_ON]->(b)");
store.checkpoint();
const n = run("MATCH (p:Package) WITH count(p) AS packages MATCH (:Package)-[d:DEPENDS_ON]->(:Package) WITH packages, count(d) AS links MATCH (:Person)-[m:MAINTAINS]->(:Package) RETURN packages, links, count(m) AS keys")[0] as unknown as number[] | Record<string, number>;
const counted = Array.isArray(n) ? n : [n.packages, n.links, n.keys];
if (counted[0] !== packages.length || counted[1] !== edges.length || counted[2] !== keys.length) throw new Error(`store and CSV rows differ: ${JSON.stringify(n)}`);

// ---- prompts ----
const DATA = {
  graph:
    "Data: a graph database through the tools get_schema and read_cypher (read-only Cypher). (:Package {name, highImpact})-[:DEPENDS_ON]->(:Package); (:Person {name})-[:MAINTAINS]->(:Package) means the account can publish the package. Use only these tools.",
  files:
    "Data: three CSV files in the current folder. packages.csv (name,high_impact), dependencies.csv (from,to; one row per dependency link) and maintainers.csv (account,package; the account can publish the package). You can read and search these files. You cannot run code.",
  shell:
    "Data: three CSV files in the current folder. packages.csv (name,high_impact), dependencies.csv (from,to; one row per dependency link) and maintainers.csv (account,package; the account can publish the package). You have a shell with Node.js and Python 3, and no network.",
};
const preamble = (setup: keyof typeof DATA) => [
  `The npm registry, in part: ${packages.length.toLocaleString("en")} packages by name (the latest release of each), ${top.size.toLocaleString("en")} of them marked high-impact, the ${edges.length.toLocaleString("en")} dependency links between them, and the ${owns.size.toLocaleString("en")} npm accounts that can publish them.`,
  "",
  "Terms:",
  "- A package depends on another directly (one link) or through a chain of links.",
  "- An account reaches a high-impact package if it can publish that package, or if that package depends, directly or through a chain, on a package the account can publish.",
  "",
  DATA[setup],
].join("\n");

const truth: Record<string, Truth> = {};
for (const variant of [0, 1] as const) {
  QUESTIONS.forEach((q, i) => {
    const id = `e${i + 1 + variant * QUESTIONS.length}`;
    const t = q.truth(variant);
    truth[id] = t;
    for (const setup of ["graph", "files", "shell"] as const) writeFileSync(here(`prompts/small-world-${id}-${setup}.txt`), `${preamble(setup)}\n\nQuestion: ${q.ask(t.params)}\n\n${q.format}\n`);
  });
}
writeFileSync(here("truth-e.json"), JSON.stringify({ "small-world": truth }, null, 1) + "\n");
console.log(packages.length, "packages", edges.length, "links", keys.length, "keys", owns.size, "accounts");
console.log(JSON.stringify(truth, null, 1));
