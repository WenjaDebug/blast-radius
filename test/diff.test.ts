import { describe, expect, it } from "vitest";
import { GraphDb } from "../src/core/graphdb";
import { loadDiff, trustDiff } from "../src/core/diff";
import type { DependencyGraph } from "../src/core/lockfile";
import { newRelate } from "./relate";

const graph = (keys: string[], edges: Array<[string, string]>): DependencyGraph => ({
  projectName: "p",
  packages: ["<root>", ...keys].map((key) => ({ key, name: key.replace(/@[^@]+$/, ""), version: key.split("@").pop()!, license: "", dev: false })),
  edges: edges.map(([a, b]) => [a, b, "^1", "prod"]),
});

describe("trustDiff", () => {
  it("lists the accounts an update adds and removes", () => {
    const before = graph(["a@1.0.0", "old@1.0.0"], [["<root>", "a@1.0.0"], ["<root>", "old@1.0.0"]]);
    const after = graph(["a@1.1.0", "b@1.0.0", "c@1.0.0"], [["<root>", "a@1.1.0"], ["a@1.1.0", "b@1.0.0"], ["b@1.0.0", "c@1.0.0"]]);
    const g = new GraphDb(newRelate());
    loadDiff(g, before, after, {
      "a@1.0.0": { maintainers: ["alice"] },
      "old@1.0.0": { maintainers: ["olga"] },
    }, {
      "a@1.1.0": { maintainers: ["alice"] },
      "b@1.0.0": { maintainers: ["bob", "alice"] },
      "c@1.0.0": { maintainers: ["carol"] },
    });
    const d = trustDiff(g);
    expect(d.added).toEqual([
      { person: "carol", packages: ["c"], reach: 3, chain: ["a", "b", "c"] }, // a, b and c run c's code
      { person: "bob", packages: ["b"], reach: 2, chain: ["a", "b"] },
    ]);
    expect(d.removed).toEqual(["olga"]);
    // a is not new (another version was installed before); c is.
    expect(d.newSingle).toEqual([{ name: "c", account: "carol" }]);
    expect(d.before).toEqual({ packages: 2, people: 2 });
    expect(d.after).toEqual({ packages: 3, people: 3 });
    // b and c are new, old is gone, a moved from 1.0.0 to 1.1.0.
    expect(d.packages).toEqual({ added: 2, removed: 1, changed: 1 });
  });

  it("counts version moves when no account changes", () => {
    const before = graph(["a@1.0.0", "b@1.0.0"], [["<root>", "a@1.0.0"], ["a@1.0.0", "b@1.0.0"]]);
    const after = graph(["a@1.0.1", "b@1.0.0"], [["<root>", "a@1.0.1"], ["a@1.0.1", "b@1.0.0"]]);
    const g = new GraphDb(newRelate());
    const m = { maintainers: ["alice"] };
    loadDiff(g, before, after, { "a@1.0.0": m, "b@1.0.0": m }, { "a@1.0.1": m, "b@1.0.0": m });
    const d = trustDiff(g);
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
    expect(d.packages).toEqual({ added: 0, removed: 0, changed: 1 });
  });
});

describe("an incident's release as an update", () => {
  it("swaps the installed release, adds its new dependency, and the diff names one new account", async () => {
    const { incidentUpdate } = await import("../src/core/incidentDiff");
    const { INCIDENTS } = await import("../src/data/incidents");
    const { loadDiff: load, trustDiff: diffOf } = await import("../src/core/diff");
    const { GraphDb: Db } = await import("../src/core/graphdb");
    const { newRelate: fresh } = await import("./relate");
    const graph = {
      projectName: "p",
      packages: [
        { key: "<root>", name: "p", version: "", license: "", dev: false },
        { key: "axios@1.13.2", name: "axios", version: "1.13.2", license: "", dev: false },
        { key: "lib@1.0.0", name: "lib", version: "1.0.0", license: "", dev: false },
      ],
      edges: [["<root>", "axios@1.13.2", "^1.0.0", "prod"], ["<root>", "lib@1.0.0", "^1.0.0", "prod"], ["lib@1.0.0", "axios@1.13.2", "^1.6.0", "prod"]] as Array<[string, string, string, "prod"]>,
    };
    const m = { "axios@1.13.2": { maintainers: ["jasonsaayman"] }, "lib@1.0.0": { maintainers: ["someone"] } };
    const update = INCIDENTS.find((i) => i.id === "axios-2026-03")!.update!;
    const after = incidentUpdate(graph as never, m, update)!;
    expect(after.graph.packages.map((p) => p.key).sort()).toEqual(["<root>", "axios@1.14.1", "lib@1.0.0", "plain-crypto-js@4.2.1"]);
    const db = new Db(fresh());
    load(db, graph as never, after.graph, m, after.maintainers);
    const d = diffOf(db);
    expect(d.added.map((a) => a.person)).toEqual([update.adds.account]);
    expect(d.added[0].chain.map((k) => k.replace(/@[^@]+$/, ""))).toEqual(["axios", "plain-crypto-js"]);
    expect(incidentUpdate({ ...graph, packages: graph.packages.filter((p) => p.name !== "axios") } as never, m, update)).toBeNull();
  });
});
