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
  });
});
