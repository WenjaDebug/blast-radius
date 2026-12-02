import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { focusWorkspaces, forPlatform, parseLockfile, productionOnly, ROOT_KEY, LockfileError } from "../src/core/lockfile";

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

  it("links npm workspaces to the project and names them after their link", () => {
    // Shaped like socket.io's monorepo: the root lists only workspaces, and a
    // workspace entry often has no name of its own.
    const g = parseLockfile(JSON.stringify({
      name: "mono", lockfileVersion: 3,
      packages: {
        "": { name: "mono", workspaces: ["packages/*"], devDependencies: { mocha: "^10" } },
        "node_modules/engine.io": { resolved: "packages/engine.io", link: true },
        "node_modules/@scope/emitter": { resolved: "packages/emitter", link: true },
        "packages/engine.io": { version: "6.6.12", dependencies: { "@scope/emitter": "~3.1.0", ws: "^8" }, devDependencies: { tsd: "^1" } },
        "packages/emitter": { name: "@scope/emitter", version: "3.1.2" },
        "node_modules/ws": { version: "8.18.0" },
        "node_modules/tsd": { version: "1.0.0", dev: true },
        "node_modules/mocha": { version: "10.0.0", dev: true },
      },
    }));
    const keys = g.packages.map((p) => p.key).sort();
    expect(keys).toEqual(["<root>", "@scope/emitter@3.1.2", "engine.io@6.6.12", "mocha@10.0.0", "tsd@1.0.0", "ws@8.18.0"]);
    expect(g.packages.filter((p) => p.workspace).map((p) => p.name).sort()).toEqual(["@scope/emitter", "engine.io"]);
    const edges = g.edges.map(([a, b, , k]) => `${a}>${b}:${k}`).sort();
    expect(edges).toContain("<root>>engine.io@6.6.12:workspace");
    expect(edges).toContain("<root>>@scope/emitter@3.1.2:workspace");
    expect(edges).toContain("engine.io@6.6.12>@scope/emitter@3.1.2:prod");
    expect(edges).toContain("engine.io@6.6.12>tsd@1.0.0:dev");
    const prod = productionOnly(g).packages.map((p) => p.key).sort();
    expect(prod).toEqual(["<root>", "@scope/emitter@3.1.2", "engine.io@6.6.12", "ws@8.18.0"]);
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

  it("accepts a single string where npm usually writes a list", () => {
    const g = lock({
      "node_modules/sass-embedded-linux-x64": { version: "1.0.0", os: "linux", cpu: "x64", libc: "glibc" },
      "node_modules/sass-embedded-linux-musl-x64": { version: "1.0.0", os: ["linux"], cpu: ["x64"], libc: "musl" },
    });
    const names = forPlatform(g).packages.map((p) => p.name);
    expect(names).toContain("sass-embedded-linux-x64");
    expect(names).not.toContain("sass-embedded-linux-musl-x64");
  });
});

describe("bundled dependencies", () => {
  const lock = JSON.stringify({
    name: "app",
    lockfileVersion: 3,
    packages: {
      "": { name: "app", dependencies: { tool: "^1.0.0", debug: "^4.0.0" } },
      "node_modules/tool": { version: "1.0.0", bundleDependencies: ["debug", "ms"], dependencies: { debug: "^4.0.0", ms: "^2.0.0" } },
      "node_modules/tool/node_modules/debug": { version: "4.1.0", inBundle: true, dependencies: { ms: "^2.0.0" } },
      "node_modules/tool/node_modules/ms": { version: "2.1.0", inBundle: true },
      "node_modules/debug": { version: "4.3.0" },
    },
  });
  it("marks packages that ship inside another package's tarball, with the bundler", () => {
    const g = parseLockfile(lock);
    const by = Object.fromEntries(g.packages.map((p) => [p.key, p]));
    expect(by["debug@4.1.0"]).toMatchObject({ bundled: true, bundledBy: "tool@1.0.0" });
    expect(by["ms@2.1.0"]).toMatchObject({ bundled: true, bundledBy: "tool@1.0.0" });
    expect(by["debug@4.3.0"].bundled).toBeUndefined();
    expect(by["tool@1.0.0"].bundled).toBeUndefined();
  });
  it("does not mark a version that is also installed from the registry", () => {
    const both = JSON.parse(lock);
    both.packages[""].dependencies.ms = "^2.0.0";
    both.packages["node_modules/ms"] = { version: "2.1.0" };
    const ms = parseLockfile(JSON.stringify(both)).packages.find((p) => p.key === "ms@2.1.0")!;
    expect(ms.bundled).toBeUndefined();
  });
});

describe("focusWorkspaces", () => {
  it("counts only the chosen workspaces and what they pull in", () => {
    const text = readFileSync(new URL("./fixtures/yarn-v1/yarn.lock", import.meta.url), "utf8");
    const m = (p: string) => JSON.parse(readFileSync(new URL(`./fixtures/yarn-v1/${p}`, import.meta.url), "utf8"));
    const g = parseLockfile(text, "shop", { ".": m("package.json"), "packages/api": m("packages/api/package.json"), "packages/util": m("packages/util/package.json") });
    const util = focusWorkspaces(g, ["@shop/util@0.0.0-workspace"]);
    expect(util.packages.map((p) => p.name).sort()).toEqual(["@shop/util", "ms", "shop"]);
    expect(util.packages.find((p) => p.name === "ms")!.dev).toBe(true); // a devDependency of util; debug is not counted
    const api = focusWorkspaces(g, ["@shop/api@0.0.0-workspace"]);
    expect(productionOnly(api).packages.map((p) => p.name).sort()).toEqual(["@shop/api", "@shop/util", "debug", "ms", "shop"]);
  });
});
