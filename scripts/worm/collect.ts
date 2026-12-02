// Shai-Hulud 2.0 (Nov 2025) as a people-and-packages graph, step 1: data.
// Input: the consolidated victim list (package, malicious versions, sources)
// that Datadog publishes from seven research teams. For every victim package it
// fetches npm's record: when each malicious version was published (npm keeps
// the time of removed versions), the maintainers, and the dependencies of the
// last clean version before the attack. For every maintainer it lists the other
// packages they maintain (npm search), with their dependencies as of the same
// cut-off. Everything is cached under the folder given as the first argument.
//   npx tsx scripts/worm/collect.ts <cache-dir>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("usage: collect.ts <cache-dir>");
mkdirSync(join(dir, "doc"), { recursive: true });
const LIST = "https://raw.githubusercontent.com/DataDog/indicators-of-compromise/main/shai-hulud-2.0/consolidated_iocs.csv";
const CUTOFF = "2025-11-24T00:00:00Z"; // before the first malicious publish of the wave

async function cached(file: string, url: string, accept?: string): Promise<any> {
  const f = join(dir, file);
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  for (let i = 0; ; i++) {
    const res = await fetch(url, accept ? { headers: { accept } } : {});
    if (res.status === 404) { writeFileSync(f, "null"); return null; }
    if (res.ok) { const j = await res.json(); writeFileSync(f, JSON.stringify(j)); return j; }
    if (i >= 8) throw new Error(`${url}: HTTP ${res.status}`);
    // npm's search API rate-limits; wait as long as it asks.
    const wait = Number(res.headers.get("retry-after")) * 1000 || 2000 * 2 ** Math.min(i, 5);
    await new Promise((r) => setTimeout(r, wait));
  }
}
const safe = (name: string) => name.replace(/\//g, "%2f");
const pool = async <T>(items: T[], n: number, fn: (x: T) => Promise<void>) => {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
};

// Packument reduced to what the analysis needs; the full document can be large.
async function record(name: string) {
  const f = join(dir, "doc", safe(name) + ".json");
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const doc = await (async () => {
    const res = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`);
    if (!res.ok) return null;
    return res.json();
  })().catch(() => null);
  let out = null;
  if (doc && doc.time) {
    const clean = Object.keys(doc.versions ?? {})
      .filter((v) => doc.time[v] && doc.time[v] < CUTOFF)
      .sort((a, b) => doc.time[a].localeCompare(doc.time[b]));
    const v = clean.at(-1);
    const m = v ? doc.versions[v] : null;
    out = {
      name,
      maintainers: (doc.maintainers ?? []).map((x: { name: string }) => x.name),
      time: doc.time,
      cleanVersion: v ?? null,
      deps: m ? Object.keys(m.dependencies ?? {}) : [],
      devDeps: m ? Object.keys(m.devDependencies ?? {}) : [],
      peerDeps: m ? Object.keys(m.peerDependencies ?? {}) : [],
      optionalDeps: m ? Object.keys(m.optionalDependencies ?? {}) : [],
    };
  }
  writeFileSync(f, JSON.stringify(out));
  return out;
}

const csv = await (await fetch(LIST)).text();
writeFileSync(join(dir, "victims.csv"), csv);
// A CSV line: name, versions, sources; the last two are quoted when they hold commas.
const fields = (line: string) => [...line.matchAll(/"([^"]*)"|([^,]+)/g)].map((m) => (m[1] ?? m[2]).trim());
const victims = csv.trim().split("\n").slice(1).map((l) => {
  const [name, versions, sources] = fields(l);
  return { name, versions: versions.split(/[,;| ]+/).filter(Boolean), sources: (sources ?? "").split(/,\s*/).filter(Boolean) };
});
console.log("victims", victims.length);
let done = 0;
await pool(victims, 12, async (v) => { await record(v.name); if (++done % 100 === 0) console.log("victim records", done); });

const accounts = new Set<string>();
for (const v of victims) for (const m of (await record(v.name))?.maintainers ?? []) accounts.add(m);
console.log("accounts", accounts.size);
const owned: Record<string, string[]> = {};
done = 0;
await pool([...accounts], 2, async (a) => {
  const names: string[] = [];
  for (let from = 0; from < 1000; from += 250) {
    const r = await cached(`search-${safe(a)}-${from}.json`, `https://registry.npmjs.org/-/v1/search?text=maintainer:${encodeURIComponent(a)}&size=250&from=${from}`);
    const objs = r?.objects ?? [];
    names.push(...objs.map((o: { package: { name: string } }) => o.package.name));
    if (objs.length < 250) break;
  }
  owned[a] = names;
  if (++done % 100 === 0) console.log("accounts searched", done);
});
writeFileSync(join(dir, "owned.json"), JSON.stringify(owned));
const others = [...new Set(Object.values(owned).flat())];
console.log("packages of these accounts", others.length);
done = 0;
await pool(others, 12, async (n) => { await record(n); if (++done % 500 === 0) console.log("records", done); });
writeFileSync(join(dir, "victims.json"), JSON.stringify(victims));
console.log("done");
