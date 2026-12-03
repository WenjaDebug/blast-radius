import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { forPlatform, parseLockfile, productionOnly } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { fixPlan, remainingAccounts } from "../src/core/fixes";

const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
const graph = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
const maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));

describe("fix plan", () => {
  const prod = new GraphDb(openNativeStore(":memory:"));
  prod.load(productionOnly(graph), maintainers);
  const plan = fixPlan(prod);

  it("compares with the naive cut, recounted the same way", () => {
    // On the example the dependencies with the most accounts are the plan itself, so there is nothing to compare.
    expect(plan.naive).toBeUndefined();
    expect(remainingAccounts(prod, plan.steps.map((s) => s.key))).toBe(plan.steps.at(-1)!.accountsAfter);
  });

  it("starts from the same count as the headline", () => {
    expect(plan.accountsBefore).toBe(prod.stats().people);
  });

  it("takes the biggest cut first, and every recount matches the accounts it says go", () => {
    expect(plan.steps.length).toBeGreaterThan(0);
    let before = plan.accountsBefore;
    for (const s of plan.steps) {
      expect(s.accountsAfter).toBe(before - s.removes.length);
      before = s.accountsAfter;
    }
    const gains = plan.steps.map((s) => s.removes.length);
    expect([...gains].sort((a, b) => b - a)).toEqual(gains);
  });

  it("the recount agrees with a graph that really lacks the first dependency", () => {
    const first = plan.steps[0];
    const edges = graph.edges.filter(([from, to]) => !(from === "<root>" && to === first.key));
    // What is still reachable from the project once that edge is gone.
    const seen = new Set(["<root>"]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [from, to] of edges) if (seen.has(from) && !seen.has(to)) { seen.add(to); grew = true; }
    }
    const without = { ...graph, packages: graph.packages.filter((p) => seen.has(p.key)), edges: edges.filter(([f, t]) => seen.has(f) && seen.has(t)) };
    const db = new GraphDb(openNativeStore(":memory:"));
    db.load(productionOnly(without), maintainers);
    expect(db.stats().people).toBe(first.accountsAfter);
  });

  it("gives the same plan on a graph with dev tools, when told to leave them out", () => {
    const all = new GraphDb(openNativeStore(":memory:"));
    all.load(graph, maintainers);
    expect(fixPlan(all, 3, 2, true)).toEqual(plan);
  });
});
