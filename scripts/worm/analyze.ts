// Shai-Hulud 2.0, step 2: could the worm have reached each compromised account
// through an install? Plain TypeScript over the data from collect.ts, so the
// Relate queries in build-store.ts can be checked against it.
//
// The worm ran when a package was installed and published new versions of
// everything the installing account could publish. So an account group (victim
// packages that share an account) is "reachable" at depth d when one of its
// accounts maintains a package whose dependencies, d links deep, include a
// package of another group that was infected earlier. Depth 1 counts dev
// dependencies too (they are installed when you work on the package); deeper
// links count production dependencies only.
//
// An upper bound, not a detection: a reachable account may never have
// installed anything that day. To see whether the dependency graph explains
// anything at all, the same test runs with the infection times shuffled
// between groups: if spread through installs is real, the true order explains
// more groups than random orders do.
//   npx tsx scripts/worm/analyze.ts <cache-dir> [depth]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
const maxDepth = Number(process.argv[3] ?? 2);
type Rec = { name: string; maintainers: string[]; time: Record<string, string>; deps: string[]; devDeps: string[]; peerDeps: string[]; optionalDeps: string[] } | null;
const recCache = new Map<string, Rec>();
const rec = (name: string): Rec => {
  if (!recCache.has(name)) {
    const f = join(dir, "doc", name.replace(/\//g, "%2f") + ".json");
    recCache.set(name, existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null);
  }
  return recCache.get(name)!;
};
const prodDeps = (r: Rec) => (r ? [...r.deps, ...r.optionalDeps, ...r.peerDeps] : []);

const victims: Array<{ name: string; versions: string[]; sources: string[] }> = JSON.parse(readFileSync(join(dir, "victims.json"), "utf8"));
const owned: Record<string, string[]> = JSON.parse(readFileSync(join(dir, "owned.json"), "utf8"));

// Infection time: the first malicious version's publish time.
// Maintainer lists are today's. npm's own staff account took over many of the
// affected packages during the cleanup, so it says nothing about the attack.
const AFTER_THE_FACT = new Set(["npm-support"]);
const infected = new Map<string, { t: string; accounts: string[] }>();
for (const v of victims) {
  const r = rec(v.name);
  const t = r && v.versions.map((x) => r.time[x]).filter(Boolean).sort()[0];
  if (t) infected.set(v.name, { t, accounts: r.maintainers.filter((a) => !AFTER_THE_FACT.has(a)) });
}

// Groups: victims linked by a shared account.
const parent = new Map<string, string>();
const find = (x: string): string => { const p = parent.get(x) ?? x; if (p === x) return x; const r = find(p); parent.set(x, r); return r; };
for (const [name, { accounts }] of infected) for (const a of accounts) parent.set(find("p:" + name), find("a:" + a));
const groups = new Map<string, { packages: string[]; accounts: Set<string>; t: string }>();
for (const [name, { t, accounts }] of infected) {
  const g = groups.get(find("p:" + name)) ?? { packages: [], accounts: new Set(), t };
  g.packages.push(name);
  accounts.forEach((a) => g.accounts.add(a));
  if (t < g.t) g.t = t;
  groups.set(find("p:" + name), g);
}
const groupOf = new Map<string, string>();
for (const [id, g] of groups) for (const p of g.packages) groupOf.set(p, id);
// For build-store.ts: each victim's group and the group's first infection.
writeFileSync(join(dir, "groups.json"), JSON.stringify(Object.fromEntries([...groupOf].map(([p, id]) => [p, { group: id, entry: groups.get(id)!.t, infectedAt: infected.get(p)!.t }]))));

// For each group: the infected packages within `maxDepth` links of an install
// of one of its accounts' packages, with the shortest chain to each.
type Hit = { via: string; chain: string[]; depth: number };
const near = new Map<string, Map<string, Hit>>(); // group -> infected package -> hit
for (const [id, g] of groups) {
  const hits = new Map<string, Hit>();
  const starts = new Set<string>();
  for (const a of g.accounts) if (!AFTER_THE_FACT.has(a)) for (const q of [...(owned[a] ?? []), ...g.packages]) starts.add(q);
  for (const q of starts) {
    let frontier = [[q]];
    const seen = new Set([q]);
    for (let d = 1; d <= maxDepth && frontier.length; d++) {
      const next: string[][] = [];
      for (const path of frontier) {
        const r = rec(path.at(-1)!);
        const deps = d === 1 ? [...prodDeps(r), ...(r?.devDeps ?? [])] : prodDeps(r);
        for (const dep of deps) {
          if (seen.has(dep)) continue;
          seen.add(dep);
          const chain = [...path, dep];
          if (infected.has(dep) && groupOf.get(dep) !== id) {
            const old = hits.get(dep);
            if (!old || old.depth > d) hits.set(dep, { via: q, chain, depth: d });
          }
          next.push(chain);
        }
      }
      frontier = next;
    }
  }
  near.set(id, hits);
}

// Reachable: a nearby package of another group was infected before this group.
const explain = (timeOf: (p: string) => string, entry: (id: string) => string) => {
  const out = new Map<string, Hit>();
  for (const [id, hits] of near) {
    let best: Hit | undefined;
    for (const [p, h] of hits) if (timeOf(p) < entry(id) && (!best || h.depth < best.depth)) best = h;
    if (best) out.set(id, best);
  }
  return out;
};
const real = explain((p) => infected.get(p)!.t, (id) => groups.get(id)!.t);

// Baseline: shuffle the entry times between groups (deterministic seed).
let seed = 42;
const rand = () => { seed = (seed * 1664525 + 1013904223) % 2 ** 32; return seed / 2 ** 32; };
const ids = [...groups.keys()];
const shuffled: number[] = [];
for (let i = 0; i < 1000; i++) {
  const times = ids.map((id) => groups.get(id)!.t);
  for (let j = times.length - 1; j > 0; j--) { const k = Math.floor(rand() * (j + 1)); [times[j], times[k]] = [times[k], times[j]]; }
  const at = new Map(ids.map((id, j) => [id, times[j]]));
  shuffled.push(explain((p) => at.get(groupOf.get(p)!)!, (id) => at.get(id)!).size);
}
shuffled.sort((a, b) => a - b);
const pkgsIn = (set: Map<string, Hit>) => [...set.keys()].reduce((s, id) => s + groups.get(id)!.packages.length, 0);
const first = [...groups.values()].map((g) => g.t).sort()[0];

const result = {
  depth: maxDepth,
  victimsListed: victims.length,
  victimsDated: infected.size,
  groups: groups.size,
  firstInfection: first,
  reachableGroups: real.size,
  reachablePackages: pkgsIn(real),
  byDepth: Object.fromEntries([...Array(maxDepth)].map((_, i) => [i + 1, [...real.values()].filter((h) => h.depth === i + 1).length])),
  baseline: { median: shuffled[500], p95: shuffled[950], max: shuffled.at(-1) },
  examples: [...real].sort(([a], [b]) => groups.get(a)!.t.localeCompare(groups.get(b)!.t)).map(([id, h]) => ({
    group: groups.get(id)!.packages.slice(0, 3),
    accounts: [...groups.get(id)!.accounts].slice(0, 3),
    at: groups.get(id)!.t,
    via: h.chain,
    infectedAt: infected.get(h.chain.at(-1)!)!.t,
  })),
};
writeFileSync(join(dir, `result-d${maxDepth}.json`), JSON.stringify(result, null, 1));
console.log(JSON.stringify({ ...result, examples: result.examples.slice(0, 8) }, null, 1));
