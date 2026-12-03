// Set C of the agent evaluation: questions about chains, single points and
// removals, asked of three setups that hold the same rows (see README.md).
// The truth is computed here from the edge list in plain TypeScript, without
// Relate. Committed with truth-c.json before any run of set C.
export interface Rows {
  packages: string[]; // name@version, every package the project reaches
  edges: Array<[from: string, to: string]>; // '<root>' is the project
  maintainers: Array<[account: string, pkg: string]>;
}
export type Answer = { [k: string]: number | string | string[] };
export interface Truth { params: Record<string, string>; answer: Answer; accept?: Answer[] }
export interface QuestionC { id: string; ask: (p: Record<string, string>) => string; format: string; truth: (h: Helpers) => Truth }

export const ROOT = "<root>";

export function helpers(rows: Rows) {
  const next = new Map<string, string[]>();
  for (const [a, b] of rows.edges) next.set(a, [...(next.get(a) ?? []), b]);
  const direct = [...new Set(next.get(ROOT) ?? [])];
  // Distance of every package still reached when `skip` is taken out.
  const walk = (skip: Set<string> = new Set()) => {
    const dist = new Map<string, number>([[ROOT, 0]]);
    const queue = [ROOT];
    while (queue.length) {
      const k = queue.shift()!;
      for (const n of next.get(k) ?? []) {
        if (dist.has(n) || skip.has(n)) continue;
        dist.set(n, dist.get(k)! + 1);
        queue.push(n);
      }
    }
    dist.delete(ROOT);
    return dist;
  };
  const today = walk();
  const owns = new Map<string, string[]>();
  for (const [account, pkg] of rows.maintainers) owns.set(account, [...(owns.get(account) ?? []), pkg]);
  const accounts = [...owns.keys()].sort();
  const memo = new Map<string, string[]>();
  // Accounts with no package left once `skip` is removed.
  const cutOff = (skip: string[]) => {
    const id = [...skip].sort().join("\n");
    if (!memo.has(id)) {
      const still = walk(new Set(skip));
      memo.set(id, accounts.filter((a) => owns.get(a)!.every((k) => !still.has(k))));
    }
    return memo.get(id)!;
  };
  // Shortest chains from the project to `target`, counted.
  const chainsTo = (target: string) => {
    const ways = new Map<string, number>([[ROOT, 1]]);
    const order = [ROOT, ...[...today.keys()].sort((a, b) => today.get(a)! - today.get(b)!)];
    const dist = (k: string) => (k === ROOT ? 0 : today.get(k)!);
    for (const k of order) for (const n of next.get(k) ?? []) if (dist(n) === dist(k) + 1) ways.set(n, (ways.get(n) ?? 0) + (ways.get(k) ?? 0));
    return ways.get(target) ?? 0;
  };
  return { rows, next, direct, walk, today, owns, accounts, cutOff, chainsTo };
}
export type Helpers = ReturnType<typeof helpers>;

const byName = (a: string, b: string) => a.localeCompare(b);
const best = <T>(xs: T[], score: (x: T) => number, tie: (a: T, b: T) => number) => {
  const top = Math.max(...xs.map(score));
  return xs.filter((x) => score(x) === top).sort(tie);
};

export const QUESTIONS_C: QuestionC[] = [
  {
    id: "c1",
    ask: () => "Which single package, if removed, cuts off the most accounts, and how many accounts?",
    format: 'End with exactly one line: ANSWER: {"package": "<name@version>", "accounts": <number>}',
    truth: (h) => {
      const top = best(h.rows.packages, (k) => h.cutOff([k]).length, byName);
      return { params: {}, answer: { package: top[0], accounts: h.cutOff([top[0]]).length }, accept: top.map((k) => ({ package: k, accounts: h.cutOff([k]).length })) };
    },
  },
  {
    id: "c2",
    ask: () => "Leave the project's direct dependencies aside (the packages at chain length 1). Which other package, if removed, cuts off the most accounts, and how many accounts?",
    format: 'End with exactly one line: ANSWER: {"package": "<name@version>", "accounts": <number>}',
    truth: (h) => {
      const top = best(h.rows.packages.filter((k) => !h.direct.includes(k)), (k) => h.cutOff([k]).length, byName);
      return { params: {}, answer: { package: top[0], accounts: h.cutOff([top[0]]).length }, accept: top.map((k) => ({ package: k, accounts: h.cutOff([k]).length })) };
    },
  },
  {
    id: "c3",
    ask: (p) => `The account \`${p.account}\` can publish ${p.count} of the packages. Which single packages would cut \`${p.account}\` off if removed, each on its own?`,
    format: 'End with exactly one line: ANSWER: {"packages": ["<name@version>", ...]} (any order; [] if there is none)',
    truth: (h) => {
      // An account with at least three packages and the most such gatekeepers.
      const gate = (a: string) => h.rows.packages.filter((k) => h.cutOff([k]).includes(a));
      const pool = h.accounts.filter((a) => h.owns.get(a)!.length >= 3);
      const account = best(pool, (a) => gate(a).length, byName)[0];
      return { params: { account, count: String(h.owns.get(account)!.length) }, answer: { packages: gate(account).sort() } };
    },
  },
  {
    id: "c4",
    ask: (p) => `How long is the shortest chain from the project to a package the account \`${p.account}\` can publish, and how many different chains of exactly that length end at a package \`${p.account}\` can publish?`,
    format: 'End with exactly one line: ANSWER: {"links": <number>, "chains": <number>}',
    truth: (h) => {
      const of = (a: string) => {
        const links = Math.min(...h.owns.get(a)!.map((k) => h.today.get(k)!));
        const chains = h.owns.get(a)!.filter((k) => h.today.get(k) === links).reduce((s, k) => s + h.chainsTo(k), 0);
        return { links, chains };
      };
      // Not at length 1 (that is a lookup), and the most equally short chains.
      const pool = h.accounts.filter((a) => of(a).links >= 3);
      const account = best(pool.length ? pool : h.accounts.filter((a) => of(a).links >= 2), (a) => of(a).chains, byName)[0];
      return { params: { account }, answer: of(account) };
    },
  },
  {
    id: "c5",
    ask: (p) => `Remove the direct dependency \`${p.package}\`. How long is the shortest chain from the project to a package the account \`${p.account}\` can publish then? Answer 0 if \`${p.account}\` is cut off.`,
    format: 'End with exactly one line: ANSWER: {"links": <number>}',
    truth: (h) => {
      // The direct dependency that cuts off the most accounts (the next one if
      // nobody gets a longer way round), and the account whose shortest chain
      // grows the most while it still has one.
      const near = (a: string, d: Map<string, number>) => Math.min(...h.owns.get(a)!.map((k) => d.get(k) ?? Infinity));
      const ranked = [...h.direct].sort((x, y) => h.cutOff([y]).length - h.cutOff([x]).length || byName(x, y));
      let pkg = "", account = "", after = h.today;
      for (const k of ranked) {
        after = h.walk(new Set([k]));
        const pool = h.accounts.filter((a) => Number.isFinite(near(a, after)) && near(a, after) > near(a, h.today));
        if (!pool.length) continue;
        pkg = k;
        account = best(pool, (a) => near(a, after) - near(a, h.today), byName)[0];
        break;
      }
      return { params: { package: pkg, account }, answer: { links: near(account, after) } };
    },
  },
  {
    id: "c6",
    ask: (p) => `Remove these three packages together: \`${p.a}\`, \`${p.b}\` and \`${p.c}\`. How many packages remain, and how many accounts can still publish at least one remaining package?`,
    format: 'End with exactly one line: ANSWER: {"packages": <number>, "accounts": <number>}',
    truth: (h) => {
      // The three packages that each cut off the most accounts on their own,
      // none of them only reachable through another of the three.
      const ranked = [...h.rows.packages].sort((x, y) => h.cutOff([y]).length - h.cutOff([x]).length || byName(x, y));
      const picked: string[] = [];
      for (const k of ranked) {
        if (picked.length === 3) break;
        if (picked.every((p) => h.walk(new Set([p])).has(k) && h.walk(new Set([k])).has(p))) picked.push(k);
      }
      const still = h.walk(new Set(picked));
      return { params: { a: picked[0], b: picked[1], c: picked[2] }, answer: { packages: still.size, accounts: h.accounts.length - h.cutOff(picked).length } };
    },
  },
];

export type Setup = "tools" | "graph" | "files" | "shell";

// `full` (set D): every package of the lockfile, development tools included.
export function preamble(repo: { repo: string; sha: string }, rows: Rows, setup: Setup, full = false): string {
  const data = {
    tools:
      "Data: a graph database of the project, through five tools. chokepoints, account_routes and without_packages answer questions about removals and chains directly; get_schema and read_cypher (read-only Cypher) are there for anything else. (:Package {key, name, version})-[:DEPENDS_ON]->(:Package), where key is name@version and the project is the Package with key '<root>'; (:Person {name})-[:MAINTAINS]->(:Package) means the account can publish the package. Use only these tools.",
    graph:
      "Data: a graph database through the tools get_schema and read_cypher (read-only Cypher). (:Package {key, name, version})-[:DEPENDS_ON]->(:Package), where key is name@version and the project is the Package with key '<root>'; (:Person {name})-[:MAINTAINS]->(:Package) means the account can publish the package. Use only these tools.",
    files:
      "Data: three CSV files in the current folder. packages.csv (key,name,version; key is name@version), dependencies.csv (from,to; one row per dependency link, the project is <root>) and maintainers.csv (account,package; the account can publish the package). You can read and search these files. You cannot run code.",
    shell:
      "Data: three CSV files in the current folder. packages.csv (key,name,version; key is name@version), dependencies.csv (from,to; one row per dependency link, the project is <root>) and maintainers.csv (account,package; the account can publish the package). You have a shell with Node.js and Python 3, and no network.",
  }[setup];
  return [
    `Project: the npm project ${repo.repo} at commit ${repo.sha.slice(0, 12)}: the ${rows.packages.length} packages it installs ${full ? "on Linux x64, development tools included" : "in production on Linux x64"}, the ${rows.edges.length} dependency links between them, and the npm accounts that can publish each package.`,
    "",
    "Terms:",
    "- A package is one installed version, written name@version. The project itself is <root> and is not a package.",
    "- A chain is a sequence of dependency links that starts at the project. Its length is its number of links: a direct dependency is at length 1.",
    "- Removing a package takes it out of the project, together with every package that then has no chain from the project left.",
    "- An account is cut off when no package it can publish remains.",
    "",
    data,
  ].join("\n");
}

// Set D asks the same six questions of the whole lockfile. One wording change,
// made before set D was built: set C's c3 let an agent test only the account's
// own packages.
export const QUESTIONS_D: QuestionC[] = QUESTIONS_C.map((q) => ({
  ...q,
  id: q.id.replace("c", "d"),
  ask: q.id === "c3" ? (p) => `The account \`${p.account}\` can publish ${p.count} of the packages. Which single packages (any package of the project, not only its own) would cut \`${p.account}\` off if removed, each on its own?` : q.ask,
}));
