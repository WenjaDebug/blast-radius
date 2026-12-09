import { count } from "./plural";
// How each key has been used: the release history of every package, per npm
// account, with dates. Two questions rest on it.
//
//  - Sleeping keys: accounts that can publish a package you run but have not
//    released any of your packages for years, or never. A key nobody uses is
//    a key nobody watches: in November 2021 the npm accounts behind `coa` and
//    `rc` (no release for three years) were taken over and used to publish
//    malware.
//  - The release guard: how a new version reached npm, compared with the
//    package's own history. Three facts, each checkable by anyone in the
//    registry, none a verdict:
//      provenance-dropped  the release before it on the same major line came
//                          with a build record (provenance or trusted
//                          publishing); this one did not (axios 1.14.1).
//      new-uploader        uploaded by an account that never released this
//                          package before, or first did less than 90 days
//                          ago on a package older than two years (the new
//                          owner of event-stream).
//      key-woke            uploaded by an account whose last release of this
//                          package is two years old or more (chalk 5.6.1).
//      dormant             the package had no release for two years or more
//                          (coa, rc, ansi-styles, is).
//
// Data: the full package document of registry.npmjs.org/<name> lists every
// version with `_npmUser` (who uploaded it) and `time`. Removed versions keep
// their time but lose the rest; the backtest supplies those from public
// reports. Only account names are kept; e-mail addresses are dropped.

export interface VersionEvent {
  v: string;
  at: string; // ISO time of the upload
  by?: string; // npm account that uploaded it; absent under trusted publishing or when unknown
  attested: boolean; // provenance or trusted publishing
  removed?: boolean; // npm keeps the time of a removed version, nothing else
  script?: boolean; // has a preinstall, install or postinstall script
  deps?: string[]; // names of its dependencies
}
export type VersionLog = VersionEvent[]; // sorted by time

// What the graph holds per package name: the accounts that released it, when
// first and last, how many releases, how many with a build record.
export interface KeyUse { first: string; last: string; releases: number; attested: number }
export interface NameHistory {
  created?: string;
  lastRelease?: string;
  releases: number;
  attested: number;
  keys: Record<string, KeyUse>;
}
export type History = Record<string, NameHistory>; // package name -> history

const DAY = 86_400_000;
export const SLEEP_YEARS = 2;
const SLEEP_MS = SLEEP_YEARS * 365 * DAY;

// Parses a full npm package document. Versions with no time are skipped;
// versions with a time but no document (removed) are kept without uploader.
export function logFromPackument(doc: unknown): VersionLog {
  if (!doc || typeof doc !== "object") return [];
  const d = doc as {
    time?: Record<string, string>;
    versions?: Record<string, { _npmUser?: { name?: string; trustedPublisher?: unknown }; dist?: { attestations?: unknown }; scripts?: Record<string, unknown>; dependencies?: Record<string, unknown> }>;
  };
  const out: VersionLog = [];
  for (const [v, at] of Object.entries(d.time ?? {})) {
    if (v === "created" || v === "modified") continue;
    const doc = d.versions?.[v];
    const trusted = !!doc?._npmUser?.trustedPublisher;
    const by = !trusted && typeof doc?._npmUser?.name === "string" ? doc._npmUser.name : undefined;
    const sc = doc?.scripts ?? {};
    const script = ["preinstall", "install", "postinstall"].some((k) => typeof sc[k] === "string");
    const deps = doc?.dependencies ? Object.keys(doc.dependencies).sort() : [];
    out.push({
      v, at, ...(by ? { by } : {}), attested: trusted || !!doc?.dist?.attestations,
      ...(doc ? {} : { removed: true }), ...(script ? { script: true } : {}), ...(deps.length ? { deps } : {}),
    });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

const isPre = (v: string) => v.includes("-");
// The release line: the major version, or major.minor below 1.0.0 (semver
// treats 0.2 and 0.3 as different lines).
const major = (v: string) => {
  const [a, b] = v.split(".");
  return a === "0" ? `0.${b}` : a;
};
const NEW_HANDS_MS = 90 * DAY;

// The history as it stood at `asOf` (default: everything). Pre-releases
// count as releases: a key used for a canary is a key in use.
export function historyOf(log: VersionLog, asOf?: string): NameHistory {
  const h: NameHistory = { releases: 0, attested: 0, keys: {} };
  for (const e of log) {
    if (asOf && e.at >= asOf) break;
    h.created ??= e.at;
    h.lastRelease = e.at;
    h.releases++;
    if (e.attested) h.attested++;
    if (!e.by) continue;
    const k = (h.keys[e.by] ??= { first: e.at, last: e.at, releases: 0, attested: 0 });
    k.last = e.at;
    k.releases++;
    if (e.attested) k.attested++;
  }
  return h;
}

export type Signal = "provenance-dropped" | "new-uploader" | "key-woke" | "dormant";
export interface ReleaseCheck {
  name: string;
  version: string;
  at?: string;
  by?: string;
  attested?: boolean;
  signals: Signal[];
  // The facts behind each signal, in words a reader can check on npm.
  reasons: string[];
}

const years = (ms: number) => { const y = (ms / (365 * DAY)).toFixed(1).replace(/\.0$/, ""); return `${y} ${y === "1" ? "year" : "years"}`; };
const day = (iso: string) => iso.slice(0, 10);

// Checks one release against the history before it. `override` fills in what
// npm no longer shows for a removed version (who uploaded it, whether it had a
// build record), from a public report.
export function checkRelease(
  name: string,
  log: VersionLog,
  version: string,
  override: { by?: string; attested?: boolean; at?: string } = {},
): ReleaseCheck {
  const found = log.find((e) => e.v === version);
  const at = override.at ?? found?.at;
  const by = override.by ?? found?.by;
  const attested = override.attested ?? found?.attested;
  const out: ReleaseCheck = { name, version, at, by, attested, signals: [], reasons: [] };
  if (!at) return out;
  const before = log.filter((e) => e.at < at);
  if (!before.length) return out; // a new package: the trust diff covers it
  // Provenance: compare with the latest release before it on the same major
  // line (an old line may never have had a build record).
  const line = before.filter((e) => major(e.v) === major(version) && !isPre(e.v));
  const prev = (line.length ? line : before)[(line.length ? line : before).length - 1];
  if (attested === false && prev.attested) {
    out.signals.push("provenance-dropped");
    out.reasons.push(`${prev.v} (${day(prev.at)}) came with provenance; ${version} did not.`);
  }
  if (by && !attested) {
    const mine = before.filter((e) => e.by === by);
    const oldPackage = Date.parse(at) - Date.parse(before[0].at) >= SLEEP_MS;
    if (!mine.length) {
      out.signals.push("new-uploader");
      out.reasons.push(`${by} had never released ${name} before.`);
    } else if (oldPackage && Date.parse(at) - Date.parse(mine[0].at) < NEW_HANDS_MS && before.some((e) => e.by && e.by !== by)) {
      // New hands on an old package: the event-stream pattern, where the
      // new owner's first release was harmless and the second was not.
      out.signals.push("new-uploader");
      out.reasons.push(`${by} first released ${name} on ${day(mine[0].at)}, ${count(Math.round((Date.parse(at) - Date.parse(mine[0].at)) / DAY), "day")} earlier; the package is ${years(Date.parse(at) - Date.parse(before[0].at))} old.`);
    } else {
      const last = mine[mine.length - 1];
      const gap = Date.parse(at) - Date.parse(last.at);
      if (gap >= SLEEP_MS) {
        out.signals.push("key-woke");
        out.reasons.push(`${by} last released ${name} on ${day(last.at)}, ${years(gap)} earlier.`);
      }
    }
  }
  const last = before[before.length - 1];
  const quiet = Date.parse(at) - Date.parse(last.at);
  if (quiet >= SLEEP_MS && !attested) {
    out.signals.push("dormant");
    out.reasons.push(`${name} had no release for ${years(quiet)} (last: ${last.v}, ${day(last.at)}).`);
  }
  return out;
}

export const SIGNAL_TEXT: Record<Signal, string> = {
  "provenance-dropped": "came without the build record the release before it had",
  "new-uploader": "uploaded by an account that never released this package before, or only in the last 90 days",
  "key-woke": "uploaded by an account that had not released this package for two years or more",
  dormant: "the first release after two years or more of silence",
};

// Fetches the full document of each name and keeps only the log. Heavy (a
// few MB for packages with thousands of versions), so the CLI and the
// snapshot scripts use it; the page reads snapshots.
export async function fetchLogs(
  names: string[],
  options: { concurrency?: number; fetchImpl?: typeof fetch; onProgress?: (done: number, total: number) => void } = {},
): Promise<Record<string, VersionLog>> {
  const { concurrency = 8, fetchImpl = fetch, onProgress } = options;
  const todo = [...new Set(names)];
  const out: Record<string, VersionLog> = {};
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < todo.length) {
      const name = todo[next++];
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await fetchImpl(`https://registry.npmjs.org/${name.replace("/", "%2F")}`);
          if (res.status === 429 || res.status >= 500) {
            await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
            continue;
          }
          if (res.ok) out[name] = logFromPackument(await res.json());
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        }
      }
      onProgress?.(++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return out;
}

export function historyFromLogs(logs: Record<string, VersionLog>, asOf?: string): History {
  const out: History = {};
  for (const [name, log] of Object.entries(logs)) out[name] = historyOf(log, asOf);
  return out;
}
