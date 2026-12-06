// The backtest: each malicious release of src/data/takeovers.ts checked by the
// release guard (src/core/guard.ts, one Cypher statement in Relate) against
// its package's history before it. The logs come from
// data/backtest/logs.json (written by scripts/backtest.ts), so the test and
// the docs give the same numbers offline.
import { GraphDb } from "./graphdb";
import type { VersionLog } from "./history";
import { loadReleases, reasons, runGuard, type Candidate, type GuardFlag, type GuardSignal } from "./guard";
import type { Takeover } from "../data/takeovers";

// [version, time, uploader, attested, install script, dependencies]
export type CompactLog = Array<[v: string, at: string, by: string | null, attested: boolean, script?: 0 | 1, deps?: string[]]>;
export const fromCompact = (c: CompactLog): VersionLog =>
  c.map(([v, at, by, attested, script, deps]) => ({ v, at, ...(by ? { by } : {}), attested, ...(script ? { script: true } : {}), ...(deps?.length ? { deps } : {}) }));
export const toCompact = (l: VersionLog): CompactLog =>
  l.map((e) => {
    const row: CompactLog[number] = [e.v, e.at, e.by ?? null, e.attested];
    if (e.script || e.deps?.length) row.push(e.script ? 1 : 0);
    if (e.deps?.length) row.push(e.deps);
    return row;
  });

export interface BacktestRow {
  id: string;
  title: string;
  date: string;
  releases: number;
  flagged: number; // releases with at least one signal
  missing: number; // releases npm has no time for (left out)
  flags: GuardFlag[];
}

export type Relate = () => { execute(q: string, p?: string | null): string };

export function backtest(takeovers: Takeover[], logs: Record<string, CompactLog>, relate: Relate): BacktestRow[] {
  return takeovers.map((t) => {
    const names = [...new Set(t.releases.map((r) => r.name))];
    const sub: Record<string, VersionLog> = {};
    for (const n of names) sub[n] = fromCompact(logs[n] ?? []);
    const known = t.releases.filter((r) => sub[r.name].some((e) => e.v === r.version));
    const candidates: Candidate[] = known.map((r) => ({
      name: r.name, version: r.version,
      // What npm no longer shows comes from the reports; a release with no
      // build record is the default (a stolen token cannot make one).
      facts: { by: r.by, attested: r.attested ?? false, script: r.script, youngDep: r.youngDep },
    }));
    const g = new GraphDb(relate());
    // The attacker's other releases are not history: each one is compared
    // with the releases before the attack (they still count as other lines
    // released at the same time, which the guard sees in real time).
    loadReleases(g, sub, candidates, new Set(known.map((r) => `${r.name}@${r.version}`)));
    const flags = runGuard(g);
    return { id: t.id, title: t.title, date: t.date, releases: flags.length, flagged: flags.filter((f) => f.signals.length).length, missing: t.releases.length - known.length, flags };
  });
}

// The other side: ordinary releases. Every release in [from, to) of the given
// packages, checked the same way. Pre-releases are left out (a lockfile
// rarely takes one). `young`: names of added dependencies less than 30 days
// old at the release, keyed name@version (computed by the caller, which can
// fetch the dependencies' creation dates).
export function noise(logs: Record<string, VersionLog>, from: string, to: string, relate: Relate, young: Record<string, string> = {}): { releases: number; flagged: GuardFlag[] } {
  const candidates: Candidate[] = [];
  for (const [name, log] of Object.entries(logs)) {
    for (const e of log) {
      if (e.at < from || e.at >= to || e.v.includes("-") || e.removed) continue;
      candidates.push({ name, version: e.v, ...(young[`${name}@${e.v}`] ? { facts: { youngDep: young[`${name}@${e.v}`] } } : {}) });
    }
  }
  const g = new GraphDb(relate());
  loadReleases(g, logs, candidates);
  const flags = runGuard(g);
  return { releases: flags.length, flagged: flags.filter((f) => f.signals.length) };
}

// Dependencies a release adds compared with the release before it on its line.
export function addedDeps(log: VersionLog, version: string): string[] {
  const i = log.findIndex((e) => e.v === version);
  if (i < 0) return [];
  const line = (v: string) => (v.startsWith("0.") ? v.split(".").slice(0, 2).join(".") : v.split(".")[0]);
  const prev = [...log.slice(0, i)].reverse().find((e) => !e.v.includes("-") && line(e.v) === line(version)) ?? log[i - 1];
  if (!prev) return [];
  const had = new Set(prev.deps ?? []);
  return (log[i].deps ?? []).filter((d) => !had.has(d));
}

// What the page shows per takeover: counts, the signals, and one example.
export interface BacktestSummary {
  id: string; title: string; date: string; releases: number; flagged: number;
  signals: GuardSignal[];
  example?: { release: string; reasons: string[] };
}
export function backtestSummary(rows: BacktestRow[]): BacktestSummary[] {
  return rows.map((r) => {
    const first = r.flags.find((f) => f.signals.length);
    return {
      id: r.id, title: r.title, date: r.date, releases: r.releases, flagged: r.flagged,
      signals: [...new Set(r.flags.flatMap((f) => f.signals))].sort() as GuardSignal[],
      ...(first ? { example: { release: `${first.name}@${first.version}`, reasons: reasons(first) } } : {}),
    };
  });
}
