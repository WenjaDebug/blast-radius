// Fetches who can publish each package version from the public npm registry.
// The per-version document (registry.npmjs.org/<name>/<version>) is 1-4 KB
// and carries `maintainers` and `license`. The registry sends
// `Access-Control-Allow-Origin: *`, so this runs in the browser as well.
//
// Only npm usernames are kept. The registry also returns e-mail addresses;
// they are dropped here on purpose and never stored or shown.

import type { Maintainers } from "./graphdb";
import { ROOT_KEY, type PackageNode } from "./lockfile";

const REGISTRY = "https://registry.npmjs.org";

export interface FetchProgress { done: number; total: number; failed: number }

export async function fetchMaintainers(
  packages: PackageNode[],
  options: {
    concurrency?: number;
    onProgress?: (p: FetchProgress) => void;
    cache?: Maintainers; // already known entries are not fetched again
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
  } = {},
): Promise<Maintainers> {
  const { concurrency = 8, onProgress, cache = {}, fetchImpl = fetch, signal } = options;
  const todo = packages.filter((p) => p.key !== ROOT_KEY && !cache[p.key]);
  const out: Maintainers = { ...cache };
  const progress: FetchProgress = { done: 0, total: todo.length, failed: 0 };

  const one = async (p: PackageNode) => {
    const url = `${REGISTRY}/${p.name.replace("/", "%2F")}/${encodeURIComponent(p.version)}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetchImpl(url, { signal });
        if (res.status === 429 || res.status >= 500) {
          await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
          continue;
        }
        if (!res.ok) break; // private or unpublished package: leave it unknown
        const doc = await res.json();
        const maintainers = Array.isArray(doc.maintainers)
          ? doc.maintainers.map((m: { name?: string }) => m?.name).filter(Boolean)
          : [];
        const license = typeof doc.license === "string" ? doc.license : doc.license?.type;
        out[p.key] = { maintainers, ...(license ? { license } : {}) };
        progress.done++;
        onProgress?.({ ...progress });
        return;
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
      }
    }
    progress.failed++;
    progress.done++;
    onProgress?.({ ...progress });
  };

  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (next < todo.length) await one(todo[next++]);
  });
  await Promise.all(workers);
  return out;
}
