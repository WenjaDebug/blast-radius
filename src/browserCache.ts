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
