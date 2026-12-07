// Many projects in one graph: which npm accounts can ship code into how many
// of an organisation's projects at once. One Relate store holds every
// project's production packages; a package installed by several projects is
// one node, so an account's key is counted once however many lockfiles name it.
//
//   (:Project {name, packages})-[:RUNS]->(:Package {key, name})
//       every production package the project installs (registry packages only,
//       bundled ones left out: their bundler's accounts are the keyholders)
//   (:Project)-[:DIRECT]->(:Package)       a direct dependency of the project
//   (:Person)-[:MAINTAINS]->(:Package)     can publish the next version
//   (:Person)-[:RELEASED {last, attested}]->(:Package)   release history, when known
//   Package.lastRelease, Package.attested  the package's own history
//
// The account-level answers are Cypher over this store; TypeScript only reads
// the files and runs the greedy loop of `cover` (one query per step).
import { onRegistry, ROOT_KEY, type DependencyGraph } from "./lockfile";
import type { GraphDb, Maintainers } from "./graphdb";
import { SLEEP_YEARS, type History } from "./history";

export interface OrgProject {
  name: string;
  graph: DependencyGraph; // production, platform-filtered
  maintainers: Maintainers;
  history?: { asOf: string; names: History };
}
export interface OrgSummary { projects: number; packages: number; names: number; accounts: number }
export interface OrgAccount { person: string; projects: number; packages: number; names: string[] }
export interface OrgCoverStep { person: string; adds: number; covered: number }
export interface OrgShared { name: string; projects: number; accounts: number }
export interface OrgSleeping { person: string; state: "asleep" | "never"; projects: number; packages: number }
export interface OrgSilent { person: string; projects: number; packages: string[] }
export interface OrgReport {
  summary: OrgSummary;
  top: OrgAccount[];
  everywhere: number; // accounts that can ship into every project
  cover: OrgCoverStep[]; // fewest accounts (greedy) that together reach every project
  shared: OrgShared[];
  asOf?: string;
  sleeping?: { accounts: number; reachProjects: OrgSleeping[] };
  silent?: { accounts: number; top: OrgSilent[] };
}

export const ORG_QUERIES = {
  summary: `
    MATCH (p:Project) WITH count(p) AS projects
    MATCH (k:Package) WITH projects, count(k) AS packages, count(DISTINCT k.name) AS names
    MATCH (m:Person) WHERE EXISTS { (m)-[:MAINTAINS]->(:Package) }
    RETURN projects, packages, names, count(m) AS accounts`,
  // How many of the projects run code each account can publish.
  accounts: `
    MATCH (m:Person)-[:MAINTAINS]->(k:Package)<-[:RUNS]-(p:Project)
    WITH m, count(DISTINCT p) AS projects, collect(DISTINCT k.name) AS names
    RETURN m.name AS person, projects, size(names) AS packages, names
    ORDER BY projects DESC, packages DESC, person
    LIMIT $limit`,
  everywhere: `
    MATCH (p:Project) WITH count(p) AS total
    MATCH (m:Person)-[:MAINTAINS]->(:Package)<-[:RUNS]-(p:Project)
    WITH total, m, count(DISTINCT p) AS projects WHERE projects = total
    RETURN count(m) AS accounts`,
  // One step of the greedy cover: the account that reaches the most projects
  // not yet reached by the accounts picked before.
  coverStep: `
    MATCH (m:Person)-[:MAINTAINS]->(:Package)<-[:RUNS]-(p:Project)
    WHERE NOT p.name IN $covered
    WITH m, collect(DISTINCT p.name) AS adds
    RETURN m.name AS person, adds
    ORDER BY size(adds) DESC, person
    LIMIT 1`,
  // Packages installed by the most projects, with how many accounts can publish them.
  shared: `
    MATCH (p:Project)-[:RUNS]->(k:Package)
    WITH k.name AS name, collect(DISTINCT p) AS ps, collect(DISTINCT k) AS ks
    WHERE size(ps) > 1
    CALL (ks) {
      UNWIND ks AS k
      MATCH (m:Person)-[:MAINTAINS]->(k)
      RETURN count(DISTINCT m) AS accounts
    }
    RETURN name, size(ps) AS projects, accounts
    ORDER BY projects DESC, accounts DESC, name
    LIMIT $limit`,
  // Release history: a key is asleep when the account released none of the
  // packages it can publish here in two years, 'never' when it released none at all.
  classify: `
    MATCH (m:Person) WHERE EXISTS { (m)-[:MAINTAINS]->(:Package) }
    OPTIONAL MATCH (m)-[r:RELEASED]->(:Package)
    WITH m, max(r.last) AS last
    SET m.lastRelease = last,
        m.keyState = CASE
          WHEN last IS NULL THEN 'never'
          WHEN last < datetime($asOf) - duration({years: $years}) THEN 'asleep'
          ELSE 'active' END`,
  sleeping: `
    MATCH (m:Person) WHERE m.keyState IN ['asleep', 'never']
    WITH count(m) AS accounts
    MATCH (m:Person)-[:MAINTAINS]->(k:Package)<-[:RUNS]-(p:Project)
    WHERE m.keyState IN ['asleep', 'never']
    WITH accounts, m, count(DISTINCT p) AS projects, count(DISTINCT k.name) AS packages
    RETURN accounts, m.name AS person, m.keyState AS state, projects, packages
    ORDER BY projects DESC, packages DESC, person
    LIMIT $limit`,
  // The release guard's blind spot (keys.ts, silentSummary) across projects:
  // a release by an account that released the package in the last two years,
  // of a package released in the last two years that never had a build
  // record, raises no history signal of the guard.
  silent: `
    MATCH (m:Person)-[:MAINTAINS]->(k:Package)<-[:RUNS]-(p:Project)
    MATCH (m)-[r:RELEASED]->(k)
    WHERE r.last >= datetime($asOf) - duration({years: $years})
      AND k.lastRelease >= datetime($asOf) - duration({years: $years})
      AND coalesce(k.attested, 0) = 0
    WITH m, count(DISTINCT p) AS projects, collect(DISTINCT k.name) AS packages
    WITH collect({person: m.name, projects: projects, packages: packages}) AS rows
    UNWIND rows AS row
    RETURN size(rows) AS accounts, row.person AS person, row.projects AS projects, row.packages AS packages
    ORDER BY projects DESC, size(packages) DESC, person
    LIMIT $limit`,
};

export function loadOrg(g: GraphDb, projects: OrgProject[]): void {
  g.run("MATCH (n) DETACH DELETE n");
  g.run("CREATE CONSTRAINT org_package IF NOT EXISTS FOR (k:Package) REQUIRE k.key IS UNIQUE");
  g.run("CREATE CONSTRAINT org_person IF NOT EXISTS FOR (m:Person) REQUIRE m.name IS UNIQUE");
  g.run("CREATE INDEX org_package_name IF NOT EXISTS FOR (k:Package) ON (k.name)");
  const history: History = {};
  let asOf = "";
  for (const pr of projects) {
    const counted = pr.graph.packages.filter((k) => k.key !== ROOT_KEY && !k.workspace && !k.bundled && onRegistry(k) && k.version);
    const keys = new Set(counted.map((k) => k.key));
    const direct = [...new Set(pr.graph.edges.filter(([a, b]) => (a === ROOT_KEY || pr.graph.packages.find((x) => x.key === a)?.workspace) && keys.has(b)).map(([, b]) => b))];
    g.run("CREATE (:Project {name: $name, packages: $n})", { name: pr.name, n: counted.length });
    g.run(
      `UNWIND $rows AS r
       MERGE (k:Package {key: r.key}) ON CREATE SET k.name = r.name, k.version = r.version
       WITH k MATCH (p:Project {name: $name}) CREATE (p)-[:RUNS]->(k)`,
      { name: pr.name, rows: counted.map((k) => ({ key: k.key, name: k.name, version: k.version })) },
    );
    g.run("UNWIND $keys AS key MATCH (p:Project {name: $name}), (k:Package {key: key}) CREATE (p)-[:DIRECT]->(k)", { name: pr.name, keys: direct });
    const owners: Array<{ key: string; person: string }> = [];
    for (const k of counted) for (const person of pr.maintainers[k.key]?.maintainers ?? []) owners.push({ key: k.key, person });
    g.run(
      `UNWIND $rows AS r
       MATCH (k:Package {key: r.key}) WHERE NOT EXISTS { (:Person {name: r.person})-[:MAINTAINS]->(k) }
       MERGE (m:Person {name: r.person}) CREATE (m)-[:MAINTAINS]->(k)`,
      { rows: owners },
    );
    if (pr.history) {
      if (pr.history.asOf > asOf) asOf = pr.history.asOf;
      for (const [name, h] of Object.entries(pr.history.names)) {
        const had = history[name];
        if (!had || (h.lastRelease ?? "") > (had.lastRelease ?? "")) history[name] = h;
      }
    }
  }
  if (!asOf) return;
  const names: Array<Record<string, unknown>> = [];
  const rel: Array<Record<string, unknown>> = [];
  for (const [name, h] of Object.entries(history)) {
    if (!h.lastRelease) continue;
    names.push({ name, last: h.lastRelease, attested: h.attested });
    for (const [person, u] of Object.entries(h.keys)) rel.push({ person, name, last: u.last, attested: u.attested });
  }
  g.run("UNWIND $rows AS r MATCH (k:Package {name: r.name}) SET k.lastRelease = datetime(r.last), k.attested = r.attested", { rows: names });
  g.run(
    `UNWIND $rows AS r MATCH (k:Package {name: r.name}) MERGE (m:Person {name: r.person})
     CREATE (m)-[:RELEASED {last: datetime(r.last), attested: r.attested}]->(k)`,
    { rows: rel },
  );
  g.run(ORG_QUERIES.classify, { asOf, years: SLEEP_YEARS });
  g.run("MERGE (o:Org {name: 'org'}) SET o.asOf = $asOf", { asOf });
}

export function orgReport(g: GraphDb, limit = 10): OrgReport {
  const summary = g.run<OrgSummary>(ORG_QUERIES.summary)[0];
  const top = g.run<OrgAccount>(ORG_QUERIES.accounts, { limit });
  const everywhere = g.run<{ accounts: number }>(ORG_QUERIES.everywhere)[0]?.accounts ?? 0;
  const cover: OrgCoverStep[] = [];
  const covered: string[] = [];
  while (covered.length < summary.projects) {
    const step = g.run<{ person: string; adds: string[] }>(ORG_QUERIES.coverStep, { covered })[0];
    if (!step) break; // a project nobody can publish into (no registry packages)
    covered.push(...step.adds);
    cover.push({ person: step.person, adds: step.adds.length, covered: covered.length });
  }
  const shared = g.run<OrgShared>(ORG_QUERIES.shared, { limit });
  const report: OrgReport = { summary, top, everywhere, cover, shared };
  const asOf = g.run<{ asOf: string }>("MATCH (o:Org) RETURN o.asOf AS asOf")[0]?.asOf;
  if (asOf) {
    report.asOf = asOf;
    const sl = g.run<OrgSleeping & { accounts: number }>(ORG_QUERIES.sleeping, { limit });
    report.sleeping = { accounts: sl[0]?.accounts ?? 0, reachProjects: sl.map(({ accounts: _, ...r }) => r) };
    const si = g.run<OrgSilent & { accounts: number }>(ORG_QUERIES.silent, { asOf, years: SLEEP_YEARS, limit });
    report.silent = { accounts: si[0]?.accounts ?? 0, top: si.map(({ accounts: _, ...r }) => r) };
  }
  return report;
}
