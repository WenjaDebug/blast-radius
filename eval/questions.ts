// The fixed questions of the agent evaluation, their prompts, and their
// ground truth. The truth is computed here in plain TypeScript from the
// lockfile and npm's maintainer lists, independently of Relate, so it also
// checks the graph the agent queries.
import { productionOnly, ROOT_KEY, type DependencyGraph } from "../src/core/lockfile";

export interface Repo { id: string; repo: string; sha: string }
export type Answer = number | string | string[] | { [k: string]: number | string };
export interface Truth { params: Record<string, string>; answer: Answer; accept?: Answer[] }

export interface Context {
  graph: DependencyGraph; // production, Linux x64
  maintainers: Record<string, string[]>; // by package name
}

export function context(full: DependencyGraph, maintainers: Record<string, string[]>): Context {
  return { graph: productionOnly(full), maintainers };
}

// Plain graph helpers over the production graph.
export function helpers({ graph, maintainers }: Context) {
  const name = new Map(graph.packages.map((p) => [p.key, p.name]));
  const adj = new Map<string, string[]>();
  for (const [a, b] of graph.edges) adj.set(a, [...(adj.get(a) ?? []), b]);
  const keys = graph.packages.map((p) => p.key).filter((k) => k !== ROOT_KEY);
  const closure = (start: string): Set<string> => {
    const seen = new Set([start]);
    const todo = [start];
    while (todo.length) for (const n of adj.get(todo.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    return seen;
  };
  const closures = new Map(keys.map((k) => [k, closure(k)]));
  const direct = [...new Set(adj.get(ROOT_KEY) ?? [])];
  const namesOf = (ks: Iterable<string>) => new Set([...ks].map((k) => name.get(k)!));
  const accountsOf = (names: Iterable<string>) => new Set([...names].flatMap((n) => maintainers[n] ?? []));
  const prodNames = namesOf(keys);
  // Names of packages that would run code from a package named `target`.
  const dependents = (target: string) => namesOf(keys.filter((k) => [...closures.get(k)!].some((c) => name.get(c) === target)));
  const reach = (person: string) => namesOf(keys.filter((k) => [...closures.get(k)!].some((c) => maintainers[name.get(c)!]?.includes(person))));
  const directThrough = (pred: (key: string) => boolean) => [...namesOf(direct.filter((d) => [...closures.get(d)!].some(pred)))].sort();
  const depth = new Map<string, number>([[ROOT_KEY, 0]]);
  const queue = [ROOT_KEY];
  while (queue.length) {
    const k = queue.shift()!;
    for (const n of adj.get(k) ?? []) if (!depth.has(n)) { depth.set(n, depth.get(k)! + 1); queue.push(n); }
  }
  return { name, keys, closures, direct, namesOf, accountsOf, prodNames, dependents, reach, directThrough, depth };
}

const maxBy = <T>(xs: T[], score: (x: T) => number, tie: (a: T, b: T) => number) => {
  const best = Math.max(...xs.map(score));
  return xs.filter((x) => score(x) === best).sort(tie);
};

export interface Question {
  id: string;
  ask: (params: Record<string, string>) => string;
  format: string;
  truth: (ctx: Context) => Truth;
}

const byName = (a: string, b: string) => a.localeCompare(b);

export const QUESTIONS: Question[] = [
  {
    id: "q1",
    ask: () => "How many distinct npm accounts can publish at least one production package?",
    format: 'End with exactly one line: ANSWER: {"accounts": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      return { params: {}, answer: { accounts: h.accountsOf(h.prodNames).size } };
    },
  },
  {
    id: "q2",
    ask: () => "Which single npm account, if taken over, could put its code into the most production packages? A package counts if the account can publish it or anything it depends on.",
    format: 'End with exactly one line: ANSWER: {"account": "<account name>"}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const people = [...h.accountsOf(h.prodNames)];
      const top = maxBy(people, (p) => h.reach(p).size, byName);
      return { params: {}, answer: { account: top[0] }, accept: top.map((account) => ({ account })) };
    },
  },
  {
    id: "q3",
    ask: (p) => `Through which of the project's direct production dependencies could code published by the npm account \`${p.account}\` reach the project? A direct dependency counts if \`${p.account}\` can publish it or anything it depends on.`,
    format: 'End with exactly one line: ANSWER: {"direct": ["<name>", ...]} (package names, any order)',
    truth: (ctx) => {
      const h = helpers(ctx);
      const account = maxBy([...h.accountsOf(h.prodNames)], (p) => h.reach(p).size, byName)[0];
      return { params: { account }, answer: { direct: h.directThrough((k) => ctx.maintainers[h.name.get(k)!]?.includes(account) ?? false) } as never };
    },
  },
  {
    id: "q4",
    ask: (p) => `If the npm account \`${p.account}\` were taken over, how many production packages would run code it can publish? A package counts if \`${p.account}\` can publish it or anything it depends on.`,
    format: 'End with exactly one line: ANSWER: {"packages": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const people = [...h.accountsOf(h.prodNames)].sort(byName);
      // The second-widest account, so q4 does not repeat q2's account.
      const ranked = people.map((p) => ({ p, n: h.reach(p).size })).sort((a, b) => b.n - a.n || byName(a.p, b.p));
      const { p: account, n } = ranked[Math.min(1, ranked.length - 1)];
      return { params: { account }, answer: { packages: n } };
    },
  },
  {
    id: "q5",
    ask: () => "Which direct production dependency brings in the most npm accounts that no other direct production dependency brings in, and how many such accounts? An account is brought in by a dependency if it can publish that dependency or anything it depends on.",
    format: 'End with exactly one line: ANSWER: {"dependency": "<name>", "accounts": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const sets = new Map(h.direct.map((d) => [h.name.get(d)!, h.accountsOf(h.namesOf(h.closures.get(d)!))]));
      const only = (d: string) => [...sets.get(d)!].filter((a) => ![...sets].some(([o, s]) => o !== d && s.has(a))).length;
      const top = maxBy([...sets.keys()], only, byName);
      return { params: {}, answer: { dependency: top[0], accounts: only(top[0]) }, accept: top.map((dependency) => ({ dependency, accounts: only(dependency) })) };
    },
  },
  {
    id: "q6",
    ask: (p) => `If the package \`${p.package}\` were compromised, how many other production packages would run its code (they depend on it directly or through any chain)? Do not count \`${p.package}\` itself.`,
    format: 'End with exactly one line: ANSWER: {"packages": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const count = (n: string) => [...h.dependents(n)].filter((x) => x !== n).length;
      const pkg = maxBy([...h.prodNames], count, byName)[0];
      return { params: { package: pkg }, answer: { packages: count(pkg) } };
    },
  },
  {
    id: "q7",
    ask: (p) => `Through which of the project's direct production dependencies does the package \`${p.package}\` get installed? List every direct production dependency that is \`${p.package}\` or depends on it through any chain.`,
    format: 'End with exactly one line: ANSWER: {"direct": ["<name>", ...]} (package names, any order)',
    truth: (ctx) => {
      const h = helpers(ctx);
      // A package a few levels down that several direct dependencies share.
      const candidates = [...h.prodNames].filter((n) => !h.direct.some((d) => h.name.get(d) === n));
      const through = (n: string) => h.directThrough((k) => h.name.get(k) === n);
      const pkg = maxBy(candidates, (n) => Math.min(through(n).length, 6) * 1000 - h.dependents(n).size, byName)[0];
      return { params: { package: pkg }, answer: { direct: through(pkg) } as never };
    },
  },
  {
    id: "q8",
    ask: (p) => `What is the length of the shortest dependency chain from the project to the package \`${p.package}\`, counted in dependency links (a direct dependency is 1)?`,
    format: 'End with exactly one line: ANSWER: {"links": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const dist = new Map<string, number>();
      for (const [k, d] of h.depth) if (k !== ROOT_KEY) { const n = h.name.get(k)!; dist.set(n, Math.min(dist.get(n) ?? Infinity, d)); }
      const pkg = maxBy([...dist.keys()], (n) => dist.get(n)!, byName)[0];
      return { params: { package: pkg }, answer: { links: dist.get(pkg)! } };
    },
  },
  {
    id: "q9",
    ask: () => "How many production packages can exactly one npm account publish?",
    format: 'End with exactly one line: ANSWER: {"packages": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      return { params: {}, answer: { packages: [...h.prodNames].filter((n) => ctx.maintainers[n]?.length === 1).length } };
    },
  },
  {
    id: "q10",
    ask: (p) => `How many distinct npm accounts can publish code that runs as part of the direct dependency \`${p.package}\` in production, that is, can publish \`${p.package}\` or any production package it depends on?`,
    format: 'End with exactly one line: ANSWER: {"accounts": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const size = (d: string) => h.accountsOf(h.namesOf(h.closures.get(d)!)).size;
      const d = maxBy(h.direct, size, (a, b) => byName(h.name.get(a)!, h.name.get(b)!))[0];
      return { params: { package: h.name.get(d)! }, answer: { accounts: size(d) } };
    },
  },
];

export function preamble(r: Repo, setup: "graph" | "baseline"): string {
  const common = [
    `Project: the npm project ${r.repo} at commit ${r.sha.slice(0, 12)}.`,
    "",
    "Definitions for this question:",
    '- Production packages: the packages in package-lock.json that npm marks neither "dev": true nor "devOptional": true, for Linux x64 with glibc (leave out optional packages whose os, cpu or libc exclude that platform), not counting the project itself. Count packages by name: several installed versions of one name count once.',
    "- Direct production dependencies: the project's dependencies, optionalDependencies and peerDependencies in package.json, not devDependencies.",
    "- An npm account can publish a package if it is listed in `npm view <name> maintainers` (the maintainers of the latest release).",
    "- \"Depends on\" includes indirect dependencies through any chain of production packages; dev packages are never part of a chain.",
    "",
  ];
  const data =
    setup === "graph"
      ? "Data: a graph database of this lockfile and npm's maintainer lists, through the tools get_schema and read_cypher (read-only Cypher). It holds only Linux x64 packages; Package.dev is true for packages the lockfile marks dev or devOptional; the project is the Package with key '<root>'. Use only these tools."
      : "Data: package.json and package-lock.json in the current folder, and the npm registry through the npm CLI (for example `npm view <name> maintainers --json`) or https://registry.npmjs.org with curl.";
  return [...common, data].join("\n");
}
