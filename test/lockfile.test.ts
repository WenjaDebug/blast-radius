import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { forPlatform, parseLockfile, productionOnly, ROOT_KEY, LockfileError } from "../src/core/lockfile";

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
    expect(parseLockfile(tiny).edges).toContainEqual([ROOT_KEY, "t@1.0.0", "^1.0.0", "dev"]);
  });

  it("keeps peer dependencies as edges when they are installed", () => {
    const g = parseLockfile(JSON.stringify({
      name: "p", lockfileVersion: 3,
      packages: {
        "": { name: "p", dependencies: { "react-dom": "^19" } },
        "node_modules/react-dom": { version: "19.0.0", peerDependencies: { react: "^19", missing: "^1" } },
        "node_modules/react": { version: "19.0.0" },
      },
    }));
    expect(g.edges).toContainEqual(["react-dom@19.0.0", "react@19.0.0", "^19", "peer"]);
    expect(g.edges).toContainEqual(["<root>", "react-dom@19.0.0", "^19", "prod"]);
    expect(g.edges.some(([, b]) => b.startsWith("missing"))).toBe(false);
  });

  it("rejects old and broken lockfiles with a readable message", () => {
    expect(() => parseLockfile("{")).toThrow(LockfileError);
    expect(() => parseLockfile('{"lockfileVersion":1,"dependencies":{}}')).toThrow(/lockfileVersion 1/);
  });

  it("parses a real 800-package lockfile", () => {
    const real = readFileSync(new URL("../public/examples/acme-webshop/package-lock.json", import.meta.url), "utf8");
    const g = parseLockfile(real);
    expect(g.packages.length).toBeGreaterThan(700);
    expect(g.edges.length).toBeGreaterThan(1500);
  });
});

describe("productionOnly", () => {
  it("drops dev-only packages and the project's dev edges", () => {
    const g = productionOnly(parseLockfile(tiny));
    expect(g.packages.map((p) => p.key).sort()).toEqual(["<root>", "a@1.0.0", "b@1.0.0", "c@2.0.0", "left-pad@1.3.0"]);
    expect(g.edges.some(([a, b]) => a === ROOT_KEY && b === "t@1.0.0")).toBe(false);
    expect(g.edges.length).toBe(6);
  });
});

describe("forPlatform", () => {
  const lock = (extra: Record<string, unknown>) => parseLockfile(JSON.stringify({
    name: "p", lockfileVersion: 3,
    packages: {
      "": { name: "p", dependencies: { sharp: "^0.33.0", "dev-only": "^1" } },
      "node_modules/sharp": { version: "0.33.5", optionalDependencies: { "@img/sharp-linux-x64": "0.33.5", "@img/sharp-linuxmusl-x64": "0.33.5", "@img/sharp-darwin-arm64": "0.33.5", "@img/sharp-wasm32": "0.33.5" } },
      "node_modules/@img/sharp-linux-x64": { version: "0.33.5", optional: true, os: ["linux"], cpu: ["x64"] },
      "node_modules/@img/sharp-linuxmusl-x64": { version: "0.33.5", optional: true, os: ["linux"], cpu: ["x64"] },
      "node_modules/@img/sharp-darwin-arm64": { version: "0.33.5", optional: true, os: ["darwin"], cpu: ["arm64"] },
      "node_modules/@img/sharp-wasm32": { version: "0.33.5", optional: true, cpu: ["wasm32"] },
      "node_modules/dev-only": { version: "1.0.0", devOptional: true },
      ...extra,
    },
  }));

  it("keeps only what one linux x64 glibc machine installs", () => {
    const names = forPlatform(lock({})).packages.map((p) => p.name).sort();
    expect(names).toEqual(["@img/sharp-linux-x64", "dev-only", "p", "sharp"]);
    expect(forPlatform(lock({}), { os: "darwin", cpu: "arm64", libc: "glibc" }).packages.map((p) => p.name)).toContain("@img/sharp-darwin-arm64");
  });

  it("treats devOptional as dev", () => {
    expect(lock({}).packages.find((p) => p.name === "dev-only")?.dev).toBe(true);
  });

  it("follows npm's negation rule", () => {
    const g = lock({ "node_modules/not-win": { version: "1.0.0", os: ["!win32"] } });
    expect(forPlatform(g).packages.some((p) => p.name === "not-win")).toBe(true);
    expect(forPlatform(g, { os: "win32", cpu: "x64", libc: "glibc" }).packages.some((p) => p.name === "not-win")).toBe(false);
  });
});
