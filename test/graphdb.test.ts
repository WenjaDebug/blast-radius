import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { parseLockfile } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { newRelate } from "./relate";

const tiny = parseLockfile(readFileSync(new URL("./fixtures/tiny-lock.json", import.meta.url), "utf8"));

describe("GraphDb on the tiny fixture", () => {
  let g: GraphDb;
  beforeAll(() => {
    g = new GraphDb(newRelate());
    g.load(tiny, {
      "left-pad@1.3.0": { maintainers: ["stevemao"] },
      "c@2.0.0": { maintainers: ["stevemao", "carol"] },
      "a@1.0.0": { maintainers: ["alice"] },
    });
  });

  it("counts everything that breaks when left-pad breaks", () => {
    const r = g.blast("left-pad@1.3.0");
    expect(r.dependents).toBe(3); // a, c@2, b (the project is reported separately)
    expect(r.projectAffected).toBe(true);
    expect(r.affectedDirect.sort()).toEqual(["a@1.0.0", "b@1.0.0"]);
  });

  it("explains why a package is installed", () => {
    expect(g.why("left-pad@1.3.0")).toContainEqual(["<root>", "a@1.0.0", "left-pad@1.3.0"]);
  });

  it("ranks packages by blast radius", () => {
    expect(g.rankPackages(2)).toMatchObject([{ key: "left-pad@1.3.0", dependents: 3 }, { key: "a@1.0.0", dependents: 2 }]);
  });

  it("counts the accounts trusted through each direct dependency", () => {
    // a brings a and left-pad (alice, stevemao); b brings b, c@2, left-pad and a
    // (stevemao, carol, alice); t brings t and c@1, which nobody maintains here.
    expect(g.trustByDirect()).toEqual([
      { key: "b@1.0.0", name: "b", packages: 4, accounts: 3, only: ["carol"] },
      { key: "a@1.0.0", name: "a", packages: 2, accounts: 2, only: [] },
      { key: "t@1.0.0", name: "t", packages: 2, accounts: 0, only: [] },
    ]);
  });

  it("ranks packages that only one account can publish", () => {
    // left-pad: stevemao only; a: alice only; c@2 has two accounts.
    expect(g.singlePublisher()).toEqual([
      { key: "left-pad@1.3.0", name: "left-pad", account: "stevemao", dependents: 3 },
      { key: "a@1.0.0", name: "a", account: "alice", dependents: 2 },
    ]);
  });

  it("finds packages by name with the full-text index", () => {
    expect(g.findPackages("left").map((r) => r.key)).toEqual(["left-pad@1.3.0"]);
    expect(g.findPackages("pad").map((r) => r.key)).toEqual(["left-pad@1.3.0"]);
    expect(g.findPackages("c").map((r) => r.key)).toEqual(["c@1.0.0", "c@2.0.0"]);
    expect(g.findPackages("  ")).toEqual([]);
  });

  it("ranks people by how much they could break", () => {
    const top = g.rankPeople(3);
    // stevemao publishes left-pad and c@2: reach = left-pad, c@2, a, b (not the project)
    expect(top[0]).toMatchObject({ person: "stevemao", packages: 2, reach: 4, direct: 2 });
    expect(top[0].share).toBeCloseTo(4 / 6);
    expect(g.personBlast("alice").sort()).toEqual(["<root>", "a@1.0.0", "c@2.0.0", "b@1.0.0"].sort());
  });

  it("returns the subgraph to draw", () => {
    expect(g.blastEdges("left-pad@1.3.0").length).toBeGreaterThanOrEqual(5);
  });
});

describe("GraphDb on a real lockfile", () => {
  it("ranks a real lockfile fast enough for a browser", () => {
    const real = parseLockfile(readFileSync(new URL("../public/examples/acme-webshop/package-lock.json", import.meta.url), "utf8"));
    const g = new GraphDb(newRelate());
    g.load(real);
    const t = performance.now();
    const top = g.rankPackages(5);
    const ms = performance.now() - t;
    expect(top).toHaveLength(5);
    expect(ms).toBeLessThan(3000);
  });
});

describe("counting rules", () => {
  it("does not count a package as its own dependent in a cycle", () => {
    const g = new GraphDb(newRelate());
    g.load({
      projectName: "cyc",
      packages: ["<root>", "a@1", "b@1"].map((key) => ({ key, name: key, version: "1", license: "", dev: false })),
      edges: [["<root>", "a@1"], ["a@1", "b@1"], ["b@1", "a@1"]],
    });
    expect(g.blast("a@1")).toMatchObject({ dependents: 1, projectAffected: true });
    expect(g.blast("<root>")).toMatchObject({ dependents: 0, projectAffected: false });
  });

  it("reports an unreachable package as not affecting the project", () => {
    const g = new GraphDb(newRelate());
    g.load({
      projectName: "x",
      packages: ["<root>", "a@1", "lonely@1"].map((key) => ({ key, name: key, version: "1", license: "", dev: false })),
      edges: [["<root>", "a@1"]],
    });
    expect(g.blast("lonely@1")).toMatchObject({ dependents: 0, projectAffected: false, affectedDirect: [] });
  });
});

describe("incident replay", () => {
  it("unions the blast of several packages", async () => {
    const g = new GraphDb(newRelate());
    g.load(tiny);
    const r = g.blastByNames(["left-pad", "c"]);
    expect(r.hits.sort()).toEqual(["c@1.0.0", "c@2.0.0", "left-pad@1.3.0"]);
    expect(r.affected.sort()).toEqual(["<root>", "a@1.0.0", "b@1.0.0", "c@2.0.0", "t@1.0.0"].sort());
    expect(g.blastByNames(["not-installed"])).toEqual({ hits: [], affected: [] });
  });
});

describe("drawing the spread", () => {
  it("gives one readable chain per affected direct dependency", () => {
    const g = new GraphDb(newRelate());
    g.load(tiny);
    expect(g.spreadPaths(["left-pad@1.3.0"])).toEqual([
      ["<root>", "a@1.0.0", "left-pad@1.3.0"],
      ["<root>", "b@1.0.0", "c@2.0.0", "left-pad@1.3.0"],
    ]);
    // A direct dependency that is itself compromised is a chain of one.
    expect(g.spreadPaths(["a@1.0.0"])[0]).toEqual(["<root>", "a@1.0.0"]);
    expect(g.spreadPaths(["not-there@1"])).toEqual([]);
  });

  it("returns the full subgraph for several packages at once", () => {
    const g = new GraphDb(newRelate());
    g.load(tiny);
    const one = g.blastEdges("left-pad@1.3.0").map((e) => e.join(">")).sort();
    expect(g.spreadEdges(["left-pad@1.3.0"]).map((e) => e.join(">")).sort()).toEqual(one);
    const both = g.spreadEdges(["left-pad@1.3.0", "c@1.0.0"]).map((e) => e.join(">"));
    expect(both).toContain("t@1.0.0>c@1.0.0");
    expect(both).toContain("<root>>t@1.0.0");
  });

  it("lists what one account can publish", () => {
    const g = new GraphDb(newRelate());
    g.load(tiny, { "left-pad@1.3.0": { maintainers: ["stevemao"] }, "c@2.0.0": { maintainers: ["stevemao"] } });
    expect(g.maintained("stevemao").sort()).toEqual(["c@2.0.0", "left-pad@1.3.0"]);
  });
});

describe("semver-aware incident replay", () => {
  // root -> a (^1) -> d@4.4.3 via ^4.3.0 (accepts 4.4.2)
  // root -> b (^1) -> d@2.6.9 via 2.6.9 (exact pin, cannot get 4.4.2)
  // root -> c (^1) -> b
  const graph = {
    projectName: "p",
    packages: ["<root>", "a@1.0.0", "b@1.0.0", "c@1.0.0", "d@4.4.3", "d@2.6.9"].map((key) => ({
      key, name: key.replace(/@[^@]+$/, ""), version: key.split("@").pop()!, license: "", dev: false,
    })),
    edges: [
      ["<root>", "a@1.0.0", "^1.0.0", "prod"],
      ["<root>", "b@1.0.0", "^1.0.0", "prod"],
      ["<root>", "c@1.0.0", "^1.0.0", "dev"],
      ["c@1.0.0", "b@1.0.0", "^1.0.0", "prod"],
      ["a@1.0.0", "d@4.4.3", "^4.3.0", "prod"],
      ["b@1.0.0", "d@2.6.9", "2.6.9", "prod"],
    ] as Array<[string, string, string, "prod" | "dev"]>,
  };

  it("counts only the requests whose range accepts the bad version", () => {
    const g = new GraphDb(newRelate());
    g.load(graph);
    const r = g.replay([{ name: "d", badVersion: "4.4.2" }]);
    expect(r.byName.hits.sort()).toEqual(["d@2.6.9", "d@4.4.3"]);
    expect(r.byName.affected.sort()).toEqual(["<root>", "a@1.0.0", "b@1.0.0", "c@1.0.0"]);
    expect(r.fresh.edges).toEqual([["a@1.0.0", "d@4.4.3"]]);
    expect(r.fresh.parents).toEqual(["a@1.0.0"]);
    expect(r.fresh.affected.sort()).toEqual(["<root>", "a@1.0.0"]);
  });

  it("checks every bad release of a name, one per release line", () => {
    const g = new GraphDb(newRelate());
    g.load(graph);
    const r = g.replay([{ name: "d", badVersion: "4.4.2" }, { name: "d", badVersion: "2.6.9" }]);
    expect(r.fresh.edges.sort()).toEqual([["a@1.0.0", "d@4.4.3"], ["b@1.0.0", "d@2.6.9"]]);
  });

  it("finds nothing when no range accepts the bad version", () => {
    const g = new GraphDb(newRelate());
    g.load(graph);
    expect(g.replay([{ name: "d", badVersion: "5.0.0" }]).fresh).toEqual({ edges: [], parents: [], affected: [], unknown: 0 });
  });

  it("does not read a missing range (pnpm) as accepting every version", () => {
    const g = new GraphDb(newRelate());
    g.load({ ...graph, edges: graph.edges.map((e) => (e[1] === "d@4.4.3" ? [e[0], e[1], "", e[3]] : e)) as typeof graph.edges });
    const r = g.replay([{ name: "d", badVersion: "4.4.2" }]);
    expect(r.fresh.edges).toEqual([]);
    expect(r.fresh.unknown).toBe(1);
  });
});

describe("how the installed versions were published", () => {
  it("records uploaders and build records, and ranks uploaders by reach", () => {
    const g = new GraphDb(newRelate());
    g.load(tiny, { "left-pad@1.3.0": { maintainers: ["stevemao"] }, "a@1.0.0": { maintainers: ["alice"] } });
    g.addReleases({
      "left-pad@1.3.0": { publisher: "stevemao", trusted: false, provenance: false },
      "a@1.0.0": { trusted: true, provenance: true }, // trusted publishing: no account uploaded it
      "c@2.0.0": { publisher: "ci-bot", trusted: false, provenance: true },
    });
    expect(g.publishing()).toEqual({ packages: 6, checked: 3, provenance: 2, trusted: 1, direct: 1 });
    // left-pad is run by a, c@2, b (and itself); c@2 by b (and itself).
    expect(g.rankUploaders()).toEqual([
      { person: "stevemao", uploaded: 1, bare: 1, reach: 4, canPublish: true },
      { person: "ci-bot", uploaded: 1, bare: 0, reach: 2, canPublish: false },
    ]);
    // An uploader that cannot publish anything here is not counted as trusted.
    expect(g.stats().people).toBe(2);
    expect(g.uploadedBy("stevemao")).toEqual({ uploaded: 1, bare: 1 });
    // Facts arriving again replace the old uploads instead of doubling them.
    g.addReleases({ "left-pad@1.3.0": { publisher: "stevemao", trusted: false, provenance: false } });
    expect(g.uploadedBy("stevemao")).toEqual({ uploaded: 1, bare: 1 });
  });
});

describe("releaseFacts", () => {
  it("reads npm's version document and drops e-mail addresses", async () => {
    const { releaseFacts } = await import("../src/core/npmMeta");
    expect(releaseFacts({ _npmUser: { name: "qix", email: "x@example.com" }, dist: {} })).toEqual({ publisher: "qix", trusted: false, provenance: false });
    expect(releaseFacts({ _npmUser: { name: "GitHub Actions", email: "x@example.com", trustedPublisher: { id: "github" } }, dist: { attestations: { provenance: { predicateType: "https://slsa.dev/provenance/v1" } } } }))
      .toEqual({ trusted: true, provenance: true });
    expect(releaseFacts(null)).toBeNull();
  });
});

describe("a monorepo", () => {
  it("does not count the project's own workspace packages", async () => {
    const { parseLockfile: parse } = await import("../src/core/lockfile");
    const g = new GraphDb(newRelate());
    g.load(parse(JSON.stringify({
      name: "mono", lockfileVersion: 3,
      packages: {
        "": { name: "mono", workspaces: ["packages/*"] },
        "node_modules/app": { resolved: "packages/app", link: true },
        "packages/app": { version: "1.0.0", dependencies: { dep: "^1" } },
        "node_modules/dep": { version: "1.0.0" },
      },
    })), { "dep@1.0.0": { maintainers: ["dana"] } });
    expect(g.stats()).toEqual({ packages: 1, dependencies: 2, people: 1, bundled: 0 });
    expect(g.rankPeople()).toMatchObject([{ person: "dana", reach: 1, share: 1 }]);
    expect(g.rankPackages().map((p) => p.key)).toEqual(["dep@1.0.0"]);
  });
});

describe("GraphDb with a bundled dependency", () => {
  const graph = parseLockfile(JSON.stringify({
    name: "app",
    lockfileVersion: 3,
    packages: {
      "": { name: "app", dependencies: { tool: "^1.0.0" } },
      "node_modules/tool": { version: "1.0.0", bundleDependencies: ["ms"], dependencies: { ms: "^2.0.0" } },
      "node_modules/tool/node_modules/ms": { version: "2.1.0", inBundle: true },
    },
  }));
  const g = new GraphDb(newRelate());
  g.load(graph, { "tool@1.0.0": { maintainers: ["toolmaker"] }, "ms@2.1.0": { maintainers: ["msmaker"] } });

  it("links the bundler to what it bundles", () => {
    expect(g.run("MATCH (a:Package)-[:BUNDLES]->(b:Package {bundled: true}) RETURN a.name AS a, b.name AS b")).toEqual([{ a: "tool", b: "ms" }]);
  });
  it("does not count the bundled package's accounts as keyholders", () => {
    expect(g.run("MATCH (m:Person)-[:MAINTAINS]->(k) RETURN m.name AS m, k.name AS k")).toEqual([{ m: "toolmaker", k: "tool" }]);
    expect(g.stats().people).toBe(1);
  });
});

describe("incident replay with a bundled copy", () => {
  const graph = parseLockfile(JSON.stringify({
    name: "app",
    lockfileVersion: 3,
    packages: {
      "": { name: "app", dependencies: { tool: "^1.0.0", web: "^1.0.0" } },
      "node_modules/tool": { version: "1.0.0", bundleDependencies: ["ms"], dependencies: { ms: "^2.0.0" } },
      "node_modules/tool/node_modules/ms": { version: "2.1.0", inBundle: true },
      "node_modules/web": { version: "1.0.0", dependencies: { ms: "^2.0.0" } },
      "node_modules/ms": { version: "2.1.1" },
    },
  }));
  const g = new GraphDb(newRelate());
  g.load(graph, {});
  it("counts only requests a fresh install would resolve again", () => {
    const r = g.replay([{ name: "ms", badVersion: "2.1.9" }]);
    expect(r.fresh.parents).toEqual(["web@1.0.0"]);
    expect(r.byName.hits.sort()).toEqual(["ms@2.1.0", "ms@2.1.1"]);
  });
});
