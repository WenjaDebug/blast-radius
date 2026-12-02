// npm publisher lists kept in localStorage for a day, so opening the same
// project again (or another project sharing most packages) is instant.
// Storage can be missing or full (private windows, quotas); then nothing is
// cached and every lookup goes to npm as before.
import type { PublisherCache, Publishers } from "./core/npmMeta";

const KEY = "keyholders:npm-latest:v1";
const DAY = 24 * 60 * 60 * 1000;

type Stored = Record<string, [savedAt: number, maintainers: string[], license?: string]>;

export function localPublisherCache(): PublisherCache & { flush(): void } {
  let data: Stored = {};
  try {
    data = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Stored;
  } catch {
    data = {};
  }
  const now = Date.now();
  for (const [name, [at]] of Object.entries(data)) if (now - at > DAY) delete data[name];
  let dirty = false;
  return {
    get(name) {
      const hit = data[name];
      return hit ? ({ maintainers: hit[1], ...(hit[2] ? { license: hit[2] } : {}) } satisfies Publishers) : undefined;
    },
    set(name, info) {
      data[name] = info.license ? [Date.now(), info.maintainers, info.license] : [Date.now(), info.maintainers];
      dirty = true;
    },
    flush() {
      if (!dirty) return;
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch {
        /* storage full or blocked: keep working without a cache */
      }
      dirty = false;
    },
  };
}
