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
    expect(r.affected).toBe(4); // a, c@2, b, root
    expect(r.affectedDirect.sort()).toEqual(["a@1.0.0", "b@1.0.0"]);
  });

  it("explains why a package is installed", () => {
    expect(g.why("left-pad@1.3.0")).toContainEqual(["<root>", "a@1.0.0", "left-pad@1.3.0"]);
  });

  it("ranks packages by blast radius", () => {
    expect(g.rankPackages(2)).toMatchObject([{ key: "left-pad@1.3.0", affected: 4 }, { key: "a@1.0.0", affected: 3 }]);
  });

  it("ranks people by how much they could break", () => {
    const top = g.rankPeople(3);
    expect(top[0]).toMatchObject({ person: "stevemao", packages: 2 });
    expect(g.personBlast("alice").sort()).toEqual(["<root>", "a@1.0.0", "c@2.0.0", "b@1.0.0"].sort());
  });

  it("returns the subgraph to draw", () => {
    expect(g.blastEdges("left-pad@1.3.0").length).toBeGreaterThanOrEqual(5);
  });
});

describe("GraphDb on a real lockfile", () => {
  it("ranks 1,300 packages fast enough for a browser", () => {
    const real = parseLockfile(readFileSync(new URL("../public/examples/react-express/package-lock.json", import.meta.url), "utf8"));
    const g = new GraphDb(newRelate());
    g.load(real);
    const t = performance.now();
    const top = g.rankPackages(5);
    const ms = performance.now() - t;
    expect(top).toHaveLength(5);
    expect(ms).toBeLessThan(3000);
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
