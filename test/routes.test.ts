import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { forPlatform, parseLockfile, productionOnly, ROOT_KEY, type DependencyGraph } from "../src/core/lockfile";
import { GraphDb, type Maintainers } from "../src/core/graphdb";
import { accountRoutes, chokepoints, detour, without } from "../src/core/routes";
import { newRelate } from "./relate";
import { openNativeStore } from "../src/cli/relate-node";

// The same answers from a plain walk over the edge list, without Relate.
function plain(graph: DependencyGraph, maintainers: Maintainers) {
  const next = new Map<string, string[]>();
  for (const [a, b] of graph.edges) next.set(a, [...(next.get(a) ?? []), b]);
  const reach = (skip: string[] = []) => {
    const seen = new Set([ROOT_KEY]);
    const todo = [ROOT_KEY];
    while (todo.length) {
      for (const n of next.get(todo.pop()!) ?? []) {
        if (seen.has(n) || skip.includes(n)) continue;
        seen.add(n);
        todo.push(n);
      }
    }
    seen.delete(ROOT_KEY);
    return seen;
  };
  const today = reach();
  const owns = new Map<string, string[]>();
  for (const [key, info] of Object.entries(maintainers)) {
    if (today.has(key)) for (const p of info.maintainers) owns.set(p, [...(owns.get(p) ?? []), key]);
  }
  const cutOff = (skip: string[]) => {
    const still = reach(skip);
    return [...owns].filter(([, keys]) => keys.every((k) => !still.has(k))).map(([p]) => p).sort();
  };
  return { today, owns, reach, cutOff };
}

describe("routes on the tiny fixture", () => {
  const tiny = parseLockfile(readFileSync(new URL("./fixtures/tiny-lock.json", import.meta.url), "utf8"));
  const maintainers = {
    "left-pad@1.3.0": { maintainers: ["stevemao"] },
    "c@2.0.0": { maintainers: ["stevemao", "carol"] },
    "a@1.0.0": { maintainers: ["alice"] },
  };
  let g: GraphDb;
  beforeAll(() => {
    g = new GraphDb(newRelate());
    g.load(tiny, maintainers);
  });

  it("removes a package and everything only it brings", () => {
    // b is the only way to c@2, and carol can publish nothing else.
    const w = without(g, ["b@1.0.0"]);
    expect(w.removed).toEqual(["b@1.0.0"]);
    expect(w.packages).toEqual(["c@2.0.0"]);
    expect(w.accounts).toEqual(["carol"]);
  });

  it("keeps what another chain still reaches", () => {
    // left-pad also comes through a, so stevemao stays.
    expect(without(g, ["b@1.0.0"]).accounts).not.toContain("stevemao");
    expect(detour(g, "left-pad@1.3.0", ["b@1.0.0"])).toEqual([ROOT_KEY, "a@1.0.0", "left-pad@1.3.0"]);
    expect(detour(g, "c@2.0.0", ["b@1.0.0"])).toBeNull();
  });

  it("finds the one package an account depends on", () => {
    expect(accountRoutes(g, "carol")!.gatekeepers).toEqual(["b@1.0.0", "c@2.0.0"]);
    expect(accountRoutes(g, "stevemao")!.gatekeepers).toEqual([]);
    expect(accountRoutes(g, "alice")!.gatekeepers).toEqual(["a@1.0.0"]);
    expect(accountRoutes(g, "nobody")).toBeNull();
  });

  it("lists the direct dependencies an account comes through", () => {
    expect(accountRoutes(g, "stevemao")!.through.map((t) => t.direct).sort()).toEqual(["a@1.0.0", "b@1.0.0"]);
  });
});

describe("routes on the example project, against a plain walk", () => {
  const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
  const graph = productionOnly(forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8"))));
  const maintainers: Maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
  const truth = plain(graph, maintainers);
  let g: GraphDb;
  beforeAll(() => {
    g = new GraphDb(newRelate());
    g.load(graph, maintainers);
  });

  it("ranks the packages whose removal takes the most accounts away", () => {
    const ranked = chokepoints(g, 10);
    const expected = [...truth.today]
      .map((key) => ({ key, accounts: truth.cutOff([key]) }))
      .sort((a, b) => b.accounts.length - a.accounts.length);
    expect(ranked.map((c) => c.accounts.length)).toEqual(expected.slice(0, 10).map((c) => c.accounts.length));
    for (const c of ranked) expect(c.accounts).toEqual(truth.cutOff([c.key]));
    // Not only direct dependencies: some of the narrowest points sit deeper.
    expect(ranked.some((c) => !c.direct)).toBe(true);
  });

  it("removes several packages at once", () => {
    const keys = chokepoints(g, 3).map((c) => c.key);
    const w = without(g, keys);
    expect(w.accounts).toEqual(truth.cutOff(keys));
    const still = truth.reach(keys);
    expect(w.left.packages).toBe(still.size);
    expect([...w.removed, ...w.packages].sort()).toEqual([...truth.today].filter((k) => !still.has(k)).sort());
  });

  it("finds every account's gatekeepers", () => {
    for (const [person, keys] of truth.owns) {
      const expected = [...truth.today].filter((x) => { const still = truth.reach([x]); return keys.every((k) => !still.has(k)); }).sort();
      expect([...accountRoutes(g, person)!.gatekeepers].sort(), person).toEqual(expected);
    }
  }, 60_000);

  it("counts chains by length", () => {
    const r = accountRoutes(g, "qix")!;
    expect(r.shortest[0]).toBe(ROOT_KEY);
    expect(r.groups[0].links).toBe(r.shortest.length - 1);
    expect(r.groups.length).toBeGreaterThan(0);
  });
});

describe("routes on the whole example, dev tools and dependency cycles included", () => {
  const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
  const graph = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
  const maintainers: Maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
  const truth = plain(graph, maintainers);
  const links = "MATCH (:Package)-[r:DEPENDS_ON]->(:Package) RETURN count(r) AS links, count(r.range) AS ranges";

  it("gives the plain walk's answers and leaves the graph as it was (browser build)", () => {
    const g = new GraphDb(newRelate());
    g.load(graph, maintainers);
    const before = g.run(links);
    const ranked = chokepoints(g, 5);
    for (const c of ranked) expect(c.accounts).toEqual(truth.cutOff([c.key]));
    expect(without(g, ["eslint@9.39.5"]).accounts).toEqual(truth.cutOff(["eslint@9.39.5"]));
    expect(g.run(links)).toEqual(before);
  });

  it("rolls back on a store with transactions (native client)", () => {
    const store = openNativeStore(":memory:");
    const g = new GraphDb(store);
    g.load(graph, maintainers);
    const before = g.run(links);
    expect(chokepoints(g, 5, store).map((c) => c.accounts)).toEqual(chokepoints(g, 5).map((c) => c.accounts));
    expect(accountRoutes(g, "qix", store)!.gatekeepers).toEqual(accountRoutes(g, "qix")!.gatekeepers);
    expect(detour(g, "debug@4.4.3", ["eslint@9.39.5"], store)).not.toContain("eslint@9.39.5");
    expect(g.run(links)).toEqual(before);
  });
});
