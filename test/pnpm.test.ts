import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { directDependencies, parseLockfile, productionOnly, ROOT_KEY, LockfileError } from "../src/core/lockfile";

// Both fixtures are real pnpm output (pnpm 9 and pnpm 8) for the same project:
// ms, react-dom with its peer react, debug under the alias my-debug, a
// workspace package lib, and left-pad as a dev dependency.
for (const [label, file] of [["pnpm 9 (lockfile 9.0)", "pnpm-v9.yaml"], ["pnpm 8 (lockfile 6.0)", "pnpm-v6.yaml"]]) {
  describe(label, () => {
    const g = parseLockfile(readFileSync(new URL(`./fixtures/${file}`, import.meta.url), "utf8"), "fixture-app");
    const keys = g.packages.map((p) => p.key);
    it("keys packages by name@version, with aliases resolved and peer variants merged", () => {
      expect(keys).toEqual(expect.arrayContaining([ROOT_KEY, "ms@2.1.3", "debug@4.3.4", "ms@2.1.2", "react-dom@18.2.0", "react@18.2.0", "loose-envify@1.4.0", "left-pad@1.3.0", "is-number@7.0.0"]));
      expect(keys.some((k) => k.includes("(") || k.startsWith("/") || k.startsWith("my-debug"))).toBe(false);
    });
    it("links workspace packages to the project", () => {
      const lib = g.packages.find((p) => p.name === "lib")!;
      expect(lib.workspace).toBe(true);
      expect(g.edges).toContainEqual([ROOT_KEY, lib.key, "", "workspace"]);
      expect(g.edges.some(([a, b]) => a === lib.key && b === "is-number@7.0.0")).toBe(true);
    });
    it("keeps the project's ranges and marks peers", () => {
      expect(g.edges.find(([a, b]) => a === ROOT_KEY && b === "debug@4.3.4")?.[2]).toBe("npm:debug@4.3.4");
      expect(g.edges.find(([a, b]) => a === "react-dom@18.2.0" && b === "react@18.2.0")).toEqual(["react-dom@18.2.0", "react@18.2.0", "^18.2.0", "peer"]);
    });
    it("separates dev tools from production", () => {
      const prod = productionOnly(g).packages.map((p) => p.key);
      expect(prod).not.toContain("left-pad@1.3.0");
      expect(prod).toEqual(expect.arrayContaining(["debug@4.3.4", "ms@2.1.2", "is-number@7.0.0"]));
      expect([...directDependencies(g, false)]).not.toContain("left-pad@1.3.0");
    });
  });
}

describe("pnpm errors", () => {
  it("refuses lockfile v5 with a way out", () => {
    expect(() => parseLockfile("lockfileVersion: 5.4\nspecifiers: {}\n")).toThrow(LockfileError);
  });
});
