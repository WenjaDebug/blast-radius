// Prints the headline numbers for an example, for the README and the demo story.
//   npm run report acme-webshop
import { readFileSync } from "node:fs";
import { forPlatform, parseLockfile, productionOnly, ROOT_KEY, type DependencyGraph } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { newRelate } from "../test/relate";
import { INCIDENTS } from "../src/data/incidents";

const dir = new URL(`../public/examples/${process.argv[2]}/`, import.meta.url);
const full = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
const maint = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
const releases = (() => { try { return JSON.parse(readFileSync(new URL("releases.json", dir), "utf8")); } catch { return undefined; } })();

function report(label: string, graph: DependencyGraph) {
  const g = new GraphDb(newRelate());
  const t = performance.now();
  g.load(graph, maint);
  if (releases) g.addReleases(releases);
  const direct = new Set(graph.edges.filter(([a]) => a === ROOT_KEY).map(([, b]) => b));
  console.log(`\n== ${label} (load ${Math.round(performance.now() - t)} ms)`);
  console.log("stats", g.stats(), "direct dependencies", direct.size);
  console.log("top packages", g.rankPackages(3).map((p) => `${p.name} ${p.dependents}`).join(", "));
  console.log("top people", g.rankPeople(5).map((p) => `${p.person}: publishes ${p.packages}, reach ${p.reach} (${Math.round(p.share * 100)}%), ${p.direct} direct`).join("; "));
  console.log("trust by direct dependency", g.trustByDirect(4).map((r) => `${r.name}: ${r.packages} packages, ${r.accounts} accounts, ${r.only.length} only through it`).join("; "));
  if (releases) {
    const pub = g.publishing();
    console.log("publishing", pub, "uploaders", g.rankUploaders(3).map((u) => `${u.person} ${u.uploaded} (reach ${u.reach})`).join(", "));
  }
  for (const inc of INCIDENTS) {
    const r = g.replay(inc.packages);
    const via = (keys: string[]) => [...direct].filter((d) => keys.includes(d));
    console.log(`${inc.id}: fresh install: ${r.fresh.edges.length} accepting requests, ${r.fresh.affected.filter((k) => k !== ROOT_KEY).length} packages, project ${r.fresh.affected.includes(ROOT_KEY)}, via ${via([...r.fresh.affected, ...r.fresh.edges.filter(([a]) => a === ROOT_KEY).map(([, b]) => b)]).join(", ")}`);
    console.log(`  by name (worst case): ${r.byName.hits.length} copies, ${r.byName.affected.filter((k) => k !== ROOT_KEY).length} packages, via ${via([...r.byName.affected, ...r.byName.hits]).length} direct`);
  }
}

report("production", productionOnly(full));
report("everything", full);
