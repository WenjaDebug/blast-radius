// "What would actually cut the number?" A fix plan computed from the graph.
//
// Every account reaches the project through one or more direct dependencies.
// An account disappears only when every direct dependency that brings it is
// gone. So the plan picks, one step at a time, the direct dependency whose
// removal (or replacement by something that brings no new accounts) takes
// the most accounts with it, given the steps already taken; the pick is one
// Cypher query (FIX_QUERIES.pick) over FIX_VIA edges. After each pick,
// Relate counts the accounts again on the graph without those dependencies,
// so every number in the plan is a recount, not an estimate.
//
// It also says which wide-reaching accounts no small change removes: when the
// most-reaching account comes in through half the direct dependencies, the
// honest answer is to lock versions, not to drop packages.
import { ROOT_KEY } from "./lockfile";
import type { GraphDb } from "./graphdb";

const DIRECT = `
  MATCH (e:Package)-[r:DEPENDS_ON]->(d:Package)
  WHERE NOT ($prod AND r.kind = 'dev') AND (e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false)
    AND NOT ($prod AND coalesce(d.dev, false))`;

export const FIX_QUERIES = {
  // Each direct dependency and the accounts that can publish it or anything below it.
  reach: `${DIRECT}
    WITH DISTINCT d
    CALL (d) {
      MATCH ANY SHORTEST (d)-[x:DEPENDS_ON WHERE NOT ($prod AND x.kind = 'dev')]->*(k:Package) WHERE NOT ($prod AND coalesce(k.dev, false))
      MATCH (p:Person)-[:MAINTAINS]->(k)
      RETURN collect(DISTINCT p.name) AS accounts
    }
    RETURN d.key AS key, d.name AS name, accounts`,
  // The greedy cover in the graph: each account gets a FIX_VIA edge to every
  // direct dependency that brings it (written once from the reach answer, and
  // removed at the end). A step is then one query: the accounts left with a
  // single FIX_VIA edge to a remaining direct dependency, grouped by it; the
  // biggest group wins. Ties go to the first name.
  via: `UNWIND $rows AS r MATCH (d:Package {key: r.key}) UNWIND r.accounts AS a MATCH (p:Person {name: a}) CREATE (p)-[:FIX_VIA]->(d)`,
  pick: `MATCH (p:Person)-[:FIX_VIA]->(d:Package) WHERE NOT d.key IN $removed
    WITH p, collect(d) AS via WHERE size(via) = 1
    WITH via[0] AS d, collect(p.name) AS takes
    RETURN d.key AS key, d.name AS name, takes
    ORDER BY size(takes) DESC, name
    LIMIT 1`,
  clear: `MATCH (:Person)-[x:FIX_VIA]->(:Package) DELETE x`,
  // The recount: accounts that still reach the project when the dependencies
  // in $removed are gone (nothing else asks for them).
  remaining: `${DIRECT} AND NOT d.key IN $removed
    WITH DISTINCT d
    MATCH ANY SHORTEST (d)-[x:DEPENDS_ON WHERE NOT ($prod AND x.kind = 'dev')]->*(k:Package) WHERE NOT ($prod AND coalesce(k.dev, false))
    MATCH (p:Person)-[:MAINTAINS]->(k)
    RETURN count(DISTINCT p) AS accounts`,
};

// The same two queries for a graph that is already scoped (the page loads
// production and everything as separate graphs, so $prod is false there):
// without the filters, which are always true then. A WHERE inside the
// quantified path keeps Relate off its fast path for reachability: on
// Cal.com's 2,571 production packages, reach took 25 s with it and 0.2 s without.
const unfiltered = (q: string) =>
  q.replace("WHERE NOT ($prod AND r.kind = 'dev') AND ", "WHERE ")
    .replace("\n    AND NOT ($prod AND coalesce(d.dev, false))", "")
    .replace("[x:DEPENDS_ON WHERE NOT ($prod AND x.kind = 'dev')]", "[:DEPENDS_ON]")
    .replace(" WHERE NOT ($prod AND coalesce(k.dev, false))", "");
export const FIX_QUERIES_SCOPED = { ...FIX_QUERIES, reach: unfiltered(FIX_QUERIES.reach), remaining: unfiltered(FIX_QUERIES.remaining) };

export interface FixStep { key: string; name: string; removes: string[]; accountsAfter: number }
export interface Stubborn { account: string; through: number; of: number }
// For comparison: dropping the direct dependencies that bring the most
// accounts, the obvious move, recounted the same way.
export interface NaiveCut { names: string[]; accountsAfter: number }
export interface FixPlan { accountsBefore: number; steps: FixStep[]; stubborn: Stubborn[]; naive?: NaiveCut }

// The recount alone, for any set of direct dependencies (the page's "apply").
export function remainingAccounts(db: GraphDb, removed: string[], prod = false): number {
  const q = prod ? FIX_QUERIES : FIX_QUERIES_SCOPED;
  return db.run<{ accounts: number }>(q.remaining, { removed, prod })[0]?.accounts ?? 0;
}

// prod: leave dev tools out, for a graph that holds them (the CLI's store).
export function fixPlan(db: GraphDb, maxSteps = 3, minGain = 2, prod = false): FixPlan {
  const q = prod ? FIX_QUERIES : FIX_QUERIES_SCOPED;
  const rows = db.run<{ key: string; name: string; accounts: string[] }>(q.reach, { prod });
  const reachers = new Map<string, Set<string>>(); // account -> direct deps that bring it
  for (const r of rows) for (const a of r.accounts) {
    if (!reachers.has(a)) reachers.set(a, new Set());
    reachers.get(a)!.add(r.key);
  }
  const count = (removed: string[]) => db.run<{ accounts: number }>(q.remaining, { removed, prod })[0]?.accounts ?? 0;
  const accountsBefore = count([]);
  const removed = new Set<string>();
  const steps: FixStep[] = [];
  // Each step is one Cypher query over the FIX_VIA edges, without the steps before it.
  db.run("CREATE INDEX package_key IF NOT EXISTS FOR (p:Package) ON (p.key)");
  db.run("CREATE INDEX person_name IF NOT EXISTS FOR (m:Person) ON (m.name)");
  db.run(q.clear);
  db.run(q.via, { rows });
  try {
    for (let i = 0; i < maxSteps; i++) {
      const [best] = db.run<{ key: string; name: string; takes: string[] }>(q.pick, { removed: [...removed] });
      if (!best || best.takes.length < minGain) break;
      removed.add(best.key);
      steps.push({ key: best.key, name: best.name, removes: [...best.takes].sort(), accountsAfter: count([...removed]) });
    }
  } finally {
    db.run(q.clear);
  }
  // The accounts that come in through the most direct dependencies.
  const stubborn = [...reachers]
    .map(([account, via]) => ({ account, through: via.size, of: rows.filter((r) => r.accounts.length).length }))
    .sort((a, b) => b.through - a.through || a.account.localeCompare(b.account))
    .slice(0, 3);
  const biggest = [...rows].sort((a, b) => b.accounts.length - a.accounts.length || a.name.localeCompare(b.name)).slice(0, steps.length);
  const naive = steps.length && biggest.some((r) => !removed.has(r.key))
    ? { names: biggest.map((r) => r.name), accountsAfter: count(biggest.map((r) => r.key)) }
    : undefined;
  return { accountsBefore, steps, stubborn, ...(naive ? { naive } : {}) };
}
