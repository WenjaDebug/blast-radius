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
