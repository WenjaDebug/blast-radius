// "What would actually cut the number?" A fix plan computed from the graph.
//
// Every account reaches the project through one or more direct dependencies.
// An account disappears only when every direct dependency that brings it is
// gone. So the plan picks, one step at a time, the direct dependency whose
// removal (or replacement by something that brings no new accounts) takes
// the most accounts with it, given the steps already taken. After each pick,
// Relate counts the accounts again on the graph without those dependencies,
// so every number in the plan is a recount, not an estimate.
//
// It also says which wide-reaching accounts no small change removes: when the
// most-reaching account comes in through half the direct dependencies, the
// honest answer is to lock versions, not to drop packages.
import { ROOT_KEY } from "./lockfile";
import type { GraphDb } from "./graphdb";

const DIRECT = `
  MATCH (e:Package)-[:DEPENDS_ON]->(d:Package)
  WHERE (e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false)`;

export const FIX_QUERIES = {
  // Each direct dependency and the accounts that can publish it or anything below it.
  reach: `${DIRECT}
    WITH DISTINCT d
    CALL (d) {
      MATCH ANY SHORTEST (d)-[:DEPENDS_ON]->*(k:Package)
      MATCH (p:Person)-[:MAINTAINS]->(k)
      RETURN collect(DISTINCT p.name) AS accounts
    }
    RETURN d.key AS key, d.name AS name, accounts`,
  // The recount: accounts that still reach the project when the dependencies
  // in $removed are gone (nothing else asks for them).
  remaining: `${DIRECT} AND NOT d.key IN $removed
    WITH DISTINCT d
    MATCH ANY SHORTEST (d)-[:DEPENDS_ON]->*(k:Package)
    MATCH (p:Person)-[:MAINTAINS]->(k)
    RETURN count(DISTINCT p) AS accounts`,
};

export interface FixStep { key: string; name: string; removes: string[]; accountsAfter: number }
export interface Stubborn { account: string; through: number; of: number }
export interface FixPlan { accountsBefore: number; steps: FixStep[]; stubborn: Stubborn[] }

export function fixPlan(db: GraphDb, maxSteps = 3, minGain = 2): FixPlan {
  const rows = db.run<{ key: string; name: string; accounts: string[] }>(FIX_QUERIES.reach);
  const reachers = new Map<string, Set<string>>(); // account -> direct deps that bring it
  for (const r of rows) for (const a of r.accounts) {
    if (!reachers.has(a)) reachers.set(a, new Set());
    reachers.get(a)!.add(r.key);
  }
  const count = (removed: string[]) => db.run<{ accounts: number }>(FIX_QUERIES.remaining, { removed })[0]?.accounts ?? 0;
  const accountsBefore = count([]);
  const removed = new Set<string>();
  const gone = new Set<string>();
  const steps: FixStep[] = [];
  for (let i = 0; i < maxSteps; i++) {
    let best: { row: (typeof rows)[number]; takes: string[] } | null = null;
    for (const row of rows) {
      if (removed.has(row.key)) continue;
      const takes = row.accounts.filter((a) => !gone.has(a) && [...reachers.get(a)!].every((k) => k === row.key || removed.has(k)));
      if (!best || takes.length > best.takes.length || (takes.length === best.takes.length && row.name < best.row.name)) best = { row, takes };
    }
    if (!best || best.takes.length < minGain) break;
    removed.add(best.row.key);
    for (const a of best.takes) gone.add(a);
    steps.push({ key: best.row.key, name: best.row.name, removes: best.takes.sort(), accountsAfter: count([...removed]) });
  }
  // The accounts that come in through the most direct dependencies.
  const stubborn = [...reachers]
    .map(([account, via]) => ({ account, through: via.size, of: rows.length }))
    .sort((a, b) => b.through - a.through || a.account.localeCompare(b.account))
    .slice(0, 3);
  return { accountsBefore, steps, stubborn };
}
