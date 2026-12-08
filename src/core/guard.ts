// The release guard in Relate. Every release of the packages in question
// becomes a node, uploaded by an account:
//
//   (:Person)-[:UPLOADED]->(:Release {name, version, line, at, attested, pre, script, bad, candidate})
//
// and one Cypher statement compares each candidate release (a version an
// update brings) with the releases before it. When the project's graph is
// in the same database, the uploaders are the same Person nodes as the
// keyholders, and each flag comes with its reach in the project.
//
// Signals (facts, not a verdict). The first four are described in
// src/core/history.ts; the last three were added on 6 Dec 2026, with the
// thresholds fixed in the same commit as the held-out list (5b17922):
//   provenance-dropped, new-uploader, key-woke, dormant
//   lines-at-once         another release line of the same package was released
//                         in the three hours before (attackers spray every line
//                         so every version range picks one up: ua-parser-js, vant),
//                         and the package had never done that before (v3, see
//                         docs/backtest.md: without that condition, one release
//                         in ten was flagged)
//   install-script-added  it runs a script at install that the release before it
//                         on the line did not (rspack, nx, coa)
//   young-dependency      it adds a dependency whose package is less than 30 days
//                         old (axios: plain-crypto-js, a day old)
import { ROOT_KEY, type DependencyGraph } from "./lockfile";
import type { GraphDb } from "./graphdb";
import { fetchLogs, type VersionLog } from "./history";

export type GuardSignal =
  | "provenance-dropped" | "new-uploader" | "key-woke" | "dormant"
  | "lines-at-once" | "install-script-added" | "young-dependency";

export const GUARD_TEXT: Record<GuardSignal, string> = {
  "provenance-dropped": "came without the provenance the release before it had",
  "new-uploader": "uploaded by an account that never released this package before, or only in the last 90 days",
  "key-woke": "uploaded by an account that had not released this package for two years or more",
  dormant: "the first release after two years or more of silence",
  "lines-at-once": "released within three hours of a release of an older or newer version of the same package, which it had never done before",
  "install-script-added": "runs a script at install time that the release before it did not",
  "young-dependency": "adds a dependency whose package is less than 30 days old",
};

// What a report says about a release npm has removed (the version's document
// is gone, its time stays).
export interface ReleaseFacts { by?: string; attested?: boolean; script?: boolean; youngDep?: string }
export interface Candidate { name: string; version: string; facts?: ReleaseFacts }

export interface GuardFlag {
  name: string;
  version: string;
  at: string | null;
  by: string | null;
  signals: GuardSignal[];
  prev: string | null; // the release before it on its line
  lastMine: string | null; // the uploader's previous release of this package
  lastAny: string | null; // the package's previous release
  otherLines: string[];
  youngDep: string | null;
  reach: number | null; // packages in the project that run it (null: not in the project graph)
}

const lineOf = (v: string) => {
  const [a, b] = v.split(".");
  return a === "0" ? `0.${b}` : a;
};

// Writes the releases of these packages (replacing earlier ones) and marks the
// candidates. `bad`: releases of the same attack (candidates included), left
// out of the history every candidate is compared with (the backtest).
export function loadReleases(g: GraphDb, logs: Record<string, VersionLog>, candidates: Candidate[], bad: Set<string> = new Set()): void {
  g.run("MATCH (r:Release) DETACH DELETE r");
  g.run("CREATE INDEX release_name IF NOT EXISTS FOR (r:Release) ON (r.name)");
  const cand = new Map(candidates.map((c) => [`${c.name}@${c.version}`, c]));
  const rows: Array<Record<string, unknown>> = [];
  for (const [name, log] of Object.entries(logs)) {
    for (const e of log) {
      const key = `${name}@${e.v}`;
      const c = cand.get(key);
      const f = c?.facts ?? {};
      rows.push({
        name, version: e.v, line: lineOf(e.v), at: e.at, pre: e.v.includes("-"),
        by: f.by ?? e.by ?? null,
        attested: f.attested ?? e.attested,
        script: f.script ?? !!e.script,
        youngDep: f.youngDep ?? null,
        bad: bad.has(key), candidate: !!c,
      });
    }
  }
  // In batches: Relate's native client caps the parameters of one statement at 16 MB.
  for (let i = 0; i < rows.length; i += 5000) {
    g.run(
      `UNWIND $rows AS r
       CREATE (x:Release {name: r.name, version: r.version, line: r.line, at: datetime(r.at), pre: r.pre, attested: r.attested,
         script: r.script, youngDep: r.youngDep, bad: r.bad, candidate: r.candidate})
       WITH x, r WHERE r.by IS NOT NULL
       MERGE (m:Person {name: r.by})
       CREATE (m)-[:UPLOADED]->(x)`,
      { rows: rows.slice(i, i + 5000) },
    );
  }
  g.run(MULTI_QUERY);
}

// multi: another release line of the package got a release in the three
// hours before this one. Written as a property so the guard can ask whether
// the package has done that before (a team that backports to old lines does).
// Prereleases and the attack's own releases do not count. Only the packages
// with a release to check need it.
export const MULTI_QUERY = `
  MATCH (c:Release {candidate: true})
  WITH DISTINCT c.name AS name
  MATCH (r:Release {name: name}) WHERE NOT r.pre AND NOT r.bad
  WITH name, r ORDER BY r.at
  WITH name, collect(r) AS rs
  UNWIND range(0, size(rs) - 1) AS i
  WITH rs, i, rs[i].at - duration({hours: 3}) AS since
  WITH rs[i] AS r, [j IN range(0, i - 1) WHERE rs[j].at >= since AND rs[j].at < rs[i].at AND rs[j].line <> rs[i].line] AS hits
  SET r.multi = size(hits) > 0`;

export const GUARD_QUERY = `
  MATCH (c:Release {candidate: true})
  OPTIONAL MATCH (u:Person)-[:UPLOADED]->(c)
  CALL (c) {
    OPTIONAL MATCH (p:Release {name: c.name}) WHERE p.at < c.at AND NOT p.bad
    RETURN count(p) AS prior, max(p.at) AS lastAny, min(p.at) AS firstAny
  }
  CALL (c) {
    OPTIONAL MATCH (p:Release {name: c.name}) WHERE p.at < c.at AND NOT p.bad AND NOT p.pre
    WITH p ORDER BY CASE WHEN p.line = c.line THEN 1 ELSE 0 END DESC, p.at DESC LIMIT 1
    RETURN p.version AS prev, p.attested AS prevAttested, p.script AS prevScript
  }
  CALL (c, u) {
    OPTIONAL MATCH (u)-[:UPLOADED]->(p:Release {name: c.name}) WHERE p.at < c.at AND NOT p.bad
    RETURN min(p.at) AS firstMine, max(p.at) AS lastMine, count(p) AS mine
  }
  CALL (c) {
    OPTIONAL MATCH (o:Release {name: c.name})
    WHERE NOT o.pre AND NOT c.pre AND o.line <> c.line AND o.at <= c.at AND o.at >= c.at - duration({hours: 3})
    RETURN collect(DISTINCT o.line) AS otherLines
  }
  CALL (c) {
    OPTIONAL MATCH (k:Package {name: c.name, version: c.version})
    OPTIONAL MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
    WHERE x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
    RETURN CASE WHEN count(k) = 0 THEN null ELSE count(DISTINCT x) END AS reach
  }
  WITH c, u, prior, lastAny, firstAny, prev, prevAttested, prevScript, firstMine, lastMine, mine, otherLines, reach,
    u IS NOT NULL AND NOT c.attested AS manual
  WITH c, u, prev, lastAny, lastMine, otherLines, reach, prior, [s IN [
    CASE WHEN prior > 0 AND NOT c.attested AND prevAttested THEN 'provenance-dropped' END,
    CASE WHEN prior > 0 AND manual AND (mine = 0 OR (
      firstAny < c.at - duration({years: 2}) AND firstMine >= c.at - duration({days: 90})
      AND EXISTS { MATCH (o:Person)-[:UPLOADED]->(q:Release {name: c.name}) WHERE o <> u AND q.at < c.at AND NOT q.bad }
    )) THEN 'new-uploader' END,
    CASE WHEN prior > 0 AND manual AND mine > 0 AND lastMine < c.at - duration({years: 2}) THEN 'key-woke' END,
    CASE WHEN prior > 0 AND NOT c.attested AND lastAny < c.at - duration({years: 2}) THEN 'dormant' END,
    CASE WHEN prior > 0 AND size(otherLines) > 0 AND NOT EXISTS {
      MATCH (q:Release {name: c.name}) WHERE q.multi AND NOT q.bad AND q.at < c.at - duration({hours: 3})
    } THEN 'lines-at-once' END,
    CASE WHEN prior > 0 AND c.script AND NOT coalesce(prevScript, false) THEN 'install-script-added' END,
    CASE WHEN c.youngDep IS NOT NULL THEN 'young-dependency' END
  ] WHERE s IS NOT NULL] AS signals
  RETURN c.name AS name, c.version AS version, toString(c.at) AS at, u.name AS by, signals, prev,
    CASE WHEN lastMine IS NULL THEN null ELSE toString(lastMine) END AS lastMine,
    CASE WHEN lastAny IS NULL THEN null ELSE toString(lastAny) END AS lastAny,
    otherLines, c.youngDep AS youngDep, reach
  ORDER BY size(signals) DESC, coalesce(reach, 0) DESC, name, version`;

export function runGuard(g: GraphDb): GuardFlag[] {
  return g.run<GuardFlag>(GUARD_QUERY);
}

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "?");
// The facts behind each signal, in words a reader can check on npm.
export function reasons(f: GuardFlag): string[] {
  return f.signals.map((s) => {
    switch (s) {
      case "provenance-dropped": return `${f.prev} came with provenance; ${f.version} did not.`;
      case "new-uploader": return f.lastMine ? `The uploading account first released ${f.name} less than 90 days before, on a package older than two years.` : `The uploading account had never released ${f.name} before.`;
      case "key-woke": return `The uploading account had last released ${f.name} on ${day(f.lastMine)}.`;
      case "dormant": return `${f.name} had no release since ${day(f.lastAny)}.`;
      case "lines-at-once": return `Version${f.otherLines.length > 1 ? "s" : ""} ${f.otherLines.map((l) => `${l}.x`).join(", ")} also got a release in the three hours before.`;
      case "install-script-added": return `${f.version} runs a script at install; ${f.prev} did not.`;
      case "young-dependency": return `It adds ${f.youngDep}, a package less than 30 days old.`;
    }
  });
}

// The dependencies a version adds over the release before it on its line.
export function addedDeps(log: VersionLog, version: string): string[] {
  const i = log.findIndex((e) => e.v === version);
  if (i < 0) return [];
  const line = (v: string) => (v.startsWith("0.") ? v.split(".").slice(0, 2).join(".") : v.split(".")[0]);
  const prev = [...log.slice(0, i)].reverse().find((e) => !e.v.includes("-") && line(e.v) === line(version)) ?? log[i - 1];
  if (!prev) return [];
  const had = new Set(prev.deps ?? []);
  return (log[i].deps ?? []).filter((d) => !had.has(d));
}

// The guard on an update: `fresh` are the versions the update brings, `g` an
// empty database. The project graph goes in first, so the uploaders meet the
// keyholders and every flag carries its reach. Fills `logs` (and fetches the
// creation date of each added dependency for young-dependency).
export async function guardUpdate(
  g: GraphDb,
  project: DependencyGraph,
  fresh: Array<{ key: string; name: string; version: string }>,
  logs: Record<string, VersionLog>,
  fetch: (names: string[]) => Promise<Record<string, VersionLog>> = fetchLogs,
): Promise<{ checked: number; flagged: GuardFlag[] }> {
  const need = [...new Set(fresh.map((p) => p.name))].filter((n) => !logs[n]);
  if (need.length) Object.assign(logs, await fetch(need));
  const adds = fresh.flatMap((p) => addedDeps(logs[p.name] ?? [], p.version).map((d) => [p, d] as const));
  const born: Record<string, string> = {};
  const unknown = [...new Set(adds.map(([, d]) => d))].filter((d) => !logs[d]);
  const got = unknown.length ? await fetch(unknown) : {};
  for (const d of new Set(adds.map(([, d]) => d))) {
    const l = logs[d] ?? got[d];
    if (l?.length) born[d] = l[0].at;
  }
  const young: Record<string, string> = {};
  for (const [p, d] of adds) {
    const at = logs[p.name]?.find((e) => e.v === p.version)?.at;
    if (at && born[d] && Date.parse(at) - Date.parse(born[d]) < 30 * 86_400_000) young[p.key] = d;
  }
  g.load(project);
  const names = [...new Set(fresh.map((p) => p.name))];
  loadReleases(g, Object.fromEntries(names.map((n) => [n, logs[n] ?? []])), fresh.map((p) => ({ name: p.name, version: p.version, ...(young[p.key] ? { facts: { youngDep: young[p.key] } } : {}) })));
  return { checked: fresh.length, flagged: runGuard(g).filter((f) => f.signals.length) };
}
