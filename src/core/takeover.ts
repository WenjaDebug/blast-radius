// "What if this account were taken over today?", played out as writes in an
// explicit Relate transaction and then rolled back.
//
// The attacker publishes a new patch release of every package the account can
// publish (the newest version you have, plus one patch). Inside the
// transaction those releases become (:Package {malicious: true}) nodes,
// PUBLISHED by the account, and every request in your graph whose version
// range accepts one gets a DEPENDS_ON edge to it: what a fresh install, an
// update or a new lockfile would pick. Ordinary Cypher then answers what runs
// the attacker's code, and through which chain. The rollback leaves the store
// exactly as it was, which the result checks by counting before and after.
//
// One step is not Cypher: whether a range accepts a version (semver).
import semver from "semver";
import { ROOT_KEY } from "./lockfile";
import { QUERIES, type GraphDb } from "./graphdb";

export interface Transactional { begin(): void; rollback(): void }

export interface Takeover {
  accounts: string[]; // the ones the graph knows
  unknown: string[]; // asked for, but they publish nothing here
  releases: Array<{ name: string; version: string }>; // the attacker's new versions, one per release line
  // In production after a fresh install: packages replaced by a new version,
  // packages that depend on one, the direct dependencies it comes through.
  production: { replaced: number; dependents: number; direct: string[]; chains: string[][] };
  installTime: number; // of the new versions, how many a fresh install with dev tools pulls in (install scripts run on laptops and CI)
  locked: number; // installed from your lockfile with `npm ci`: none, by construction
  before: { nodes: number; relationships: number };
  after: { nodes: number; relationships: number };
}

const PROD = "e.kind <> 'dev'";
export const TAKEOVER = {
  counts: `
    MATCH (n) WITH count(n) AS nodes
    OPTIONAL MATCH ()-[r]->() RETURN nodes, count(r) AS relationships`,
  mark: `
    MATCH (a:Person) WHERE a.name IN $accounts
    SET a.takenOver = true
    RETURN collect(a.name) AS found`,
  targets: `
    MATCH (:Person {takenOver: true})-[:MAINTAINS]->(p:Package)
    WHERE NOT coalesce(p.bundled, false) AND NOT coalesce(p.workspace, false)
    RETURN p.name AS name, collect(DISTINCT p.version) AS versions`,
  publish: `
    UNWIND $releases AS b
    CREATE (:Package {key: b.name + '@' + b.version, name: b.name, version: b.version, malicious: true, dev: false})`,
  publishedBy: `
    MATCH (a:Person {takenOver: true})-[:MAINTAINS]->(p:Package)
    MATCH (v:Package {malicious: true, name: p.name})
    MERGE (a)-[:PUBLISHED]->(v)`,
  accept: `
    UNWIND $edges AS e
    MATCH (a:Package {key: e.from}), (v:Package {key: e.to})
    CREATE (a)-[:DEPENDS_ON {range: e.range, kind: e.kind, fresh: true}]->(v)`,
  // The production edges as their own relationship type, written inside the
  // transaction like everything else. A filter inside a path pattern
  // (-[e:DEPENDS_ON WHERE e.kind <> 'dev']->+) keeps Relate off its fast
  // reachability search: on Cal.com it ran for minutes; this way, milliseconds.
  productionView: `
    MATCH (a:Package)-[e:DEPENDS_ON]->(b:Package) WHERE ${PROD}
    CREATE (a)-[:PROD_DEPENDS_ON]->(b)`,
  // In production: the new versions a production chain reaches (they replace
  // the ones you run) and the production packages that depend on them.
  replaced: `
    MATCH (v:Package {malicious: true})
    MATCH ANY SHORTEST (:Package {key: '${ROOT_KEY}'})-[:PROD_DEPENDS_ON]->+(v)
    RETURN collect(DISTINCT v.name) AS names`,
  // A package a new version replaces is counted once, as replaced.
  dependents: `
    MATCH (v:Package {malicious: true})
    MATCH ANY SHORTEST (x:Package)-[:PROD_DEPENDS_ON]->+(v)
    WHERE NOT x.dev AND NOT coalesce(x.malicious, false) AND NOT x.name IN $replaced
      AND x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
    RETURN count(DISTINCT x) AS n`,
  // From the new versions up (one search per release, not one per direct dependency).
  direct: `
    MATCH (v:Package {malicious: true})
    MATCH ANY SHORTEST (x:Package)-[:PROD_DEPENDS_ON]->*(v)
    WITH DISTINCT x
    MATCH (:Package {key: '${ROOT_KEY}'})-[:PROD_DEPENDS_ON]->(x)
    RETURN collect(DISTINCT x.name) AS direct`,
  chains: `
    MATCH (v:Package {malicious: true})
    MATCH p = ANY SHORTEST (:Package {key: '${ROOT_KEY}'})-[:PROD_DEPENDS_ON]->+(v)
    RETURN [n IN nodes(p)[1..] | n.name + CASE WHEN n.malicious THEN '@' + n.version + ' (new)' ELSE '' END] AS chain
    ORDER BY size(chain), chain LIMIT $limit`,
  installTime: `
    MATCH (v:Package {malicious: true})
    MATCH ANY SHORTEST (:Package {key: '${ROOT_KEY}'})-[:DEPENDS_ON]->+(v)
    RETURN count(DISTINCT v) AS n`,
  locked: `
    MATCH (:Package)-[e:DEPENDS_ON]->(:Package {malicious: true}) WHERE NOT coalesce(e.fresh, false)
    RETURN count(e) AS n`,
};

export function simulateTakeover(db: GraphDb, tx: Transactional, accounts: string[], chainLimit = 5): Takeover {
  const one = <T>(q: string, p: Record<string, unknown> = {}) => db.run<T>(q, p)[0];
  const before = one<{ nodes: number; relationships: number }>(TAKEOVER.counts);
  tx.begin();
  let result: Takeover;
  try {
    const found = one<{ found: string[] }>(TAKEOVER.mark, { accounts })?.found ?? [];
    // One new patch release per release line you have (the newest 1.x and
    // the newest 2.x of a package both get one; 0.x lines go by minor).
    const releases = db.run<{ name: string; versions: string[] }>(TAKEOVER.targets).flatMap(({ name, versions }) => {
      const lines = new Map<string, string>();
      for (const v of versions.filter((x) => semver.valid(x) && !semver.prerelease(x))) {
        const line = semver.major(v) === 0 ? `0.${semver.minor(v)}` : String(semver.major(v));
        if (!lines.has(line) || semver.gt(v, lines.get(line)!)) lines.set(line, v);
      }
      return [...lines.values()].map((v) => ({ name, version: semver.inc(v, "patch")! }));
    });
    if (releases.length) {
      db.run(TAKEOVER.publish, { releases });
      db.run(TAKEOVER.publishedBy);
      const bad = new Map<string, string[]>();
      for (const r of releases) bad.set(r.name, [...(bad.get(r.name) ?? []), r.version]);
      // A fresh install takes the highest new release the range accepts.
      const edges = db
        .run<{ from: string; to: string; name: string; range: string; kind: string }>(QUERIES.requestsFor, { names: [...bad.keys()] })
        .flatMap((r) => {
          const pick = semver.validRange(r.range) ? semver.maxSatisfying(bad.get(r.name)!, r.range) : null;
          return pick ? [{ from: r.from, to: `${r.name}@${pick}`, range: r.range, kind: r.kind ?? "prod" }] : [];
        });
      // Several installed versions of a name can ask for the same thing; one edge per pair.
      const unique = [...new Map(edges.map((e) => [e.from + "\u0000" + e.to, e])).values()];
      if (unique.length) db.run(TAKEOVER.accept, { edges: unique });
    }
    db.run(TAKEOVER.productionView);
    const replaced = one<{ names: string[] }>(TAKEOVER.replaced)?.names ?? [];
    result = {
      accounts: found,
      unknown: accounts.filter((a) => !found.includes(a)),
      releases,
      production: {
        replaced: replaced.length,
        dependents: one<{ n: number }>(TAKEOVER.dependents, { replaced })?.n ?? 0,
        direct: (one<{ direct: string[] }>(TAKEOVER.direct)?.direct ?? []).sort(),
        chains: db.run<{ chain: string[] }>(TAKEOVER.chains, { limit: chainLimit }).map((r) => r.chain),
      },
      installTime: one<{ n: number }>(TAKEOVER.installTime)?.n ?? 0,
      locked: one<{ n: number }>(TAKEOVER.locked)?.n ?? 0,
      before,
      after: before,
    };
  } finally {
    tx.rollback();
  }
  // Nothing of it is left: count again after the rollback.
  return { ...result, after: one<{ nodes: number; relationships: number }>(TAKEOVER.counts) };
}
