// An incident's malicious release played as an update, then the trust diff
// of that update: what a reviewer, or the Keyholders Action, would have seen
// in the pull request. The lockfile is copied with the bad release in place
// of the installed one and its one new dependency added (src/data/incidents.ts).
import semver from "semver";
import type { DependencyGraph, PackageNode } from "./lockfile";
import type { Maintainers } from "./graphdb";
import type { Incident } from "../data/incidents";

export function incidentUpdate(graph: DependencyGraph, maintainers: Maintainers, update: NonNullable<Incident["update"]>): { graph: DependencyGraph; maintainers: Maintainers } | null {
  const swap = new Map<string, string>(); // old key -> new key
  for (const p of graph.packages) {
    if (p.name === update.name && semver.valid(p.version) && semver.satisfies(p.version, update.replaces)) swap.set(p.key, `${update.name}@${update.version}`);
  }
  if (!swap.size) return null;
  const added: PackageNode = { key: `${update.adds.name}@${update.adds.version}`, name: update.adds.name, version: update.adds.version, license: "", dev: false };
  const packages = new Map<string, PackageNode>();
  for (const p of graph.packages) {
    const key = swap.get(p.key);
    if (!key) packages.set(p.key, p);
    else if (!packages.has(key)) packages.set(key, { ...p, key, version: update.version, dev: graph.packages.filter((q) => swap.get(q.key) === key).every((q) => q.dev) });
  }
  // dev only if every package that installs it is a dev tool
  packages.set(added.key, { ...added, dev: [...new Set(swap.values())].every((k) => packages.get(k)!.dev) });
  const at = (k: string) => swap.get(k) ?? k;
  const seen = new Set<string>();
  const edges: DependencyGraph["edges"] = [];
  for (const [a, b, range, kind] of graph.edges) {
    const e: DependencyGraph["edges"][number] = [at(a), at(b), range, kind];
    const id = `${e[0]}\n${e[1]}`;
    if (!seen.has(id)) { seen.add(id); edges.push(e); }
  }
  for (const k of new Set(swap.values())) edges.push([k, added.key, `^${update.adds.version}`, "prod"]);
  const m: Maintainers = { ...maintainers, [added.key]: { maintainers: [update.adds.account] } };
  for (const [from, to] of swap) if (maintainers[from]) m[to] = maintainers[from];
  return { graph: { ...graph, packages: [...packages.values()], edges }, maintainers: m };
}
