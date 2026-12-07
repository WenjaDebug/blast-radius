// Sleeping keys: the release history in the graph, and the questions it
// answers. Separate from graphdb.ts so the history stays optional: a graph
// without it answers everything else as before.
//
// Added to the model:
//   (:Person)-[:RELEASED {first, last, releases, attested}]->(:Package)
//       the account uploaded versions of this package (any version, not only
//       the one installed) between `first` and `last` (Relate datetimes)
//   Package.created, Package.lastRelease (datetime), Package.releases
//   Person.lastRelease (datetime) and Person.keyState: 'active' | 'asleep' | 'never'
//       for the accounts that can publish something here, as of the history's date
//
// keyState is written by a Cypher statement with Relate's temporal functions
// (datetime() - duration({years: 2})), so the console can ask
// `MATCH (m:Person {keyState: 'asleep'}) ...` directly.
import { ROOT_KEY } from "./lockfile";
import type { GraphDb } from "./graphdb";
import { SLEEP_YEARS, type History } from "./history";

export interface HistorySnapshot { asOf: string; names: History }

export interface KeyActivity {
  asOf: string;
  accounts: number; // can publish something here
  active: number; // released one of these packages in the last two years
  asleep: number; // did, but not in the last two years
  never: number; // can publish, never released any of them
  sleepingReach: number; // packages that run code a sleeping or never-used key can publish
  packages: number;
}
export interface SleepingKey { person: string; state: "asleep" | "never"; packages: number; reach: number; last: string | null }
export interface Unattended { key: string; name: string; version: string; last: string; accounts: string[]; dependents: number }

const COUNTED = (v: string) => `${v}.key <> '${ROOT_KEY}' AND NOT coalesce(${v}.workspace, false)`;

export const KEY_QUERIES = {
  // Which accounts' keys are in use, as of a date.
  classify: `
    MATCH (m:Person) WHERE EXISTS { (m)-[:MAINTAINS]->(:Package) }
    OPTIONAL MATCH (m)-[r:RELEASED]->(:Package)
    WITH m, max(r.last) AS last
    SET m.lastRelease = last,
        m.keyState = CASE
          WHEN last IS NULL THEN 'never'
          WHEN last < datetime($asOf) - duration({years: $years}) THEN 'asleep'
          ELSE 'active' END`,
  activity: `
    MATCH (m:Person) WHERE m.keyState IS NOT NULL
    WITH count(m) AS accounts,
      count(CASE WHEN m.keyState = 'active' THEN 1 END) AS active,
      count(CASE WHEN m.keyState = 'asleep' THEN 1 END) AS asleep,
      count(CASE WHEN m.keyState = 'never' THEN 1 END) AS never
    CALL () {
      MATCH (pkg:Package) WHERE ${COUNTED("pkg")}
      RETURN count(pkg) AS packages
    }
    CALL () {
      MATCH (m:Person)-[:MAINTAINS]->(k:Package) WHERE m.keyState <> 'active'
      WITH DISTINCT k
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WHERE ${COUNTED("x")}
      RETURN count(DISTINCT x) AS sleepingReach
    }
    RETURN accounts, active, asleep, never, sleepingReach, packages`,
  // Sleeping and never-used keys, by how much of the project runs their code.
  sleeping: `
    MATCH (m:Person) WHERE m.keyState IN ['asleep', 'never']
    CALL (m) {
      MATCH (m)-[:MAINTAINS]->(k:Package)
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WHERE ${COUNTED("x")}
      RETURN count(DISTINCT k.name) AS packages, count(DISTINCT x) AS reach
    }
    RETURN m.name AS person, m.keyState AS state, packages, reach,
      CASE WHEN m.lastRelease IS NULL THEN null ELSE toString(m.lastRelease) END AS last
    ORDER BY reach DESC, person
    LIMIT $limit`,
  // Where a stolen key would go unnoticed. For every account and package it
  // can publish: would the release guard flag a new release by this account
  // today? It would when the account never released the package
  // (new-uploader), last did two years ago or more (key-woke), when the
  // package has been silent that long (dormant), or when the package has
  // releases with a build record, so a release from a laptop lacks one
  // (provenance-dropped; an approximation: the guard compares with the release
  // before it on its line). Otherwise the release looks like every other:
  // "silent". A careful attacker adds no install script, no new dependency and
  // releases one line, so the other three signals are left out.
  silentSummary: `
    MATCH (m:Person)-[:MAINTAINS]->(k:Package) WHERE ${COUNTED("k")}
    OPTIONAL MATCH (m)-[r:RELEASED]->(k)
    WITH m, k, r.last IS NOT NULL AND r.last >= datetime($asOf) - duration({years: $years})
      AND k.lastRelease >= datetime($asOf) - duration({years: $years})
      AND coalesce(k.attested, 0) = 0 AS silent
    WITH count(*) AS pairs, count(CASE WHEN silent THEN 1 END) AS silentPairs,
      collect(DISTINCT CASE WHEN silent THEN m.name END) AS silentAccounts,
      collect(DISTINCT CASE WHEN silent THEN k END) AS silentPackages
    CALL (silentPackages) {
      UNWIND silentPackages AS k
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WHERE ${COUNTED("x")}
      RETURN count(DISTINCT x) AS silentReach
    }
    RETURN pairs, silentPairs, size(silentAccounts) AS accounts, size(silentPackages) AS packages, silentReach`,
  silent: `
    MATCH (m:Person)-[:MAINTAINS]->(k:Package) WHERE ${COUNTED("k")}
    MATCH (m)-[r:RELEASED]->(k)
    WHERE r.last >= datetime($asOf) - duration({years: $years})
      AND k.lastRelease >= datetime($asOf) - duration({years: $years})
      AND coalesce(k.attested, 0) = 0
    WITH m, collect(DISTINCT k) AS ks, collect(DISTINCT k.name) AS names
    CALL (ks) {
      UNWIND ks AS k
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WHERE ${COUNTED("x")}
      RETURN count(DISTINCT x) AS reach
    }
    RETURN m.name AS person, names AS packages, reach
    ORDER BY reach DESC, person
    LIMIT $limit`,
  // Packages nobody has released for two years, where every account that
  // could release them is asleep too: the coa and rc pattern.
  unattended: `
    MATCH (k:Package)
    WHERE k.lastRelease IS NOT NULL AND k.lastRelease < datetime($asOf) - duration({years: $years})
      AND NOT coalesce(k.bundled, false)
      AND EXISTS { (k)<-[:MAINTAINS]-(:Person) }
      AND NOT EXISTS { (k)<-[:MAINTAINS]-(:Person {keyState: 'active'}) }
    CALL (k) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(k)
      WHERE ${COUNTED("x")}
      RETURN count(DISTINCT x) AS dependents
    }
    RETURN k.key AS key, k.name AS name, k.version AS version, toString(k.lastRelease) AS last,
      COLLECT { MATCH (k)<-[:MAINTAINS]-(m:Person) RETURN m.name ORDER BY m.name } AS accounts, dependents
    ORDER BY dependents DESC, name
    LIMIT $limit`,
  personKey: `
    MATCH (m:Person {name: $person})
    RETURN m.keyState AS state, CASE WHEN m.lastRelease IS NULL THEN null ELSE toString(m.lastRelease) END AS last,
      COLLECT { MATCH (m)-[r:RELEASED]->(k:Package) RETURN DISTINCT k.name AS name ORDER BY name } AS released`,
} as const;

// Writes the history into a loaded graph. `asOf` is the date the history was
// taken; the key states are computed for that date, so a snapshot gives the
// same answer on any later day.
export function addHistory(g: GraphDb, snap: HistorySnapshot): void {
  g.run("MATCH (:Person)-[r:RELEASED]->() DELETE r");
  g.run("CREATE INDEX package_name IF NOT EXISTS FOR (p:Package) ON (p.name)");
  const names: Array<Record<string, unknown>> = [];
  const keys: Array<Record<string, unknown>> = [];
  for (const [name, h] of Object.entries(snap.names)) {
    if (!h.lastRelease) continue;
    names.push({ name, created: h.created, last: h.lastRelease, releases: h.releases, attested: h.attested });
    for (const [person, u] of Object.entries(h.keys)) keys.push({ person, name, first: u.first, last: u.last, releases: u.releases, attested: u.attested });
  }
  g.run(
    "UNWIND $rows AS r MATCH (k:Package {name: r.name}) SET k.created = datetime(r.created), k.lastRelease = datetime(r.last), k.releases = r.releases, k.attested = r.attested",
    { rows: names },
  );
  // Only accounts that released a package that is installed here; former
  // uploaders who can no longer publish stay in the graph as history.
  g.run(
    `UNWIND $rows AS r
     MATCH (k:Package {name: r.name})
     MERGE (m:Person {name: r.person})
     CREATE (m)-[:RELEASED {first: datetime(r.first), last: datetime(r.last), releases: r.releases, attested: r.attested}]->(k)`,
    { rows: keys },
  );
  g.run(KEY_QUERIES.classify, { asOf: snap.asOf, years: SLEEP_YEARS });
}

export function keyActivity(g: GraphDb, asOf: string): KeyActivity {
  return { asOf, ...g.run<Omit<KeyActivity, "asOf">>(KEY_QUERIES.activity)[0] };
}
export function sleepingKeys(g: GraphDb, limit = 10): SleepingKey[] {
  return g.run<SleepingKey>(KEY_QUERIES.sleeping, { limit });
}
export function unattended(g: GraphDb, asOf: string, limit = 10): Unattended[] {
  return g.run<Unattended>(KEY_QUERIES.unattended, { asOf, years: SLEEP_YEARS, limit });
}
export interface SilentSummary { pairs: number; silentPairs: number; accounts: number; packages: number; silentReach: number }
export interface SilentKey { person: string; packages: string[]; reach: number }
export function silentKeys(g: GraphDb, asOf: string, limit = 10): { summary: SilentSummary; top: SilentKey[] } {
  return {
    summary: g.run<SilentSummary>(KEY_QUERIES.silentSummary, { asOf, years: SLEEP_YEARS })[0],
    top: g.run<SilentKey>(KEY_QUERIES.silent, { asOf, years: SLEEP_YEARS, limit }),
  };
}
export function personKey(g: GraphDb, person: string): { state: string | null; last: string | null; released: string[] } | undefined {
  return g.run<{ state: string | null; last: string | null; released: string[] }>(KEY_QUERIES.personKey, { person })[0];
}
