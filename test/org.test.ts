// Many projects in one graph (src/core/org.ts), checked against the same
// counts computed without Relate on four bundled real projects.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GraphDb } from "../src/core/graphdb";
import { DEFAULT_PLATFORM, forPlatform, onRegistry, parseLockfile, productionOnly, ROOT_KEY } from "../src/core/lockfile";
import { loadOrg, orgReport, type OrgProject } from "../src/core/org";
import { newRelate } from "./relate";

const NAMES = ["node-red", "uptime-kuma", "jellyfin-web", "juice-shop"];
function project(name: string): OrgProject {
  const dir = join("public/examples", name);
  const read = (f: string) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), "utf8")) : undefined);
  const graph = productionOnly(forPlatform(parseLockfile(readFileSync(join(dir, "package-lock.json"), "utf8"), name), DEFAULT_PLATFORM));
  return { name, graph, maintainers: read("maintainers.json"), history: read("history.json") };
}

describe("org: several projects in one graph", () => {
  const projects = NAMES.map(project);
  const g = new GraphDb(newRelate());
  loadOrg(g, projects);
  const r = orgReport(g, 5);

  // The plain version: for each account, the set of projects whose counted packages it can publish.
  const reach = new Map<string, Set<string>>();
  const names = new Set<string>();
  for (const p of projects) for (const k of p.graph.packages) {
    if (k.key === ROOT_KEY || k.workspace || k.bundled || !onRegistry(k) || !k.version) continue;
    names.add(k.name);
    for (const a of p.maintainers[k.key]?.maintainers ?? []) (reach.get(a) ?? reach.set(a, new Set()).get(a)!).add(p.name);
  }

  it("counts accounts and packages once across projects", () => {
    expect(r.summary).toMatchObject({ projects: 4, accounts: reach.size, names: names.size });
  });
  it("ranks accounts by projects reached, as a plain count does", () => {
    const best = Math.max(...[...reach.values()].map((s) => s.size));
    expect(r.top[0].projects).toBe(best);
    for (const a of r.top) expect(a.projects).toBe(reach.get(a.person)!.size);
    expect(r.everywhere).toBe([...reach.values()].filter((s) => s.size === 4).length);
  });
  it("covers every project with the greedy pick", () => {
    expect(r.cover.at(-1)!.covered).toBe(4);
    expect(r.cover.length).toBe(1);
  });
  it("reads the release history: sleeping and silent keys across projects", () => {
    expect(r.asOf).toBeTruthy();
    expect(r.sleeping!.accounts).toBeGreaterThan(0);
    expect(r.silent!.accounts).toBeGreaterThan(0);
    for (const s of r.silent!.top) expect(s.projects).toBeLessThanOrEqual(reach.get(s.person)!.size);
  });
});

describe("docs/org.md quotes the 29-project run", () => {
  const r = JSON.parse(readFileSync("docs/org-29.json", "utf8"));
  const doc = readFileSync("docs/org.md", "utf8");
  const n = (x: number) => x.toLocaleString("en");
  it("has the same numbers as the committed rows", () => {
    expect(r.summary.projects).toBe(29);
    expect(doc).toContain(`${r.summary.projects} projects, ${n(r.summary.names)} production packages (${n(r.summary.packages)} versions), ${n(r.summary.accounts)} accounts`);
    expect(r.everywhere).toBe(0);
    expect(doc).toContain(`needs **${r.cover.length} accounts**`);
    expect(r.top.filter((a: { projects: number }) => a.projects === 28).length).toBe(6);
    const f = r.sleeping.reachProjects.find((a: { person: string }) => a.person === "feross");
    expect(doc).toContain(`can publish ${f.packages} packages that ${f.projects} of the 29`);
    expect(doc).toContain(`${n(r.sleeping.accounts)} of the ${n(r.summary.accounts)} accounts are asleep`);
    expect(doc).toContain(`${n(r.silent.accounts)} accounts are in the guard's blind spot`);
    expect(r.shared[0]).toMatchObject({ name: "inherits", projects: 28, accounts: 1 });
  });
});
