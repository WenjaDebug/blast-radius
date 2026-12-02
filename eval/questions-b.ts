// Set B of the agent evaluation: multi-hop questions, added after set A had
// run (see README.md). Committed with their truth before any run of set B.
// Same rules as set A: the truth is computed here in plain TypeScript from the
// lockfiles and the maintainer snapshots, without Relate.
import semver from "semver";
import { ROOT_KEY } from "../src/core/lockfile";
import { helpers, type Context, type Question, type Truth } from "./questions";

const byName = (a: string, b: string) => a.localeCompare(b);
const maxBy = <T>(xs: T[], score: (x: T) => number, tie: (a: T, b: T) => number) => {
  const best = Math.max(...xs.map(score));
  return xs.filter((x) => score(x) === best).sort(tie);
};

// Packages (keys) reachable from the project when every installed version of
// the names in `without` is taken out.
function reachableWithout(ctx: Context, without: Set<string>): Set<string> {
  const name = new Map(ctx.graph.packages.map((p) => [p.key, p.name]));
  const adj = new Map<string, string[]>();
  for (const [a, b] of ctx.graph.edges) adj.set(a, [...(adj.get(a) ?? []), b]);
  const seen = new Set([ROOT_KEY]);
  const todo = [ROOT_KEY];
  while (todo.length) {
    for (const n of adj.get(todo.pop()!) ?? []) {
      if (seen.has(n) || without.has(name.get(n)!)) continue;
      seen.add(n);
      todo.push(n);
    }
  }
  return seen;
}

export const QUESTIONS_B: Question[] = [
  {
    id: "b1",
    ask: (p) =>
      `Suppose a malicious version ${p.version} of \`${p.package}\` were published today. Which installed production packages declare a dependency on \`${p.package}\` with a version range that accepts ${p.version}, so that a fresh install without the lockfile would pick it up? Use the ranges as written in package-lock.json. Do not count the project's own package.json.`,
    format: 'End with exactly one line: ANSWER: {"dependents": ["<name>", ...]} (package names, any order)',
    truth: (ctx) => {
      const h = helpers(ctx);
      const incoming = new Map<string, Set<string>>();
      for (const [a, b] of ctx.graph.edges) if (a !== ROOT_KEY) incoming.set(h.name.get(b)!, (incoming.get(h.name.get(b)!) ?? new Set()).add(h.name.get(a)!));
      // The next patch release of an installed package, for a package whose
      // dependents disagree: some ranges accept it, some do not.
      const nextPatch = (n: string) => {
        const versions = ctx.graph.packages.filter((p) => p.name === n).map((p) => p.version).filter((v) => semver.valid(v));
        return versions.length ? semver.inc(semver.rsort(versions)[0], "patch")! : null;
      };
      const accepting = (n: string, version: string) => {
        const yes = new Set<string>(), no = new Set<string>();
        for (const [a, b, range] of ctx.graph.edges) {
          if (a === ROOT_KEY || h.name.get(b) !== n) continue;
          (semver.satisfies(version, range || "*") ? yes : no).add(h.name.get(a)!);
        }
        return { yes, no: [...no].filter((x) => !yes.has(x)) };
      };
      const candidates = [...incoming.keys()].filter((n) => incoming.get(n)!.size >= 3 && nextPatch(n));
      const score = (n: string) => { const r = accepting(n, nextPatch(n)!); return Math.min(r.no.length, 3) * 1000 + r.yes.size; };
      const pkg = maxBy(candidates, score, byName)[0];
      const version = nextPatch(pkg)!;
      const yes = accepting(pkg, version).yes;
      return { params: { package: pkg, version }, answer: { dependents: [...yes].sort() } as never };
    },
  },
  {
    id: "b2",
    ask: (p) => `Which production packages lie on every dependency chain from the project to \`${p.package}\`, so that removing any one of them would leave no chain to it? Do not count \`${p.package}\` itself.`,
    format: 'End with exactly one line: ANSWER: {"packages": ["<name>", ...]} (package names, any order; [] if there are none)',
    truth: (ctx) => {
      const h = helpers(ctx);
      const reached = (target: string, without: Set<string>) => [...reachableWithout(ctx, without)].some((k) => h.name.get(k) === target);
      const ancestors = (target: string) => [...h.dependents(target)].filter((n) => n !== target);
      const gate = (target: string) => ancestors(target).filter((c) => !reached(target, new Set([c]))).sort();
      // A package at least four links deep, with the most such gatekeepers.
      const dist = new Map<string, number>();
      for (const [k, d] of h.depth) if (k !== ROOT_KEY) dist.set(h.name.get(k)!, Math.min(dist.get(h.name.get(k)!) ?? Infinity, d));
      const deep = [...dist.keys()].filter((n) => dist.get(n)! >= 4).sort(byName);
      const scored = deep.map((n) => ({ n, g: gate(n) }));
      const best = maxBy(scored, (x) => Math.min(x.g.length, 5), (a, b) => byName(a.n, b.n))[0];
      return { params: { package: best.n }, answer: { packages: best.g } as never };
    },
  },
  {
    id: "b3",
    ask: (p) => `How many production packages would no longer be installed if the direct dependency \`${p.package}\` were removed, because every dependency chain to them passes through it? Do not count \`${p.package}\` itself.`,
    format: 'End with exactly one line: ANSWER: {"packages": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const d = maxBy(h.direct, (k) => h.closures.get(k)!.size, (a, b) => byName(h.name.get(a)!, h.name.get(b)!))[0];
      const dName = h.name.get(d)!;
      const still = h.namesOf(reachableWithout(ctx, new Set([dName])));
      // Only packages the project reaches at all can disappear. (Corrected
      // after the run: the first version also counted five lockfile entries
      // that no chain reaches, in Node-RED; see README.md.)
      const reached = h.namesOf(reachableWithout(ctx, new Set()));
      const gone = [...reached].filter((n) => n !== dName && h.prodNames.has(n) && !still.has(n));
      return { params: { package: dName }, answer: { packages: gone.length } };
    },
  },
  {
    id: "b4",
    ask: () => "Among the production packages that exactly one npm account can publish, which one do the most other production packages depend on (directly or through any chain), and how many?",
    format: 'End with exactly one line: ANSWER: {"package": "<name>", "packages": <number>}',
    truth: (ctx) => {
      const h = helpers(ctx);
      const single = [...h.prodNames].filter((n) => ctx.maintainers[n]?.length === 1);
      const count = (n: string) => [...h.dependents(n)].filter((x) => x !== n).length;
      const top = maxBy(single, count, byName);
      return { params: {}, answer: { package: top[0], packages: count(top[0]) }, accept: top.map((p) => ({ package: p, packages: count(p) })) };
    },
  },
];

// Questions across all three projects at once.
export interface CrossQuestion { id: string; ask: (p: Record<string, string>) => string; format: string; truth: (ctxs: Record<string, Context>) => Truth }

export const CROSS_B: CrossQuestion[] = [
  {
    id: "b5",
    ask: () => "How many distinct npm accounts can publish at least one production package in each of the three projects?",
    format: 'End with exactly one line: ANSWER: {"accounts": <number>}',
    truth: (ctxs) => {
      const sets = Object.values(ctxs).map((c) => { const h = helpers(c); return h.accountsOf(h.prodNames); });
      return { params: {}, answer: { accounts: [...sets[0]].filter((a) => sets.every((s) => s.has(a))).length } };
    },
  },
  {
    id: "b6",
    ask: (p) => `For the npm account \`${p.account}\`: in each of the three projects, how long is the shortest dependency chain from the project to a production package \`${p.account}\` can publish, in dependency links (a direct dependency is 1)?`,
    format: 'End with exactly one line: ANSWER: {"<project id>": <number>, ...} using the project ids given above',
    truth: (ctxs) => {
      const hs = Object.fromEntries(Object.entries(ctxs).map(([id, c]) => [id, { c, h: helpers(c) }]));
      const sets = Object.values(hs).map(({ h }) => h.accountsOf(h.prodNames));
      const everywhere = [...sets[0]].filter((a) => sets.every((s) => s.has(a)));
      const shortest = (id: string, account: string) => {
        const { c, h } = hs[id];
        return Math.min(...[...h.depth].filter(([k]) => k !== ROOT_KEY && c.maintainers[h.name.get(k)!]?.includes(account)).map(([, d]) => d));
      };
      const total = (a: string) => Object.keys(hs).reduce((s, id) => s + shortest(id, a), 0);
      // The account that sits deepest overall: its chains are the longest to find.
      const account = maxBy(everywhere, total, byName)[0];
      return { params: { account }, answer: Object.fromEntries(Object.keys(hs).map((id) => [id, shortest(id, account)])) };
    },
  },
];
