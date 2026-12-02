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
import { ROOT_KEY, type PackageNode } from "./lockfile";

const REGISTRY = "https://registry.npmjs.org";

export type MaintainerSource = "collaborators" | "latest";
export interface FetchProgress { done: number; total: number; failed: number; cached?: number }
export type Publishers = { maintainers: string[]; license?: string };
// Answers kept between visits (the browser passes one backed by localStorage),
// so a second look at the same project does not ask npm again.
export interface PublisherCache {
  get(name: string): Publishers | undefined;
  set(name: string, info: Publishers): void;
}

const encodeName = (name: string) => name.replace("/", "%2F");

async function getJson(fetchImpl: typeof fetch, url: string, signal?: AbortSignal): Promise<unknown | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetchImpl(url, { signal });
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
        continue;
      }
      if (!res.ok) return null; // private, unpublished or unknown package
      return await res.json();
    } catch (e) {
      // A refused connection (offline, blocked) will not get better in a second:
      // give up on this package and let the caller count it as failed.
      if ((e as Error).name === "AbortError") throw e;
      return null;
    }
  }
  return null;
}

export async function lookupPublishers(
  name: string,
  source: MaintainerSource,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Publishers | null> {
  if (source === "collaborators") {
    const doc = (await getJson(fetchImpl, `${REGISTRY}/-/package/${encodeName(name)}/collaborators`, signal)) as Record<string, string> | null;
    if (!doc) return null;
    return { maintainers: Object.entries(doc).filter(([, perm]) => perm === "write").map(([user]) => user).sort() };
  }
  const doc = (await getJson(fetchImpl, `${REGISTRY}/${encodeName(name)}/latest`, signal)) as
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
  } = {},
): Promise<Maintainers> {
  const { source = "latest", concurrency = 20, onProgress, fetchImpl = fetch, signal, cache } = options;
  const byName = new Map<string, PackageNode[]>();
  for (const p of packages) {
    if (p.key === ROOT_KEY || p.workspace) continue; // the project's own code, not on npm
    byName.set(p.name, [...(byName.get(p.name) ?? []), p]);
  }
  const names = [...byName.keys()];
  const out: Maintainers = {};
  const progress: FetchProgress = { done: 0, total: names.length, failed: 0, cached: 0 };

  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++];
      let info: Publishers | null | undefined = cache?.get(name);
      if (info) progress.cached!++;
      else {
        info = await lookupPublishers(name, source, fetchImpl, signal);
        if (info) cache?.set(name, info);
      }
      if (info) {
        // One list for every installed version of the name. The licence stays
        // the one the lockfile recorded for that version, when it has one.
        for (const p of byName.get(name)!) {
          out[p.key] = { maintainers: info.maintainers, ...(p.license || info.license ? { license: p.license || info.license } : {}) };
        }
      } else {
        progress.failed++;
      }
      progress.done++;
      onProgress?.({ ...progress });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker));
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
  options: { concurrency?: number; onProgress?: (p: FetchProgress) => void; fetchImpl?: typeof fetch; signal?: AbortSignal; cache?: ReleaseCache } = {},
): Promise<Releases> {
  const { concurrency = 20, onProgress, fetchImpl = fetch, signal, cache } = options;
  const todo = packages.filter((p) => p.key !== ROOT_KEY && !p.workspace && p.version);
  const out: Releases = {};
  const progress: FetchProgress = { done: 0, total: todo.length, failed: 0, cached: 0 };
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      let r = cache?.get(p.key) ?? null;
      if (r) progress.cached!++;
      else {
        r = releaseFacts(await getJson(fetchImpl, `${REGISTRY}/${encodeName(p.name)}/${encodeURIComponent(p.version)}`, signal));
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
