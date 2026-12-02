// Shai-Hulud 2.0, step 1b: fetches npm records one dependency level deeper
// than collect.ts, so analyze.ts can follow longer chains.
//   npx tsx scripts/worm/expand.ts <cache-dir> <levels>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const levels = Number(process.argv[3] ?? 1);
const CUTOFF = "2025-11-24T00:00:00Z";
const file = (n: string) => join(dir, "doc", n.replace(/\//g, "%2f") + ".json");
const read = (n: string) => (existsSync(file(n)) ? JSON.parse(readFileSync(file(n), "utf8")) : undefined);

async function fetchRec(name: string) {
  let doc = null;
  for (let i = 0; i < 4 && !doc; i++) {
    try {
      const res = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`, { headers: { accept: "application/json" } });
      if (res.status === 404) break;
      if (res.ok) doc = await res.json();
      else await new Promise((r) => setTimeout(r, 1000 * 2 ** i));
    } catch { await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); }
  }
  let out = null;
  if (doc?.time) {
    const clean = Object.keys(doc.versions ?? {}).filter((v) => doc.time[v] && doc.time[v] < CUTOFF).sort((a, b) => doc.time[a].localeCompare(doc.time[b]));
    const m = clean.length ? doc.versions[clean.at(-1)!] : null;
    out = { name, maintainers: (doc.maintainers ?? []).map((x: { name: string }) => x.name), time: {}, cleanVersion: clean.at(-1) ?? null,
      deps: Object.keys(m?.dependencies ?? {}), devDeps: [], peerDeps: Object.keys(m?.peerDependencies ?? {}), optionalDeps: Object.keys(m?.optionalDependencies ?? {}) };
  }
  writeFileSync(file(name), JSON.stringify(out));
}

const owned: Record<string, string[]> = JSON.parse(readFileSync(join(dir, "owned.json"), "utf8"));
const victims: Array<{ name: string }> = JSON.parse(readFileSync(join(dir, "victims.json"), "utf8"));
let frontier = new Set([...Object.entries(owned).filter(([a]) => a !== "npm-support").flatMap(([, v]) => v), ...victims.map((v) => v.name)]);
const seen = new Set(frontier);
for (let level = 1; level <= levels; level++) {
  const next = new Set<string>();
  for (const n of frontier) {
    const r = read(n);
    if (!r) continue;
    for (const d of [...r.deps, ...r.optionalDeps, ...r.peerDeps, ...(level === 1 ? r.devDeps : [])]) if (!seen.has(d)) { seen.add(d); next.add(d); }
  }
  const todo = [...next].filter((n) => read(n) === undefined);
  console.log(`level ${level}: ${next.size} packages, ${todo.length} to fetch`);
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: 16 }, async () => { while (i < todo.length) { await fetchRec(todo[i++]); if (++done % 1000 === 0) console.log(`  ${done}`); } }));
  frontier = next;
}
