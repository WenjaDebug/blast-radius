// Path questions the lists cannot answer: how an npm account reaches the
// project, which single package is the only way in for it, and what the
// project looks like without a package.
//
// "Without a package" is asked the way a graph database can ask it: the
// links into the package are taken out of the graph, the ordinary questions
// are asked again (one breadth-first walk from the project), and the links
// are put back. On a store file the whole thing also sits in an explicit
// transaction that is rolled back, so the file never changes; the browser
// build has no transactions, so there the put-back is the undo.
//
// The Relate features these queries rest on:
//   - path selectors: ANY SHORTEST (one chain per package; planned as a
//     frontier walk, 2 ms for 700 packages), ALL SHORTEST (every equally short
//     chain), SHORTEST k GROUPS (chains by length, shortest first);
//   - CALL (x) { ... } subqueries, per package or per account;
//   - explicit transactions with rollback (native client).
//
// Two forms that look simpler and were measured on Relate 1.5.0 before this
// one was chosen. A walk with the condition inside the pattern,
// `(root) ((a)-[:DEPENDS_ON]->(b) WHERE b <> x)+ (k)`, took 25 ms on a
// 511-package production graph but ran out of memory on the example's full
// graph (698 packages, 1,625 links, dev tools included). And
// `shortestPath((root)-[:DEPENDS_ON*]->(k)) WHERE none(n IN nodes(p) WHERE n = x)`
// did not finish in four minutes on 511 packages when no chain was left.
// Taking the links out keeps every question a plain frontier walk.
import { ROOT_KEY } from "./lockfile";
import type { GraphDb } from "./graphdb";

// For agents that write their own Cypher (the read_cypher tool description).
// Corrected after eval sets D and E: the first version recommended a node
// condition inside the repeated part, which is what runs out of memory on a
// full lockfile (32 of the 39 stopped queries of set D had that form).
export const PATH_TIPS =
  "Path tips for this engine. One chain per package: MATCH p = ANY SHORTEST (root)-[:DEPENDS_ON]->+(k). Every equally short chain: ALL SHORTEST; chains by length: SHORTEST 3 GROUPS. " +
  "Everything above a package (who depends on it): MATCH ANY SHORTEST (h)-[:DEPENDS_ON]->*(k) from the package's side, one walk. " +
  "Do not ask what is left without some packages in Cypher: a condition on the nodes inside the repeated part, ((a)-[:DEPENDS_ON]->(b) WHERE b <> x)+, works on a small production graph and runs out of memory on a full lockfile. Use the without_packages, chokepoints and account_routes tools for that; they take the links out, walk again and put them back. " +
  "Also avoid shortestPath(...) WHERE none(n IN nodes(p) ...) and -[:DEPENDS_ON*]-> without a selector: both try every chain. Do per-package work in CALL (x) { ... }.";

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
  // The links into some packages, kept so they can be put back, then removed.
  linksInto: `
    MATCH (a:Package)-[r:DEPENDS_ON]->(x:Package) WHERE x.key IN $keys
    RETURN a.key AS a, x.key AS x, properties(r) AS props`,
  cut: `
    MATCH (:Package)-[r:DEPENDS_ON]->(x:Package) WHERE x.key IN $keys
    DELETE r`,
  restore: `
    UNWIND $links AS l
    MATCH (a:Package {key: l.a}), (x:Package {key: l.x})
    CREATE (a)-[r:DEPENDS_ON]->(x)
    SET r = l.props`,
  // Every package a chain from the project reaches, and the accounts that can
  // publish at least one of them.
  reached: `
    MATCH (root:Package {key: '${ROOT_KEY}'})
    MATCH ANY SHORTEST (root)-[:DEPENDS_ON]->+(k:Package)
    WITH collect(DISTINCT k) AS ks
    CALL (ks) {
      UNWIND ks AS k
      MATCH (m:Person)-[:MAINTAINS]->(k)
      RETURN collect(DISTINCT m.name) AS accounts
    }
    RETURN [k IN ks | k.key] AS packages, size([k IN ks WHERE NOT coalesce(k.workspace, false)]) AS counted, accounts`,
  // For the ranking: how many accounts sit at or below each package, the most
  // its removal could take away.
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
  // Chains to one package by length: the three shortest lengths and how many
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
  // How many of the account's packages a chain from the project still reaches.
  stillReached: `
    MATCH (root:Package {key: '${ROOT_KEY}'})
    MATCH (:Person {name: $person})-[:MAINTAINS]->(k:Package)
    WHERE EXISTS { MATCH ANY SHORTEST (root)-[:DEPENDS_ON]->+(k) }
    RETURN count(DISTINCT k) AS still`,
  chain: `
    MATCH (root:Package {key: '${ROOT_KEY}'}), (t:Package {key: $key})
    MATCH p = ANY SHORTEST (root)-[:DEPENDS_ON]->+(t)
    RETURN [n IN nodes(p) | n.key] AS chain`,
} as const;

// A store that can undo: the native client. The browser build has none.
export interface Undo { begin(): void; rollback(): void }

interface Link { a: string; x: string; props: Record<string, unknown> }
interface Reached { packages: string[]; counted: number; accounts: string[] }

// Runs `ask` on the graph without the links into `keys`, then puts them back.
function apart<T>(g: GraphDb, keys: string[], ask: () => T): T {
  const links = g.run<Link>(ROUTE_QUERIES.linksInto, { keys });
  g.run(ROUTE_QUERIES.cut, { keys });
  try {
    return ask();
  } finally {
    if (links.length) g.run(ROUTE_QUERIES.restore, { links });
  }
}

// With a transaction when the store has them, so nothing of the above is
// ever committed.
function rolledBack<T>(tx: Undo | undefined, work: () => T): T {
  if (!tx) return work();
  tx.begin();
  try {
    return work();
  } finally {
    tx.rollback();
  }
}

const reached = (g: GraphDb): Reached => g.run<Reached>(ROUTE_QUERIES.reached)[0] ?? { packages: [], counted: 0, accounts: [] };

function compare(today: Reached, still: Reached, keys: string[]): Without {
  const left = new Set(still.packages);
  const kept = new Set(still.accounts);
  const gone = today.packages.filter((k) => !left.has(k));
  return {
    removed: gone.filter((k) => keys.includes(k)).sort(),
    packages: gone.filter((k) => !keys.includes(k)).sort(),
    accounts: today.accounts.filter((a) => !kept.has(a)).sort(),
    left: { packages: still.counted, accounts: still.accounts.length },
  };
}

export function without(g: GraphDb, keys: string[], tx?: Undo): Without {
  const today = reached(g);
  return rolledBack(tx, () => compare(today, apart(g, keys, () => reached(g)), keys));
}

// The packages whose removal takes the most accounts off the list, exactly.
// Candidates are tried in the order of how many accounts sit at or below them
// (an upper bound for what removing them can take away), and the search stops
// when that bound falls below the worst row kept.
export function chokepoints(g: GraphDb, limit = 10, tx?: Undo): Chokepoint[] {
  const candidates = g.run<{ key: string; name: string; direct: boolean; packages: number; accounts: number }>(ROUTE_QUERIES.below);
  const today = reached(g);
  const kept: Chokepoint[] = [];
  const order = (a: Chokepoint, b: Chokepoint) => b.accounts.length - a.accounts.length || b.packages - a.packages || a.key.localeCompare(b.key);
  return rolledBack(tx, () => {
    for (const c of candidates) {
      if (c.accounts === 0 || (kept.length >= limit && c.accounts < kept[kept.length - 1].accounts.length)) break;
      const w = compare(today, apart(g, [c.key], () => reached(g)), [c.key]);
      if (!w.accounts.length) continue;
      kept.push({ key: c.key, name: c.name, direct: c.direct, packages: w.packages.length + 1, accounts: w.accounts });
      kept.sort(order);
      if (kept.length > limit) kept.length = limit;
    }
    return kept;
  });
}

export function accountRoutes(g: GraphDb, person: string, tx?: Undo): AccountRoutes | null {
  const reach = g.run<{ key: string; chain: string[] }>(ROUTE_QUERIES.reach, { person });
  if (!reach.length) return null;
  const shortest = reach[0].chain;
  const groups = g.run<{ links: number; chains: number }>(ROUTE_QUERIES.groups, { key: reach[0].key });
  const through = g.run<{ direct: string; chain: string[] }>(ROUTE_QUERIES.through, { person });
  // A gatekeeper lies on every chain, so the candidates are the packages of
  // any single one; each is taken out and the account's packages are looked for.
  const gatekeepers = rolledBack(tx, () =>
    shortest.slice(1).filter((x) => apart(g, [x], () => g.run<{ still: number }>(ROUTE_QUERIES.stillReached, { person })[0]?.still ?? 0) === 0),
  );
  return { person, packages: reach.map((r) => r.key), shortest, groups, through, gatekeepers };
}

// The shortest chain to a package once some others are gone, or null.
export function detour(g: GraphDb, key: string, avoid: string[], tx?: Undo): string[] | null {
  if (avoid.includes(key)) return null;
  return rolledBack(tx, () => apart(g, avoid, () => g.run<{ chain: string[] }>(ROUTE_QUERIES.chain, { key })[0]?.chain ?? null));
}
