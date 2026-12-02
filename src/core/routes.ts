// Path questions the lists cannot answer: how an npm account reaches the
// project, which single package is the only way in for it, and what the
// project looks like without a package. All of it is Cypher on the same graph
// as graphdb.ts, and it runs in the browser build too, because nothing is
// written: a package is "removed" by walking only chains that avoid it.
//
// The Relate features these queries rest on:
//   - quantified path patterns with an inline WHERE, so one walk from the
//     project skips a set of packages: ((a)-[:DEPENDS_ON]->(b) WHERE NOT b.key IN $without)+
//     (measured: every package still reachable without sqlite3, 511 packages, 25 ms);
//   - path selectors: ANY SHORTEST (one chain), ALL SHORTEST (every equally
//     short chain), SHORTEST k GROUPS (chains by length, shortest first);
//   - CALL (x) { ... } subqueries to do that once per package or account.
//
// One trap, measured on Relate 1.5.0: the older form
// `shortestPath((root)-[:DEPENDS_ON*]->(k)) WHERE none(n IN nodes(p) WHERE n = x)`
// gives the same answers on 177 packages but did not finish in four minutes on
// 511, because a search that finds nothing tries every chain. The inline WHERE
// keeps the walk a breadth-first one.
import { ROOT_KEY } from "./lockfile";
import type { GraphDb } from "./graphdb";

// For agents that write their own Cypher (the read_cypher tool description).
export const PATH_TIPS =
  "Path tips for this engine. One chain per package: MATCH p = ANY SHORTEST (root)-[:DEPENDS_ON]->+(k). Every equally short chain: ALL SHORTEST. " +
  "To walk without some packages, put the condition inside the repeated part: MATCH (root) ((a)-[:DEPENDS_ON]->(b) WHERE NOT b.key IN ['x@1.0.0'])+ (k) RETURN DISTINCT k.key " +
  "(one breadth-first walk). Avoid shortestPath(...) WHERE none(n IN nodes(p) ...) and -[:DEPENDS_ON*]-> without a selector: both try every chain. Do per-package work in CALL (x) { ... }.";

// The project without some packages: what is no longer installed, and which
// accounts no longer hold a key (every package they can publish is gone).
export interface Without {
  removed: string[]; // the packages asked for that the project reaches today
  packages: string[]; // other packages that go with them: every chain to them ran through a removed one
  accounts: string[]; // accounts with no package left
  left: { packages: number; accounts: number };
}

// A package that is the only way in for some accounts: remove or replace it
// and they are off the list. `direct`: the project asks for it itself.
export interface Chokepoint { key: string; name: string; direct: boolean; packages: number; accounts: string[] }

export interface AccountRoutes {
  person: string;
  packages: string[]; // what the account can publish, of the packages the project reaches
  shortest: string[]; // one shortest chain from the project to one of them
  // Chains by length, shortest first (Relate's SHORTEST k GROUPS), to the nearest of its packages.
  groups: Array<{ links: number; chains: number }>;
  // The direct dependencies that bring the account in, with one chain each.
  through: Array<{ direct: string; chain: string[] }>;
  // Single packages every chain to every one of its packages runs through.
  // Empty: there is no one package to remove; `through` shows the separate ways in.
  gatekeepers: string[];
}

export const ROUTE_QUERIES = {
  // Everything the project still reaches when the chains may not pass through
  // $without, then what that takes away compared with today.
  without: `
    MATCH (root:Package {key: '${ROOT_KEY}'})
    CALL (root) {
      MATCH ANY SHORTEST (root)-[:DEPENDS_ON]->+(k:Package)
      RETURN collect(DISTINCT k) AS today
    }
    CALL (root) {
      MATCH (root) ((a)-[:DEPENDS_ON]->(b) WHERE NOT b.key IN $without)+ (k:Package)
      RETURN collect(DISTINCT k) AS still
    }
    WITH today, still, [k IN today WHERE NOT k IN still] AS gone
    CALL (today, still) {
      MATCH (m:Person)-[:MAINTAINS]->(k:Package) WHERE k IN today
      WITH m, count(CASE WHEN k IN still THEN 1 END) AS kept
      RETURN collect(CASE WHEN kept = 0 THEN m.name END) AS accounts, count(CASE WHEN kept > 0 THEN 1 END) AS accountsLeft
    }
    RETURN [k IN gone WHERE k.key IN $without | k.key] AS removed,
      [k IN gone WHERE NOT k.key IN $without | k.key] AS packages,
      accounts,
      size([k IN still WHERE NOT coalesce(k.workspace, false)]) AS packagesLeft,
      accountsLeft`,
  // For the ranking: how many accounts sit at or below each package, the most
  // its removal could take away. Leaves are answered by this alone.
  below: `
    MATCH (root:Package {key: '${ROOT_KEY}'})
    MATCH ANY SHORTEST (root)-[:DEPENDS_ON]->+(x:Package)
    WHERE NOT coalesce(x.workspace, false)
    WITH DISTINCT root, x
    CALL (x) {
      MATCH ANY SHORTEST (x)-[:DEPENDS_ON]->*(k:Package)
      OPTIONAL MATCH (m:Person)-[:MAINTAINS]->(k)
      RETURN count(DISTINCT k) AS packages, count(DISTINCT m) AS accounts
    }
    RETURN x.key AS key, x.name AS name, EXISTS { (root)-[:DEPENDS_ON]->(x) } AS direct, packages, accounts
    ORDER BY accounts DESC, packages DESC, key`,
  // What one account can publish here, nearest first, with a shortest chain.
  reach: `
    MATCH (root:Package {key: '${ROOT_KEY}'})
    MATCH (:Person {name: $person})-[:MAINTAINS]->(k:Package)
    MATCH p = ANY SHORTEST (root)-[:DEPENDS_ON]->+(k)
    RETURN k.key AS key, [n IN nodes(p) | n.key] AS chain
    ORDER BY length(p), key`,
  // Chains to one package by length: the two shortest lengths and how many
  // different chains each has.
  groups: `
    MATCH (root:Package {key: '${ROOT_KEY}'}), (k:Package {key: $key})
    MATCH p = SHORTEST 3 GROUPS (root)-[:DEPENDS_ON]->+(k)
    RETURN length(p) AS links, count(*) AS chains
    ORDER BY links`,
  // Each direct dependency that leads to a package of the account, with one
  // shortest chain from it.
  through: `
    MATCH (root:Package {key: '${ROOT_KEY}'})-[:DEPENDS_ON]->(d:Package)
    MATCH (m:Person {name: $person})
    WITH DISTINCT root, d, m
    CALL (d, m) {
      MATCH p = ANY SHORTEST (d)-[:DEPENDS_ON]->*(k:Package)
      WHERE EXISTS { (m)-[:MAINTAINS]->(k) }
      RETURN [n IN nodes(p) | n.key] AS chain
      ORDER BY length(p), chain
      LIMIT 1
    }
    RETURN d.key AS direct, chain
    ORDER BY size(chain), direct`,
  // Of the packages on one chain, those without which none of the account's
  // packages is reached any more. A gatekeeper lies on every chain, so the
  // candidates are the packages of any single one.
  gatekeepers: `
    MATCH (root:Package {key: '${ROOT_KEY}'})
    MATCH (:Person {name: $person})-[:MAINTAINS]->(k:Package)
    WITH root, collect(DISTINCT k) AS ks
    UNWIND $candidates AS c
    MATCH (x:Package {key: c})
    CALL (root, x, ks) {
      MATCH (root) ((a)-[:DEPENDS_ON]->(b) WHERE b <> x)+ (k:Package)
      WHERE k IN ks
      RETURN count(DISTINCT k) AS still
    }
    WITH x, still WHERE still = 0
    RETURN collect(x.key) AS gate`,
  // The shortest chain to a package that avoids some others, or no row.
  detour: `
    MATCH (root:Package {key: '${ROOT_KEY}'}), (t:Package {key: $key})
    MATCH p = ANY SHORTEST (root) ((a)-[:DEPENDS_ON]->(b) WHERE NOT b.key IN $without)+ (t)
    RETURN [n IN nodes(p) | n.key] AS chain`,
} as const;

interface WithoutRow { removed: string[]; packages: string[]; accounts: Array<string | null>; packagesLeft: number; accountsLeft: number }

export function without(g: GraphDb, keys: string[]): Without {
  const r = g.run<WithoutRow>(ROUTE_QUERIES.without, { without: keys })[0];
  return {
    removed: [...r.removed].sort(),
    packages: [...r.packages].sort(),
    accounts: r.accounts.filter((a): a is string => a !== null).sort(),
    left: { packages: r.packagesLeft, accounts: r.accountsLeft },
  };
}

// The packages whose removal takes the most accounts off the list, exactly.
// Candidates are tried in the order of how many accounts sit at or below them
// (an upper bound for what removing them can take away), and the search stops
// when that bound falls below the worst row kept: on the 511-package example
// that is 30 walks instead of 511.
export function chokepoints(g: GraphDb, limit = 10): Chokepoint[] {
  const candidates = g.run<{ key: string; name: string; direct: boolean; packages: number; accounts: number }>(ROUTE_QUERIES.below);
  const kept: Chokepoint[] = [];
  const order = (a: Chokepoint, b: Chokepoint) => b.accounts.length - a.accounts.length || b.packages - a.packages || a.key.localeCompare(b.key);
  for (const c of candidates) {
    if (kept.length >= limit && c.accounts < kept[kept.length - 1].accounts.length) break;
    if (c.accounts === 0) break;
    const w = without(g, [c.key]);
    if (!w.accounts.length) continue;
    kept.push({ key: c.key, name: c.name, direct: c.direct, packages: w.packages.length + 1, accounts: w.accounts });
    kept.sort(order);
    if (kept.length > limit) kept.length = limit;
  }
  return kept;
}

export function accountRoutes(g: GraphDb, person: string): AccountRoutes | null {
  const reach = g.run<{ key: string; chain: string[] }>(ROUTE_QUERIES.reach, { person });
  if (!reach.length) return null;
  const shortest = reach[0].chain;
  const groups = g.run<{ links: number; chains: number }>(ROUTE_QUERIES.groups, { key: reach[0].key });
  const through = g.run<{ direct: string; chain: string[] }>(ROUTE_QUERIES.through, { person });
  const gate = g.run<{ gate: string[] }>(ROUTE_QUERIES.gatekeepers, { person, candidates: shortest.slice(1) })[0]?.gate ?? [];
  return {
    person,
    packages: reach.map((r) => r.key),
    shortest,
    groups,
    through,
    // In chain order: the one nearest to the project first.
    gatekeepers: shortest.filter((k) => gate.includes(k)),
  };
}

export function detour(g: GraphDb, key: string, avoid: string[]): string[] | null {
  return g.run<{ chain: string[] }>(ROUTE_QUERIES.detour, { key, without: avoid })[0]?.chain ?? null;
}
