// All questions the app asks are Cypher queries against one Relate database.
// This module only needs something with Relate's `execute(query, paramsJson)`,
// so the same code runs in the browser worker and in Node tests.
//
// Graph model:
//   (:Package {key, name, version, license, dev})-[:DEPENDS_ON]->(:Package)
//   (:Person {name})-[:MAINTAINS]->(:Package)    can publish the next version
//                                                 (none for bundled packages: see BUNDLES)
//   (:Package)-[:BUNDLES]->(:Package {bundled})  ships it inside its own tarball, so only
//                                                 the bundler's accounts can change that copy
//   (:Person {name})-[:PUBLISHED]->(:Package)    uploaded the installed version
//   Package.provenance / Package.trusted         how the installed version was published
//   The project itself is the Package with key '<root>'.
//
// Performance rule (measured on a 1,328-package lockfile): always anchor a
// variable-length pattern on one node, or wrap it in CALL (x) { ... }.
// An unanchored `(a)-[:DEPENDS_ON*]->(b)` over many targets enumerates every
// path and does not finish. `ANY SHORTEST` keeps one path per pair.

import semver from "semver";
import { ROOT_KEY, type DependencyGraph } from "./lockfile";
import type { Releases } from "./npmMeta";

export interface RelateLike {
  execute(query: string, paramsJson?: string | null): string;
}

export interface Maintainers {
  // name@version -> npm usernames that can publish the package
  [packageKey: string]: { maintainers: string[]; license?: string };
}

export class QueryError extends Error {
  readonly query: string;
  constructor(message: string, query: string) {
    super(message);
    this.query = query;
  }
}

export interface BlastResult {
  target: string;
  dependents: number; // other packages that run the target's code (not the project, not the target)
  affectedDirect: string[]; // the project's direct dependencies that bring it in (may include the target)
  projectAffected: boolean; // the project itself runs it
}

// An incident replayed two ways. `byName`: every installed copy of a hijacked
// package counts (worst case). `fresh`: what a fresh resolve without the
// lockfile during the attack window could have pulled: npm resolves per
// parent, so the unit is the edge whose range accepts the bad version, and the
// parent behind it (plus everything upstream) would have run the code.
export interface Replay {
  byName: { hits: string[]; affected: string[] };
  fresh: {
    edges: Array<[from: string, to: string]>; // requests whose range accepts the bad version
    parents: string[]; // packages (or the project) behind those requests
    affected: string[]; // parents and everything that depends on them, the project included if reached
    unknown: number; // requests with no recorded range (pnpm records none below the project), left out
  };
}

// The npm accounts the project trusts through one direct dependency: everyone
// who can publish it or anything below it. `only`: accounts that no other
// direct dependency brings in, so removing this one takes them off the list.
export interface TrustRow { key: string; name: string; packages: number; accounts: number; only: string[] }

export interface SinglePublisher { key: string; name: string; account: string; dependents: number }

// How the installed versions were published. checked: packages with facts
// from npm (missing for private or unreachable ones).
export interface Publishing { packages: number; checked: number; provenance: number; trusted: number; direct: number }
export interface Uploader { person: string; uploaded: number; bare: number; reach: number; canPublish: boolean }

export interface RankedPackage { key: string; name: string; dependents: number }
// reach: packages (not the project) that run code this person can publish,
// their own packages included. share: reach as a fraction of all packages.
export interface RankedPerson { person: string; packages: number; reach: number; direct: number; share: number }

// Direct dependencies: what the project, or one of its own workspace
// packages in a monorepo, depends on (the workspaces themselves are not).
// Counting rules used everywhere: the project ('<root>') and its own
// workspace packages (in a monorepo) are never counted as packages, and a
// package never counts as its own dependent (cycles exist).
export const QUERIES = {
  blastCount: `
    MATCH (t:Package {key: $key})
    OPTIONAL CALL (t) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
      WHERE x <> t AND x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(DISTINCT x) AS dependents
    }
    OPTIONAL CALL (t) {
      MATCH ANY SHORTEST (:Package {key: '${ROOT_KEY}'})-[:DEPENDS_ON]->+(t)
      RETURN true AS reached
    }
    RETURN coalesce(dependents, 0) AS dependents, coalesce(reached, false) AS projectAffected`,
  blastDirect: `
    MATCH (e:Package)-[:DEPENDS_ON]->(d:Package) WHERE (e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false)
    WITH DISTINCT d
    MATCH (t:Package {key: $key})
    WHERE d = t OR EXISTS { MATCH ANY SHORTEST (d)-[:DEPENDS_ON]->+(t) }
    RETURN collect(d.key) AS direct`,
  whyPaths: `
    MATCH (root:Package {key: '${ROOT_KEY}'}), (t:Package {key: $key})
    MATCH p = ALL SHORTEST (root)-[:DEPENDS_ON]->+(t)
    RETURN [n IN nodes(p) | n.key] AS path
    LIMIT $limit`,
  // Filters go after the path match (WITH DISTINCT x WHERE ...): a WHERE on
  // the pattern itself made Relate run 2 to 3 times slower on big graphs.
  rankPackages: `
    MATCH (t:Package) WHERE t.key <> '${ROOT_KEY}' AND NOT coalesce(t.workspace, false)
    CALL (t) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
      WITH DISTINCT x
      WHERE x <> t AND x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(x) AS dependents
    }
    RETURN t.key AS key, t.name AS name, dependents
    ORDER BY dependents DESC, key
    LIMIT $limit`,
  // Per account: the packages that run code it can publish. Which of them are
  // direct dependencies is checked per package through its incoming edges
  // (scanning all direct edges for every account took 26 s on Kibana).
  rankPeople: `
    MATCH (pkg:Package) WHERE pkg.key <> '${ROOT_KEY}' AND NOT coalesce(pkg.workspace, false)
    WITH count(pkg) AS total
    MATCH (m:Person)
    CALL (m) {
      MATCH (m)-[:MAINTAINS]->(k:Package)
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WITH k, x
      WHERE x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      WITH count(DISTINCT k) AS packages, collect(DISTINCT x) AS xs
      RETURN packages, size(xs) AS reach,
        size([x IN xs WHERE EXISTS { MATCH (e:Package)-[:DEPENDS_ON]->(x) WHERE e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false) }]) AS direct
    }
    RETURN m.name AS person, packages, reach, direct, toFloat(reach) / total AS share
    ORDER BY reach DESC, person
    LIMIT $limit`,
  personBlast: `
    MATCH (m:Person {name: $person})-[:MAINTAINS]->(k:Package)
    MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
    RETURN collect(DISTINCT x.key) AS affected`,
  // The subgraph drawn for a blast: every edge on a path from a dependent to the target.
  blastEdges: `
    MATCH (t:Package {key: $key})
    MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
    WITH t, collect(DISTINCT x) AS xs
    WITH xs + [t] AS hit
    UNWIND hit AS a
    MATCH (a)-[:DEPENDS_ON]->(b) WHERE b IN hit
    RETURN a.key AS from, b.key AS to`,
  // The same subgraph for several compromised packages at once (an incident,
  // or everything one account can publish).
  spreadEdges: `
    MATCH (t:Package) WHERE t.key IN $keys
    CALL (t) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
      RETURN collect(x) AS xs
    }
    WITH collect(t) AS ts, collect(xs) AS lists
    UNWIND ts + lists AS group
    UNWIND (CASE WHEN group IS :: LIST<ANY> THEN group ELSE [group] END) AS n
    WITH collect(DISTINCT n) AS hit
    UNWIND hit AS a
    MATCH (a)-[:DEPENDS_ON]->(b) WHERE b IN hit
    RETURN a.key AS from, b.key AS to`,
  // The readable version: for each direct dependency that brings the danger
  // in, one shortest chain from it to a compromised package.
  spreadPaths: `
    MATCH (:Package {key: '${ROOT_KEY}'})-[:DEPENDS_ON]->(d:Package)
    CALL (d) {
      MATCH p = ANY SHORTEST (d)-[:DEPENDS_ON]->*(t:Package)
      WHERE t.key IN $keys
      RETURN [n IN nodes(p) | n.key] AS path
      ORDER BY length(p), path
      LIMIT 1
    }
    RETURN path
    ORDER BY size(path), path`,
  // Every request for one of the named packages, with the range it asked for.
  // Requests inside a bundle are left out: that copy ships in the bundler's
  // tarball, so a fresh install does not resolve it again.
  requestsFor: `
    MATCH (a:Package)-[r:DEPENDS_ON]->(t:Package)
    WHERE t.name IN $names AND NOT coalesce(a.bundled, false) AND NOT coalesce(t.bundled, false)
    RETURN a.key AS from, t.key AS to, t.name AS name, r.range AS range, r.kind AS kind`,
  // These packages and everything that depends on them, the project included.
  upstreamOf: `
    MATCH (t:Package) WHERE t.key IN $keys
    CALL (t) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
      RETURN collect(x) AS xs
    }
    WITH collect(t) AS ts, collect(xs) AS lists
    UNWIND ts + lists AS group
    UNWIND (CASE WHEN group IS :: LIST<ANY> THEN group ELSE [group] END) AS n
    RETURN collect(DISTINCT n.key) AS keys`,
  maintained: `
    MATCH (:Person {name: $person})-[:MAINTAINS]->(k:Package)
    RETURN collect(k.key) AS keys`,
  // Several packages compromised at once (an incident replay), matched by name.
  blastByNames: `
    MATCH (t:Package) WHERE t.name IN $names
    CALL (t) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
      RETURN collect(x.key) AS xs
    }
    WITH collect(t.key) AS hits, collect(xs) AS lists
    UNWIND (CASE WHEN size(lists) = 0 THEN [[]] ELSE lists END) AS l
    UNWIND (CASE WHEN size(l) = 0 THEN [null] ELSE l END) AS k
    RETURN hits, [x IN collect(DISTINCT k) WHERE x IS NOT NULL] AS affected`,
  trustByDirect: `
    MATCH (e:Package)-[:DEPENDS_ON]->(d:Package) WHERE (e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false)
    WITH DISTINCT d
    CALL (d) {
      MATCH ANY SHORTEST (d)-[:DEPENDS_ON]->*(k:Package)
      OPTIONAL MATCH (p:Person)-[:MAINTAINS]->(k)
      RETURN count(DISTINCT k) AS packages, collect(DISTINCT p.name) AS accounts
    }
    WITH collect({key: d.key, name: d.name, packages: packages, accounts: accounts}) AS rows
    // Accounts only one direct dependency brings, grouped once (comparing
    // every row with every other row took a minute on a large project).
    CALL (rows) {
      UNWIND rows AS r
      UNWIND r.accounts AS a
      WITH a, collect(r.key) AS ds
      WHERE size(ds) = 1
      RETURN collect([ds[0], a]) AS solo
    }
    UNWIND rows AS r
    RETURN r.key AS key, r.name AS name, r.packages AS packages, size(r.accounts) AS accounts, [s IN solo WHERE s[0] = r.key | s[1]] AS only
    ORDER BY accounts DESC, size(only) DESC, key
    LIMIT $limit`,
  // Packages only one account can publish: no second pair of eyes, ranked by
  // how many packages run their code (the project and the package itself not counted).
  singlePublisher: `
    MATCH (k:Package)<-[:MAINTAINS]-(p:Person)
    WITH k, collect(p.name) AS accounts
    WHERE size(accounts) = 1
    CALL (k) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(k)
      WITH DISTINCT x
      WHERE x <> k AND x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(x) AS dependents
    }
    RETURN k.key AS key, k.name AS name, accounts[0] AS account, dependents
    ORDER BY dependents DESC, key
    LIMIT $limit`,
  // Relate's full-text index, through the SEARCH clause.
  findPackages: `
    MATCH (p:Package)
    SEARCH p IN (FULLTEXT INDEX package_names FOR $text LIMIT 40) SCORE AS score
    RETURN p.key AS key, p.name AS name, p.version AS version, score`,
  licenses: `
    MATCH (p:Package) WHERE p.key <> '${ROOT_KEY}' AND NOT coalesce(p.workspace, false)
    RETURN coalesce(nullIf(p.license, ''), 'UNKNOWN') AS license, count(*) AS packages
    ORDER BY packages DESC`,
  stats: `
    MATCH (p:Package) WHERE p.key <> '${ROOT_KEY}' AND NOT coalesce(p.workspace, false)
    WITH count(p) AS packages, count(CASE WHEN p.bundled THEN 1 END) AS bundled
    OPTIONAL MATCH (:Package)-[r:DEPENDS_ON]->() WITH packages, bundled, count(r) AS dependencies
    OPTIONAL MATCH (m:Person) WHERE EXISTS { (m)-[:MAINTAINS]->(:Package) }
    RETURN packages, dependencies, count(m) AS people, bundled`,
  // The accounts a look at your own dependency list does not show: they can
  // publish none of the packages you ask for by name, only packages further
  // down the chains.
  beyondDirect: `
    MATCH (m:Person) WHERE EXISTS { (m)-[:MAINTAINS]->(:Package) }
    RETURN count(m) AS accounts,
           count(CASE WHEN NOT EXISTS {
             (m)-[:MAINTAINS]->(:Package)<-[:DEPENDS_ON]-(r:Package)
             WHERE r.key = '${ROOT_KEY}' OR coalesce(r.workspace, false)
           } THEN 1 END) AS beyond`,
  // How the versions you run reached npm. The project's own workspaces are not on npm.
  // Bundled copies are left out: they come from the bundler's tarball.
  publishing: `
    MATCH (p:Package) WHERE p.key <> '${ROOT_KEY}' AND NOT coalesce(p.workspace, false) AND NOT coalesce(p.bundled, false)
    RETURN count(p) AS packages,
      count(p.provenance) AS checked,
      count(CASE WHEN p.provenance THEN 1 END) AS provenance,
      count(CASE WHEN p.trusted THEN 1 END) AS trusted,
      count(CASE WHEN p.provenance = false AND NOT p.trusted THEN 1 END) AS direct`,
  // The accounts that uploaded the versions you run, by how many packages run
  // those versions. bare: uploads without a public build record (provenance).
  rankUploaders: `
    MATCH (m:Person)-[:PUBLISHED]->(k:Package) WHERE NOT coalesce(k.bundled, false)
    WITH m, collect(k) AS ks, count(CASE WHEN NOT k.provenance THEN 1 END) AS bare
    CALL (ks) {
      UNWIND ks AS k
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WHERE x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(DISTINCT x) AS reach
    }
    RETURN m.name AS person, size(ks) AS uploaded, bare, reach, EXISTS { (m)-[:MAINTAINS]->(:Package) } AS canPublish
    ORDER BY reach DESC, uploaded DESC, person
    LIMIT $limit`,
  uploadedBy: `
    MATCH (:Person {name: $person})-[:PUBLISHED]->(k:Package) WHERE NOT coalesce(k.bundled, false)
    RETURN count(k) AS uploaded, count(CASE WHEN NOT k.provenance THEN 1 END) AS bare`,
} as const;

// QUERIES.rankPeople for the named accounts only (see GraphDb.rankPeople).
const RANK_PEOPLE_AMONG = QUERIES.rankPeople.replace("MATCH (m:Person)\n", "MATCH (m:Person) WHERE m.name IN $names\n").replace(/\n\s*LIMIT \$limit$/, "");

export class GraphDb {
  private readonly db: RelateLike;
  constructor(db: RelateLike) {
    this.db = db;
  }

  // The wire envelope as Relate returns it, for the console (errors included).
  raw(query: string, params: Record<string, unknown> = {}): string {
    return this.db.execute(query, JSON.stringify(params));
  }

  run<T = Record<string, unknown>>(query: string, params: Record<string, unknown> = {}): T[] {
    const envelope = JSON.parse(this.db.execute(query, JSON.stringify(params)));
    if (envelope.error) throw new QueryError(String(envelope.error), query);
    return envelope.rows as T[];
  }

  load(graph: DependencyGraph, maintainers: Maintainers = {}): void {
    this.run("MATCH (n) DETACH DELETE n");
    // Uniqueness constraints rather than plain indexes: Relate refuses a second
    // package with the same key or a second account with the same name, and
    // the lookups by key and name use the constraint's index.
    this.run("CREATE CONSTRAINT package_key IF NOT EXISTS FOR (p:Package) REQUIRE p.key IS UNIQUE");
    this.run("CREATE CONSTRAINT person_name IF NOT EXISTS FOR (m:Person) REQUIRE m.name IS UNIQUE");
    this.run("CREATE FULLTEXT INDEX package_names IF NOT EXISTS FOR (p:Package) ON EACH [p.name]");
    // installScript: true or false where the lockfile says (npm, older pnpm), absent where it does not.
    const packages = graph.packages.map((p) => ({ ...p, license: maintainers[p.key]?.license || p.license, workspace: !!p.workspace, bundled: !!p.bundled, installScript: p.installScript ?? null }));
    this.run(
      "UNWIND $rows AS r CREATE (:Package {key: r.key, name: r.name, version: r.version, license: r.license, dev: r.dev, workspace: r.workspace, bundled: r.bundled, installScript: r.installScript})",
      { rows: packages },
    );
    const bundles = graph.packages.filter((p) => p.bundledBy).map((p) => [p.bundledBy!, p.key]);
    if (bundles.length) {
      this.run("UNWIND $rows AS r MATCH (a:Package {key: r[0]}), (b:Package {key: r[1]}) CREATE (a)-[:BUNDLES]->(b)", { rows: bundles });
    }
    this.run(
      "UNWIND $rows AS r MATCH (a:Package {key: r[0]}), (b:Package {key: r[1]}) CREATE (a)-[:DEPENDS_ON {range: r[2], kind: r[3]}]->(b)",
      { rows: graph.edges.map(([a, b, range, kind]) => [a, b, range ?? "", kind ?? "prod"]) },
    );
    // A new release of a bundled package does not reach the project, so its
    // accounts get no MAINTAINS edge here; the bundler's accounts cover it.
    const bundled = new Set(graph.packages.filter((p) => p.bundled).map((p) => p.key));
    const owns: Array<[string, string]> = [];
    for (const [key, info] of Object.entries(maintainers)) {
      if (bundled.has(key)) continue;
      for (const person of info.maintainers) owns.push([person, key]);
    }
    if (owns.length) {
      this.run(
        "UNWIND $rows AS r MATCH (k:Package {key: r[1]}) MERGE (m:Person {name: r[0]}) CREATE (m)-[:MAINTAINS]->(k)",
        { rows: owns },
      );
    }
  }

  // Facts about how each installed version was published; they can arrive
  // after the graph, because they need one more npm request per version.
  addReleases(releases: Releases): void {
    const rows = Object.entries(releases).map(([key, r]) => ({ key, provenance: r.provenance, trusted: r.trusted, publisher: r.publisher ?? null }));
    if (!rows.length) return;
    this.run("MATCH (:Person)-[r:PUBLISHED]->() DELETE r");
    this.run("UNWIND $rows AS r MATCH (k:Package {key: r.key}) SET k.provenance = r.provenance, k.trusted = r.trusted", { rows });
    this.run(
      "UNWIND $rows AS r WITH r WHERE r.publisher IS NOT NULL MATCH (k:Package {key: r.key}) MERGE (m:Person {name: r.publisher}) CREATE (m)-[:PUBLISHED]->(k)",
      { rows },
    );
  }

  publishing(): Publishing {
    return this.run<Publishing>(QUERIES.publishing)[0];
  }

  rankUploaders(limit = 8): Uploader[] {
    return this.run<Uploader>(QUERIES.rankUploaders, { limit });
  }

  uploadedBy(person: string): { uploaded: number; bare: number } {
    return this.run<{ uploaded: number; bare: number }>(QUERIES.uploadedBy, { person })[0] ?? { uploaded: 0, bare: 0 };
  }

  stats() {
    return this.run<{ packages: number; dependencies: number; people: number; bundled: number }>(QUERIES.stats)[0];
  }

  blast(key: string): BlastResult {
    const row = this.run<{ dependents: number; projectAffected: boolean }>(QUERIES.blastCount, { key })[0];
    const direct = this.run<{ direct: string[] }>(QUERIES.blastDirect, { key })[0]?.direct ?? [];
    return { target: key, dependents: row?.dependents ?? 0, affectedDirect: direct, projectAffected: !!row?.projectAffected };
  }

  blastEdges(key: string): Array<[string, string]> {
    return this.run<{ from: string; to: string }>(QUERIES.blastEdges, { key }).map((r) => [r.from, r.to]);
  }

  spreadEdges(keys: string[]): Array<[string, string]> {
    return this.run<{ from: string; to: string }>(QUERIES.spreadEdges, { keys }).map((r) => [r.from, r.to]);
  }

  // Chains from the project to the compromised packages, one per affected
  // direct dependency, each starting with the project itself.
  spreadPaths(keys: string[]): string[][] {
    return this.run<{ path: string[] }>(QUERIES.spreadPaths, { keys }).map((r) => [ROOT_KEY, ...r.path]);
  }

  maintained(person: string): string[] {
    return this.run<{ keys: string[] }>(QUERIES.maintained, { person })[0]?.keys ?? [];
  }

  why(key: string, limit = 5): string[][] {
    return this.run<{ path: string[] }>(QUERIES.whyPaths, { key, limit }).map((r) => r.path);
  }

  rankPackages(limit = 10): RankedPackage[] {
    return this.run<RankedPackage>(QUERIES.rankPackages, { limit });
  }

  // Same rows as QUERIES.rankPeople, without walking the graph for every
  // account. An account's reach is at most the sum over its packages of each
  // package plus its dependents (one query for all packages). Accounts are
  // then counted exactly, with the same Cypher, from the largest such bound
  // down, until no bound can beat the last of the top `limit`. On Kibana's
  // production graph most of its ~1,500 accounts never need their own walk.
  rankPeople(limit = 10): RankedPerson[] {
    const dependents = new Map(this.run<RankedPackage>(QUERIES.rankPackages, { limit: 1 << 30 }).map((r) => [r.key, r.dependents]));
    const total = dependents.size;
    const candidates = this.run<{ person: string; keys: string[] }>(
      "MATCH (m:Person) OPTIONAL MATCH (m)-[:MAINTAINS]->(k:Package) RETURN m.name AS person, collect(k.key) AS keys",
    )
      .map(({ person, keys }) => ({ person, bound: Math.min(total, keys.reduce((n, k) => n + (dependents.has(k) ? dependents.get(k)! + 1 : total), 0)) }))
      .sort((a, b) => b.bound - a.bound || a.person.localeCompare(b.person));
    const better = (a: RankedPerson, b: RankedPerson) => b.reach - a.reach || (a.person < b.person ? -1 : a.person > b.person ? 1 : 0);
    let best: RankedPerson[] = [];
    for (let i = 0; i < candidates.length; i += 25) {
      const last = best.length >= limit ? best[limit - 1].reach : -1;
      if (candidates[i].bound < last) break;
      const names = candidates.slice(i, i + 25).filter((c) => c.bound >= last).map((c) => c.person);
      best = [...best, ...this.run<RankedPerson>(RANK_PEOPLE_AMONG, { names })].sort(better).slice(0, limit);
    }
    return best;
  }

  singlePublisher(limit = 10): SinglePublisher[] {
    return this.run<SinglePublisher>(QUERIES.singlePublisher, { limit });
  }

  trustByDirect(limit = 10): TrustRow[] {
    return this.run<TrustRow>(QUERIES.trustByDirect, { limit }).map((r) => ({ ...r, only: [...r.only].sort() }));
  }

  // Packages whose name contains every typed word as a prefix: "type node"
  // finds @types/node. Exact names first, then names that start with the text.
  findPackages(input: string, limit = 8): Array<{ key: string; name: string; version: string }> {
    const words = input.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    if (!words.length) return [];
    const rows = this.run<{ key: string; name: string; version: string }>(QUERIES.findPackages, {
      text: words.map((w) => `${w}*`).join(" AND "),
    }).filter((r) => r.key !== ROOT_KEY);
    const typed = input.trim().toLowerCase();
    const rank = (n: string) => (n === typed ? 0 : n.startsWith(typed) || n.split("/").pop()!.startsWith(typed) ? 1 : 2);
    return rows.sort((a, b) => rank(a.name) - rank(b.name) || a.name.length - b.name.length || a.key.localeCompare(b.key)).slice(0, limit);
  }

  personBlast(person: string): string[] {
    return this.run<{ affected: string[] }>(QUERIES.personBlast, { person })[0]?.affected ?? [];
  }

  blastByNames(names: string[]): { hits: string[]; affected: string[] } {
    return this.run<{ hits: string[]; affected: string[] }>(QUERIES.blastByNames, { names })[0] ?? { hits: [], affected: [] };
  }

  replay(packages: Array<{ name: string; badVersion: string }>): Replay {
    // A name can have more than one bad release (axios had one per release line).
    const bad = new Map<string, string[]>();
    for (const p of packages) bad.set(p.name, [...(bad.get(p.name) ?? []), p.badVersion]);
    const names = [...bad.keys()];
    const byName = this.blastByNames(names);
    const requests = this.run<{ from: string; to: string; name: string; range: string }>(QUERIES.requestsFor, { names });
    // The one step Cypher cannot do: semver. An unparseable range (a git URL,
    // an alias) is not counted as accepting. A missing range is not "*"
    // (which semver makes of ""): pnpm records no ranges below the project,
    // so those requests are counted apart, not as accepting everything.
    const unknown = requests.filter((r) => !r.range).length;
    const edges = requests
      .filter((r) => !!r.range && semver.validRange(r.range) !== null && bad.get(r.name)!.some((v) => semver.satisfies(v, r.range, { includePrerelease: false })))
      .map((r) => [r.from, r.to] as [string, string]);
    const parents = [...new Set(edges.map(([from]) => from))];
    const affected = parents.length
      ? this.run<{ keys: string[] }>(QUERIES.upstreamOf, { keys: parents })[0]?.keys ?? []
      : [];
    return { byName, fresh: { edges, parents, affected, unknown } };
  }

  licenses(): Array<{ license: string; packages: number }> {
    return this.run(QUERIES.licenses);
  }
}
