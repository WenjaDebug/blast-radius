// Looks up who can publish each package on the public npm registry.
//
// Two sources, one per package name (not per version):
//  - "collaborators": registry.npmjs.org/-/package/<name>/collaborators lists
//    the accounts with write access today. Exact, but the registry sends no
//    CORS header for it, so only Node (the snapshot script) can use it.
//  - "latest": the `maintainers` of registry.npmjs.org/<name>/latest, i.e.
//    who could publish when the latest version came out. Works in the browser
//    (`Access-Control-Allow-Origin: *`) and is close to today's list.
// A version's own document is NOT used: its `maintainers` are frozen at the
// time that version was published (debug@2.6.9 does not list today's owner).
//
// Only npm usernames are kept. The registry also returns e-mail addresses;
// they are dropped here on purpose and never stored or shown.

import type { Maintainers } from "./graphdb";
import { onRegistry, type PackageNode } from "./lockfile";

const REGISTRY = "https://registry.npmjs.org";

export type MaintainerSource = "collaborators" | "latest";
export interface FetchProgress {
  done: number; total: number; failed: number; cached?: number; fromSnapshot?: number;
  // The slow second pass over names npm skipped, and how long npm asked to
  // wait, so the page can say why the count stands still.
  retry?: { done: number; total: number };
  waitMs?: number;
}
export type Publishers = { maintainers: string[]; license?: string };
// Answers kept between visits (the browser passes one backed by localStorage),
// so a second look at the same project does not ask npm again.
export interface PublisherCache {
  get(name: string): Publishers | undefined;
  set(name: string, info: Publishers): void;
}

const encodeName = (name: string) => name.replace("/", "%2F");

// npm's CDN answers too many requests with 429 and a Retry-After. One gate
// per lookup run: when any request is told to wait, every worker waits with
// it, instead of each one hammering on and failing on its own.
export class RateGate {
  private until = 0;
  private holds = 0;
  // npm asked to wait longer than is worth waiting, or kept asking: the rest
  // of this run does not ask again (the caller falls back to its snapshot).
  closed = false;
  // Told each time npm asks to wait, with how long.
  onWait?: (ms: number) => void;
  private readonly maxWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  constructor(maxWaitMs = 20_000, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.maxWaitMs = maxWaitMs;
    this.sleep = sleep;
  }
  async ready(): Promise<void> {
    const wait = this.until - Date.now();
    if (wait > 0) await this.sleep(wait);
  }
  // A Retry-After in seconds or an HTTP date; without one, back off by attempt.
  hold(retryAfter: string | null, attempt: number): void {
    let ms = 1000 * 2 ** attempt;
    if (retryAfter) {
      const secs = Number(retryAfter);
      ms = Number.isFinite(secs) ? secs * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now()) || ms;
    }
    if (ms > 3 * this.maxWaitMs || ++this.holds > 20) this.closed = true;
    this.until = Math.max(this.until, Date.now() + Math.min(ms, this.maxWaitMs));
    this.onWait?.(this.closed ? 0 : this.until - Date.now());
  }
}

async function getJson(fetchImpl: typeof fetch, url: string, signal?: AbortSignal, gate = new RateGate(), attempts = 4): Promise<unknown | null> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (gate.closed) return null;
    await gate.ready();
    if (gate.closed) return null;
    try {
      const res = await fetchImpl(url, { signal });
      if (res.status === 429 || res.status >= 500) {
        gate.hold(res.headers?.get?.("retry-after") ?? null, attempt);
        continue;
      }
      if (!res.ok) return null; // private, unpublished or unknown package
      return await res.json();
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      // A dropped connection gets one more try a second later; a blocked
      // registry fails again at once, and the caller counts it as failed.
      if (attempt >= 1) return null;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return null;
}

export async function lookupPublishers(
  name: string,
  source: MaintainerSource,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
  gate?: RateGate,
): Promise<Publishers | null> {
  if (source === "collaborators") {
    const doc = (await getJson(fetchImpl, `${REGISTRY}/-/package/${encodeName(name)}/collaborators`, signal, gate)) as Record<string, string> | null;
    if (!doc) return null;
    return { maintainers: Object.entries(doc).filter(([, perm]) => perm === "write").map(([user]) => user).sort() };
  }
  const doc = (await getJson(fetchImpl, `${REGISTRY}/${encodeName(name)}/latest`, signal, gate)) as
    | { maintainers?: Array<{ name?: string }>; license?: string | { type?: string } }
    | null;
  if (!doc) return null;
  const maintainers = (doc.maintainers ?? []).map((m) => m?.name).filter((n): n is string => !!n).sort();
  const license = typeof doc.license === "string" ? doc.license : doc.license?.type;
  return { maintainers, ...(license ? { license } : {}) };
}

export async function fetchMaintainers(
  packages: PackageNode[],
  options: {
    source?: MaintainerSource;
    concurrency?: number;
    onProgress?: (p: FetchProgress) => void;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    cache?: PublisherCache;
    // Asked for the names npm did not answer, after a last slow pass: an
    // older record (the page passes its bundled snapshot), counted apart.
    fallback?: (names: string[]) => Promise<Record<string, Publishers>>;
    gate?: RateGate;
    // The slow second pass stops after this long; the rest go to the fallback.
    slowPassMs?: number;
  } = {},
): Promise<Maintainers> {
  const { source = "latest", concurrency = 12, onProgress, fetchImpl = fetch, signal, cache, fallback, gate = new RateGate(), slowPassMs = 15_000 } = options;
  const byName = new Map<string, PackageNode[]>();
  for (const p of packages) {
    if (!onRegistry(p)) continue; // the project's own code, or not from npm (git, URL, file)
    byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  }
  const names = [...byName.keys()];
  const out: Maintainers = {};
  const progress: FetchProgress = { done: 0, total: names.length, failed: 0, cached: 0 };

  const keep = (name: string, info: Publishers) => {
    // One list for every installed version of the name. The licence stays
    // the one the lockfile recorded for that version, when it has one.
    for (const p of byName.get(name)!) {
      out[p.key] = { maintainers: info.maintainers, ...(p.license || info.license ? { license: p.license || info.license } : {}) };
    }
  };
  const missed: string[] = [];
  let answered = 0;
  gate.onWait = (ms) => onProgress?.({ ...progress, waitMs: ms });
  const run = async (list: string[], width: number, onMiss: (name: string) => void, first: boolean, deadline = Infinity) => {
    let next = 0;
    let misses = 0;
    const worker = async () => {
      while (next < list.length) {
        if (Date.now() >= deadline) {
          while (next < list.length) onMiss(list[next++]);
          break;
        }
        // A registry that has not answered once in the first dozen tries is
        // blocked from here: stop asking instead of waiting on every package.
        if (!answered && misses >= 12) {
          while (next < list.length) {
            onMiss(list[next++]);
            if (first) progress.done++;
          }
          break;
        }
        const name = list[next++];
        let info: Publishers | null | undefined = cache?.get(name);
        if (info) progress.cached!++;
        else {
          info = await lookupPublishers(name, source, fetchImpl, signal, gate);
          if (info) cache?.set(name, info);
        }
        if (info) {
          answered++;
          keep(name, info);
        } else {
          misses++;
          onMiss(name);
        }
        if (first) progress.done++;
        else progress.retry!.done++;
        onProgress?.({ ...progress });
      }
    };
    await Promise.all(Array.from({ length: Math.min(width, list.length) }, worker));
  };
  await run(names, concurrency, (n) => missed.push(n), true);
  // Names that failed in the crowd get one more chance, two at a time.
  const still: string[] = [];
  if (missed.length && missed.length < names.length && !gate.closed) {
    progress.retry = { done: 0, total: missed.length };
    onProgress?.({ ...progress });
    await run(missed, 2, (n) => still.push(n), false, Date.now() + slowPassMs);
    progress.retry = undefined;
  } else still.push(...missed);
  progress.failed = still.length;
  if (still.length && fallback) {
    const old = await fallback(still).catch(() => ({} as Record<string, Publishers>));
    for (const n of still) if (old[n]) keep(n, old[n]);
    progress.fromSnapshot = still.filter((n) => old[n]).length;
    progress.failed -= progress.fromSnapshot;
  }
  onProgress?.({ ...progress });
  return out;
}

// How one installed version reached the registry, from
// registry.npmjs.org/<name>/<version> (CORS allowed). Facts, not a verdict:
//  - publisher: the npm account that uploaded it (`_npmUser`). Absent when it
//    came through trusted publishing, where a CI workflow publishes with a
//    short-lived identity instead of an account's token.
//  - trusted: published through npm trusted publishing (OIDC).
//  - provenance: a signed, public record of the repository and workflow that
//    built it (`dist.attestations`).
// E-mail addresses in `_npmUser` are dropped here, as for maintainers.
export interface Release { publisher?: string; trusted: boolean; provenance: boolean }
export type Releases = Record<string, Release>; // name@version -> facts
export interface ReleaseCache { get(key: string): Release | undefined; set(key: string, r: Release): void }

export function releaseFacts(doc: unknown): Release | null {
  if (!doc || typeof doc !== "object") return null;
  const d = doc as { _npmUser?: { name?: string; trustedPublisher?: unknown }; dist?: { attestations?: { provenance?: unknown } } };
  const trusted = !!d._npmUser?.trustedPublisher;
  const provenance = !!d.dist?.attestations?.provenance;
  const publisher = !trusted && typeof d._npmUser?.name === "string" ? d._npmUser.name : undefined;
  return { ...(publisher ? { publisher } : {}), trusted, provenance };
}

export async function fetchReleases(
  packages: PackageNode[],
  options: { concurrency?: number; onProgress?: (p: FetchProgress) => void; fetchImpl?: typeof fetch; signal?: AbortSignal; cache?: ReleaseCache; gate?: RateGate } = {},
): Promise<Releases> {
  const { concurrency = 8, onProgress, fetchImpl = fetch, signal, cache, gate = new RateGate() } = options;
  const todo = packages.filter((p) => onRegistry(p) && p.version);
  const out: Releases = {};
  const progress: FetchProgress = { done: 0, total: todo.length, failed: 0, cached: 0 };
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      let r = cache?.get(p.key) ?? null;
      if (r) progress.cached!++;
      else {
        r = releaseFacts(await getJson(fetchImpl, `${REGISTRY}/${encodeName(p.name)}/${encodeURIComponent(p.version)}`, signal, gate));
        if (r) cache?.set(p.key, r); // a published version never changes
      }
      if (r) out[p.key] = r;
      else progress.failed++;
      progress.done++;
      onProgress?.({ ...progress });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return out;
}
