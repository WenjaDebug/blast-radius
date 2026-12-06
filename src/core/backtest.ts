// The backtest: each malicious release of src/data/takeovers.ts checked by the
// release guard against its package's history before it. Pure; the logs come
// from data/backtest/logs.json (written by scripts/backtest.ts), so the test
// and the docs give the same numbers offline.
import { checkRelease, type ReleaseCheck, type VersionLog } from "./history";
import type { Takeover } from "../data/takeovers";

export type CompactLog = Array<[v: string, at: string, by: string | null, attested: boolean]>;
export const fromCompact = (c: CompactLog): VersionLog => c.map(([v, at, by, attested]) => ({ v, at, ...(by ? { by } : {}), attested }));
export const toCompact = (l: VersionLog): CompactLog => l.map((e) => [e.v, e.at, e.by ?? null, e.attested]);

export interface BacktestRow {
  id: string;
  title: string;
  date: string;
  releases: number;
  flagged: number; // releases with at least one signal
  missing: number; // releases npm has no time for (left out)
  checks: ReleaseCheck[];
}

export function backtest(takeovers: Takeover[], logs: Record<string, CompactLog>): BacktestRow[] {
  return takeovers.map((t) => {
    const checks: ReleaseCheck[] = [];
    let missing = 0;
    const bad = new Set(t.releases.map((r) => `${r.name}@${r.version}`));
    for (const r of t.releases) {
      // The attacker's other releases are not history the guard should
      // learn from: each one is checked against the releases before the attack.
      const log = fromCompact(logs[r.name] ?? []).filter((e) => e.v === r.version || !bad.has(`${r.name}@${e.v}`));
      if (!log.some((e) => e.v === r.version)) { missing++; continue; }
      // The uploader and build record come from the reports: the removed
      // version's own document is gone, and with it what npm recorded.
      checks.push(checkRelease(r.name, log, r.version, { by: r.by, attested: r.attested ?? false }));
    }
    return { id: t.id, title: t.title, date: t.date, releases: checks.length, flagged: checks.filter((c) => c.signals.length).length, missing, checks };
  });
}

// The other side: ordinary releases. For every release in [from, to) of the
// given packages, the guard's signals. Pre-releases are left out (a lockfile
// rarely takes one).
export function noise(logs: Record<string, VersionLog>, from: string, to: string): { releases: number; flagged: ReleaseCheck[] } {
  let releases = 0;
  const flagged: ReleaseCheck[] = [];
  for (const [name, log] of Object.entries(logs)) {
    for (const e of log) {
      if (e.at < from || e.at >= to || e.v.includes("-")) continue;
      releases++;
      const c = checkRelease(name, log, e.v);
      if (c.signals.length) flagged.push(c);
    }
  }
  return { releases, flagged };
}

// What the page shows per takeover: counts, the signals, and one example.
export interface BacktestSummary {
  id: string; title: string; date: string; releases: number; flagged: number;
  signals: string[];
  example?: { release: string; reasons: string[] };
}
export function backtestSummary(rows: BacktestRow[]): BacktestSummary[] {
  return rows.map((r) => {
    const first = r.checks.find((c) => c.signals.length);
    return {
      id: r.id, title: r.title, date: r.date, releases: r.releases, flagged: r.flagged,
      signals: [...new Set(r.checks.flatMap((c) => c.signals))],
      ...(first ? { example: { release: `${first.name}@${first.version}`, reasons: first.reasons } } : {}),
    };
  });
}
