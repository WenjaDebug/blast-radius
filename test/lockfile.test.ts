import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLockfile, ROOT_KEY, LockfileError } from "../src/core/lockfile";

const tiny = readFileSync(new URL("./fixtures/tiny-lock.json", import.meta.url), "utf8");

describe("parseLockfile", () => {
  it("keys packages by name@version and keeps nested versions apart", () => {
    const g = parseLockfile(tiny);
    expect(g.projectName).toBe("tiny-app");
    expect(g.packages.map((p) => p.key).sort()).toEqual(
      [ROOT_KEY, "a@1.0.0", "b@1.0.0", "c@1.0.0", "c@2.0.0", "left-pad@1.3.0", "t@1.0.0"].sort(),
    );
  });

  it("resolves dependencies the way node does (nearest node_modules first)", () => {
    const edges = parseLockfile(tiny).edges.map(([a, b]) => `${a} -> ${b}`);
    expect(edges).toContain("t@1.0.0 -> c@1.0.0"); // nested copy, not the hoisted c@2
    expect(edges).toContain("c@2.0.0 -> left-pad@1.3.0");
    expect(edges).toContain(`${ROOT_KEY} -> t@1.0.0`); // root dev dependency counts
  });

  it("rejects old and broken lockfiles with a readable message", () => {
    expect(() => parseLockfile("{")).toThrow(LockfileError);
    expect(() => parseLockfile('{"lockfileVersion":1,"dependencies":{}}')).toThrow(/lockfileVersion 1/);
  });

  it("parses a real 1,300-package lockfile", () => {
    const real = readFileSync(new URL("../public/examples/react-express/package-lock.json", import.meta.url), "utf8");
    const g = parseLockfile(real);
    expect(g.packages.length).toBeGreaterThan(1000);
    expect(g.edges.length).toBeGreaterThan(2000);
  });
});
