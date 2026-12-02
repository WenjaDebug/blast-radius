// npm answers kept in localStorage, so opening the same project again (or
// another project sharing most packages) does not ask npm again.
// Storage can be missing or full (private windows, quotas); then nothing is
// cached and every lookup goes to npm as before.
import type { PublisherCache, Publishers, Release, ReleaseCache } from "./core/npmMeta";

const DAY = 24 * 60 * 60 * 1000;

function localCache<T>(key: string, maxAge: number): { get(k: string): T | undefined; set(k: string, v: T): void; flush(): void } {
  let data: Record<string, [savedAt: number, value: T]> = {};
  try {
    data = JSON.parse(localStorage.getItem(key) ?? "{}");
  } catch {
    data = {};
  }
  const now = Date.now();
  for (const [k, [at]] of Object.entries(data)) if (now - at > maxAge) delete data[k];
  let dirty = false;
  return {
    get: (k) => data[k]?.[1],
    set(k, v) {
      data[k] = [Date.now(), v];
      dirty = true;
    },
    flush() {
      if (!dirty) return;
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch {
        /* storage full or blocked: keep working without a cache */
      }
      dirty = false;
    },
  };
}

// Who can publish a name changes now and then: keep it for a day.
export const localPublisherCache = (): PublisherCache & { flush(): void } => localCache<Publishers>("keyholders:npm-latest:v2", DAY);

// A published version never changes; a month keeps the store from growing forever.
export const localReleaseCache = (): ReleaseCache & { flush(): void } => localCache<Release>("keyholders:npm-release:v1", 30 * DAY);

// When npm does not answer (rate limit, filter), account lists for the names
// it skipped come from public/examples/accounts-pool.json: the latest-release
// maintainers of about 10,000 package names, as of the day it was built
// (scripts/build-account-pool.ts). Loaded only when needed.
let pool: Promise<{ takenAt: string; packages: Record<string, string[]> } | null> | null = null;
export const poolDate = async (): Promise<string | undefined> => (await pool)?.takenAt;
export async function poolFallback(names: string[]): Promise<Record<string, Publishers>> {
  pool ??= fetch(`${import.meta.env.BASE_URL}examples/accounts-pool.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const p = await pool;
  const out: Record<string, Publishers> = {};
  if (p) for (const n of names) if (p.packages[n]) out[n] = { maintainers: p.packages[n] };
  return out;
}
