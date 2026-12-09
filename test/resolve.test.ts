import { describe, expect, it } from "vitest";
import { resolveManifest } from "../src/core/resolve";
import { forPlatform } from "../src/core/lockfile";

// A tiny registry: npm's abbreviated documents, by name.
const v = (version: string, extra: object = {}) => ({ version, ...extra });
const REG: Record<string, object> = {
  app: { name: "app", "dist-tags": { latest: "2.0.0" }, versions: { "1.0.0": v("1.0.0"), "1.5.0": v("1.5.0", { dependencies: { util: "^1.0.0", "old-util": "npm:util@^0.9.0" } }), "2.0.0": v("2.0.0") } },
  util: { name: "util", "dist-tags": { latest: "1.2.0" }, versions: { "0.9.1": v("0.9.1"), "1.1.0": v("1.1.0"), "1.2.0": v("1.2.0"), "1.3.0-beta": v("1.3.0-beta") } },
  native: { name: "native", "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": v("1.0.0", { hasInstallScript: true, optionalDependencies: { "@n/native-linux-x64": "1.0.0", "@n/native-darwin-arm64": "1.0.0" }, peerDependencies: { util: "^1.1.0", gone: "*" }, peerDependenciesMeta: { gone: { optional: true } } }) } },
  "@n/native-linux-x64": { name: "@n/native-linux-x64", "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": v("1.0.0") } },
  "@n/native-darwin-arm64": { name: "@n/native-darwin-arm64", "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": v("1.0.0") } },
};
const fetchImpl = (async (url: string) => {
  const name = decodeURIComponent(String(url).replace("https://registry.npmjs.org/", ""));
  return REG[name] ? new Response(JSON.stringify(REG[name])) : new Response("{}", { status: 404 });
}) as typeof fetch;

describe("resolving a package.json without a lockfile", () => {
  it("picks versions the way npm does: latest when it fits, otherwise the newest match, aliases by their real name", async () => {
    const g = await resolveManifest({ name: "probe", dependencies: { app: "^1.0.0", util: "*" } }, { fetchImpl });
    const keys = g.packages.map((p) => p.key).sort();
    expect(keys).toEqual(["<root>", "app@1.5.0", "util@0.9.1", "util@1.2.0"]);
    expect(g.edges).toContainEqual(["app@1.5.0", "util@0.9.1", "npm:util@^0.9.0", "prod"]);
    expect(g.edges).toContainEqual(["<root>", "util@1.2.0", "*", "prod"]); // latest, not the beta
  });

  it("follows optional builds and required peers, records install scripts, and leaves other platforms to forPlatform", async () => {
    const g = await resolveManifest({ dependencies: { native: "^1.0.0" } }, { fetchImpl });
    expect(g.packages.find((p) => p.name === "native")!.installScript).toBe(true);
    expect(g.edges).toContainEqual(["native@1.0.0", "util@1.2.0", "^1.1.0", "peer"]);
    expect(g.packages.some((p) => p.name === "gone")).toBe(false);
    const names = forPlatform(g).packages.map((p) => p.name);
    expect(names).toContain("@n/native-linux-x64");
    expect(names).not.toContain("@n/native-darwin-arm64");
  });

  it("says what it could not resolve", async () => {
    const g = await resolveManifest({ dependencies: { app: "^1.0.0", nope: "^1.0.0" } }, { fetchImpl });
    expect(g.note).toMatch(/1 request could not be resolved \(nope@\^1\.0\.0\)/);
  });
});

describe("resolving: what the registry and package.json files really contain", () => {
  const reg: Record<string, object> = {
    ...REG,
    lib: { name: "lib", "dist-tags": { latest: "1.0.0", next: "2.0.0-rc.1" }, versions: { "1.0.0": v("1.0.0", { dependencies: { util: "^1.0.0" }, peerDependencies: { util: "^1.0.0" } }), "2.0.0-rc.1": v("2.0.0-rc.1") } },
    broken: "not json",
  };
  const serve = (flaky: Set<string> = new Set()) => (async (url: string) => {
    const name = decodeURIComponent(String(url).replace("https://registry.npmjs.org/", ""));
    if (flaky.delete(name)) throw new TypeError("Failed to fetch");
    const doc = reg[name];
    return doc === undefined ? new Response("{}", { status: 404 }) : new Response(typeof doc === "string" ? doc : JSON.stringify(doc));
  }) as typeof fetch;

  it("follows dist-tags such as next", async () => {
    const g = await resolveManifest({ dependencies: { lib: "next" } }, { fetchImpl: serve() });
    expect(g.packages.map((p) => p.key)).toContain("lib@2.0.0-rc.1");
  });

  it("keeps one edge when a package lists the same name as dependency and peer", async () => {
    const g = await resolveManifest({ dependencies: { lib: "^1.0.0" } }, { fetchImpl: serve() });
    expect(g.edges.filter(([a, b]) => a === "lib@1.0.0" && b === "util@1.2.0")).toHaveLength(1);
  });

  it("retries a failed connection once and treats a document that is not JSON as missing", async () => {
    const g = await resolveManifest({ dependencies: { lib: "^1.0.0", broken: "^1.0.0" } }, { fetchImpl: serve(new Set(["lib"])) });
    expect(g.packages.map((p) => p.key)).toContain("lib@1.0.0");
    expect(g.note).toMatch(/broken@\^1\.0\.0/);
  });

  it("skips git, file and workspace requests instead of asking npm", async () => {
    const g = await resolveManifest({ dependencies: { a: "github:o/a", b: "file:../b", c: "workspace:*", util: "^1.0.0" } }, { fetchImpl: serve() });
    expect(g.packages.map((p) => p.key).sort()).toEqual(["<root>", "util@1.2.0"]);
  });
  it("tells a blocked registry apart from a package npm does not have", async () => {
    const blocked = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
    await expect(resolveManifest({ dependencies: { express: "latest" } }, { fetchImpl: blocked })).rejects.toThrow(/Could not reach registry\.npmjs\.org/);
    await expect(resolveManifest({ dependencies: { "no-such-package": "latest" } }, { fetchImpl })).rejects.toThrow(/npm did not answer/);
  }, 15_000);
});
