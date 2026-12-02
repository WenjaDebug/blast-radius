import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { forPlatform, LockfileError, parseLockfile, productionOnly, ROOT_KEY } from "../src/core/lockfile";
import { collectManifests, yarnWorkspaceDirs } from "../src/core/yarn";

const fixture = (p: string) => readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8");
const json = (p: string) => JSON.parse(fixture(p));
const names = (g: { packages: { name: string }[] }) => g.packages.map((p) => p.name).sort();

// A project with workspaces (packages/api, packages/util), an alias, a dev tool
// with platform builds, and a workspace that asks for another by version.
describe("Yarn 1", () => {
  const text = fixture("yarn-v1/yarn.lock");
  const manifests = { ".": json("yarn-v1/package.json"), "packages/api": json("yarn-v1/packages/api/package.json"), "packages/util": json("yarn-v1/packages/util/package.json") };
  const g = parseLockfile(text, "shop", manifests);

  it("needs the package.json, since the lockfile does not list the project", () => {
    expect(() => parseLockfile(text, "shop")).toThrow(LockfileError);
    expect(() => parseLockfile(text, "shop")).toThrow(/Add the package\.json/);
  });

  it("keys packages by name@version, with aliases resolved", () => {
    expect(g.packages.map((p) => p.key)).toEqual(expect.arrayContaining([ROOT_KEY, "debug@4.4.0", "ms@2.1.3", "string-width@4.2.3", "esbuild@0.25.0"]));
    expect(g.packages.some((p) => p.name === "string-width-cjs")).toBe(false);
  });

  it("links workspaces, by name and by version", () => {
    const api = g.packages.find((p) => p.name === "@shop/api")!;
    expect(api.workspace).toBe(true);
    expect(g.edges).toContainEqual([ROOT_KEY, api.key, "", "workspace"]);
    expect(g.edges).toContainEqual([api.key, "@shop/util@0.0.0-workspace", "1.0.0", "prod"]);
  });

  it("tells dev tools apart from the package.json files", () => {
    // ms is a devDependency of util, but debug needs it in production.
    expect(names(productionOnly(g))).toEqual(["@shop/api", "@shop/util", "debug", "ms", "shop", "string-width"]);
    expect(g.packages.find((p) => p.name === "esbuild")!.dev).toBe(true);
  });

  it("reads the platform of a native build from its name", () => {
    const mine = forPlatform(g);
    expect(names(mine)).toContain("@esbuild/linux-x64");
    expect(names(mine)).not.toContain("@esbuild/darwin-arm64");
  });

  it("says when workspace package.json files are missing", () => {
    expect(parseLockfile(text, "shop", { ".": manifests["."] }).note).toMatch(/workspaces \(packages\/\*\)/);
  });

  it("finds the workspace package.json files from the globs", async () => {
    const files: Record<string, string> = {
      "package.json": fixture("yarn-v1/package.json"),
      "packages/api/package.json": fixture("yarn-v1/packages/api/package.json"),
      "packages/util/package.json": fixture("yarn-v1/packages/util/package.json"),
      "packages/api/node_modules/x/package.json": "{}",
      "docs/package.json": "{}",
    };
    const got = await collectManifests(text, async (p) => files[p], async () => Object.keys(files));
    expect(Object.keys(got).sort()).toEqual([".", "packages/api", "packages/util"]);
  });
});

describe("Yarn 2+ (Berry)", () => {
  const text = fixture("yarn-berry.lock");
  const root = { name: "shop", dependencies: { "@shop/api": "workspace:*", react: "^18.2.0", resolve: "^1.22.0" } };
  const api = { name: "@shop/api", dependencies: { "@shop/util": "workspace:^", "react-dom": "^18.2.0" }, devDependencies: { vitest: "^3.0.0" } };
  const util = { name: "@shop/util", dependencies: { sharp: "^0.34.1" } };
  const g = parseLockfile(text, "shop", { ".": root, "packages/api": api, "packages/util": util });

  it("names the workspace folders", () => {
    expect(yarnWorkspaceDirs(text).sort()).toEqual(["packages/api", "packages/util"]);
  });

  it("resolves npm:, workspace: and patch: descriptors", () => {
    const keys = g.packages.map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(["react@18.2.0", "react-dom@18.2.0", "loose-envify@1.4.0", "resolve@1.22.8", "sharp@0.34.1", "@shop/util@0.0.0-workspace"]));
    expect(g.edges).toContainEqual([ROOT_KEY, "react@18.2.0", "^18.2.0", "prod"]);
  });

  it("links a peer to the installed version", () => {
    expect(g.edges).toContainEqual(["react-dom@18.2.0", "react@18.2.0", "^18.2.0", "peer"]);
  });

  it("splits dev tools with the package.json files", () => {
    expect(g.packages.find((p) => p.name === "vitest")!.dev).toBe(true);
    expect(g.packages.find((p) => p.name === "react-dom")!.dev).toBe(false);
    expect(g.note).toBeUndefined();
  });

  it("counts everything as production without them, and says so", () => {
    const bare = parseLockfile(text, "shop");
    expect(bare.packages.find((p) => p.name === "vitest")!.dev).toBe(false);
    expect(bare.note).toMatch(/No package\.json/);
    expect(bare.packages.find((p) => p.key === ROOT_KEY)!.name).toBe("shop");
  });

  it("keeps platform conditions and optional builds", () => {
    expect(names(forPlatform(g))).toContain("@img/sharp-linux-x64");
    expect(names(forPlatform(g))).not.toContain("@img/sharp-darwin-arm64");
    expect(g.edges).toContainEqual(["sharp@0.34.1", "@img/sharp-linux-x64@0.34.1", "0.34.1", "optional"]);
  });
});
