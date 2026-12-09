// Trust diff: what an update changes about who can ship code into the app.
// Both lockfiles go into one Relate graph. A Package, a DEPENDS_ON edge and a
// MAINTAINS edge carry `before` and `after` flags, and the accounts are shared
// Person nodes, so "which accounts are new" and "through which chain does each
// one reach the app" are both graph questions, answered in Cypher.
import { ROOT_KEY, type DependencyGraph } from "./lockfile";
import type { GraphDb, Maintainers } from "./graphdb";

export interface AddedAccount {
  person: string;
  packages: string[];
  reach: number; // packages that would run code this account can publish, after the update
  chain: string[]; // the shortest way in: direct dependency first, a package the account can publish last
}
export interface TrustDiff {
  before: { packages: number; people: number };
  after: { packages: number; people: number };
  added: AddedAccount[]; // can publish something after the update and nothing before
  removed: string[];
  newSingle: Array<{ name: string; account: string }>; // newly installed packages only one account can publish
  // What changed below the accounts, by package name: an update that only moves
  // versions changes no account, and the page should say so rather than look empty.
  packages: { added: number; removed: number; changed: number };
}

const COUNTED = `k.key <> '${ROOT_KEY}' AND NOT coalesce(k.workspace, false)`;

export const DIFF_QUERIES = {
  sides: `
    UNWIND ['before', 'after'] AS side
    CALL (side) {
      MATCH (k:Package) WHERE k[side] AND ${COUNTED}
      RETURN count(k) AS packages
    }
    CALL (side) {
      MATCH (p:Person) WHERE EXISTS { MATCH (p)-[m:MAINTAINS]->() WHERE m[side] }
      RETURN count(p) AS people
    }
    RETURN side, packages, people`,
  // Accounts that can publish something after the update and nothing before,
  // each with its reach and the shortest chain from the project to its code.
  added: `
    MATCH (p:Person)-[:MAINTAINS {after: true}]->(k:Package)
    WITH p, collect(DISTINCT k.name) AS packages
    WHERE NOT EXISTS { (p)-[:MAINTAINS {before: true}]->(:Package) }
    CALL (p) {
      MATCH path = ANY SHORTEST (:Package {key: '${ROOT_KEY}'})-[:DEPENDS_ON {after: true}]->+(:Package)<-[:MAINTAINS {after: true}]-(p)
      RETURN [n IN nodes(path) WHERE n:Package AND n.key <> '${ROOT_KEY}' AND NOT coalesce(n.workspace, false) | n.name] AS chain
      ORDER BY length(path) LIMIT 1
    }
    CALL (p) {
      MATCH (p)-[:MAINTAINS {after: true}]->(k:Package)
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON {after: true}]->*(k)
      WHERE x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(DISTINCT x) AS reach
    }
    RETURN p.name AS person, packages, reach, chain
    ORDER BY reach DESC, person`,
  removed: `
    MATCH (p:Person)
    WHERE EXISTS { (p)-[:MAINTAINS {before: true}]->(:Package) }
      AND NOT EXISTS { (p)-[:MAINTAINS {after: true}]->(:Package) }
    RETURN p.name AS person ORDER BY person`,
  newSingle: `
    MATCH (k:Package {after: true})<-[:MAINTAINS {after: true}]-(p:Person)
    WHERE NOT EXISTS { MATCH (o:Package {before: true}) WHERE o.name = k.name }
    WITH k, collect(DISTINCT p.name) AS accounts
    WHERE size(accounts) = 1
    RETURN DISTINCT k.name AS name, accounts[0] AS account
    ORDER BY name`,
  // Per package name: installed only after (added), only before (removed), or
  // on both sides with a different set of versions (changed).
  packages: `
    MATCH (k:Package) WHERE ${COUNTED}
    WITH k.name AS name,
         collect(CASE WHEN k.before THEN k.version END) AS was,
         collect(CASE WHEN k.after THEN k.version END) AS now
    RETURN sum(CASE WHEN size(was) = 0 THEN 1 ELSE 0 END) AS added,
           sum(CASE WHEN size(now) = 0 THEN 1 ELSE 0 END) AS removed,
           sum(CASE WHEN size(was) > 0 AND size(now) > 0 AND (any(v IN now WHERE NOT v IN was) OR any(v IN was WHERE NOT v IN now)) THEN 1 ELSE 0 END) AS changed`,
};

// The package changes in words: "12 packages moved to another version, 3 are
// new and 1 is gone", or null when both install the same.
export function packageChanges(p: TrustDiff["packages"]): string | null {
  const n = (x: number, one: string, many: string) => `${x.toLocaleString("en")} ${x === 1 ? one : many}`;
  const parts = [
    p.changed ? n(p.changed, "package moved to another version", "packages moved to another version") : "",
    p.added ? n(p.added, p.changed ? "is new" : "package is new", p.changed ? "are new" : "packages are new") : "",
    p.removed ? n(p.removed, p.changed || p.added ? "is gone" : "package is gone", p.changed || p.added ? "are gone" : "packages are gone") : "",
  ].filter(Boolean);
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

// The line for an update that adds and removes no account, so it does not read
// as "nothing changed" when versions did.
export function sameAccounts(p: TrustDiff["packages"]): string {
  const moved = packageChanges(p);
  if (!moved) return "Both lockfiles install the same packages.";
  const line = moved[0].toUpperCase() + moved.slice(1);
  return p.changed || p.added ? `${line}, and every account behind them could already publish code here.` : `${line}.`;
}

// Loads both lockfiles into one graph (replacing what it held).
export function loadDiff(g: GraphDb, before: DependencyGraph, after: DependencyGraph, mBefore: Maintainers, mAfter: Maintainers): void {
  g.run("MATCH (n) DETACH DELETE n");
  g.run("CREATE INDEX package_key IF NOT EXISTS FOR (p:Package) ON (p.key)");
  g.run("CREATE INDEX person_name IF NOT EXISTS FOR (m:Person) ON (m.name)");

  const packages = new Map<string, { key: string; name: string; version: string; workspace: boolean; before: boolean; after: boolean }>();
  for (const [side, graph] of [["before", before], ["after", after]] as const) {
    for (const p of graph.packages) {
      const row = packages.get(p.key) ?? { key: p.key, name: p.name, version: p.version, workspace: !!p.workspace, before: false, after: false };
      row[side] = true;
      packages.set(p.key, row);
    }
  }
  g.run(
    "UNWIND $rows AS r CREATE (:Package {key: r.key, name: r.name, version: r.version, workspace: r.workspace, before: r.before, after: r.after})",
    { rows: [...packages.values()] },
  );

  const flags = <T>(pairs: Array<[side: "before" | "after", items: Iterable<[string, T]>]>) => {
    const out = new Map<string, { item: T; before: boolean; after: boolean }>();
    for (const [side, items] of pairs) {
      for (const [id, item] of items) {
        const row = out.get(id) ?? { item, before: false, after: false };
        row[side] = true;
        out.set(id, row);
      }
    }
    return [...out.values()];
  };

  const edges = flags<[string, string]>([
    ["before", before.edges.map(([a, b]) => [`${a}\n${b}`, [a, b]] as [string, [string, string]])],
    ["after", after.edges.map(([a, b]) => [`${a}\n${b}`, [a, b]] as [string, [string, string]])],
  ]);
  g.run(
    "UNWIND $rows AS r MATCH (a:Package {key: r.a}), (b:Package {key: r.b}) CREATE (a)-[:DEPENDS_ON {before: r.before, after: r.after}]->(b)",
    { rows: edges.map((e) => ({ a: e.item[0], b: e.item[1], before: e.before, after: e.after })) },
  );

  const owns = (m: Maintainers, graph: DependencyGraph) =>
    // A bundled package's accounts cannot reach the project (see PackageNode.bundled).
    graph.packages.filter((p) => !p.bundled).flatMap((p) => (m[p.key]?.maintainers ?? []).map((person) => [`${person}\n${p.key}`, [person, p.key]] as [string, [string, string]]));
  const maintains = flags<[string, string]>([["before", owns(mBefore, before)], ["after", owns(mAfter, after)]]);
  if (maintains.length) {
    g.run(
      "UNWIND $rows AS r MATCH (k:Package {key: r.key}) MERGE (m:Person {name: r.person}) CREATE (m)-[:MAINTAINS {before: r.before, after: r.after}]->(k)",
      { rows: maintains.map((e) => ({ person: e.item[0], key: e.item[1], before: e.before, after: e.after })) },
    );
  }
}

// Reads the diff from a graph built by loadDiff.
export function trustDiff(g: GraphDb): TrustDiff {
  const sides = Object.fromEntries(
    g.run<{ side: string; packages: number; people: number }>(DIFF_QUERIES.sides).map((r) => [r.side, { packages: r.packages, people: r.people }]),
  );
  return {
    before: sides.before,
    after: sides.after,
    added: g.run<AddedAccount>(DIFF_QUERIES.added).map((a) => ({ ...a, packages: [...a.packages].sort() })),
    removed: g.run<{ person: string }>(DIFF_QUERIES.removed).map((r) => r.person),
    newSingle: g.run<{ name: string; account: string }>(DIFF_QUERIES.newSingle),
    packages: g.run<{ added: number; removed: number; changed: number }>(DIFF_QUERIES.packages)[0] ?? { added: 0, removed: 0, changed: 0 },
  };
}
