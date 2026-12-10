import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLATFORM, forPlatform, productionOnly } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { policy } from "../src/core/policy";
import { exampleGraph } from "../scripts/example-graph";

describe("policy from the graph", () => {
  const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
  const db = new GraphDb(openNativeStore(":memory:"));
  db.load(productionOnly(forPlatform(exampleGraph(dir), DEFAULT_PLATFORM)), JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8")));
  const p = policy(db);

  it("puts the direct dependencies that bring the widest-reaching accounts in the slow lane", () => {
    expect(p.wide[0]).toBe("dougwilson");
    for (const name of ["express", "next-auth"]) expect(p.slow.map((s) => s.name)).toContain(name);
    expect(p.slow.length).toBeLessThan(p.direct);
  });

  it("writes files a team can commit", () => {
    const r = JSON.parse(p.files.renovate);
    expect(r.minimumReleaseAge).toBe("3 days");
    expect(r.packageRules[0].minimumReleaseAge).toBe("7 days");
    expect(r.packageRules[0].matchPackageNames).toEqual(p.slow.map((s) => s.name));
    expect(p.files.age).toMatchObject({ file: ".npmrc" });
    expect(p.files.age!.text).toContain("min-release-age=3");
    expect(p.files.ci).toContain("package-lock.json --diff");
    expect(p.files.ci).toContain("--max-new-accounts 0");
    expect(p.files.scripts).toContain("npm approve-scripts sharp");
  });
  it("gives the page's pinned tarball as the Action at the same commit", () => {
    const sha = "ef28feb77010b85acf9335f0dfb1632f3618b1a5";
    const ci = policy(db, { cli: `https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/${sha}` }).files.ci;
    expect(ci).toContain(`- uses: WenjaDebug/blast-radius@${sha}`);
    expect(ci).toContain("    lockfile: package-lock.json");
    expect(ci).toContain("    max-new-accounts: 0");
    expect(ci).not.toContain("npx");
  });

  it("speaks the package manager of the lockfile", () => {
    const pnpm = policy(db, { manager: "pnpm" });
    expect(pnpm.files.age).toMatchObject({ file: "pnpm-workspace.yaml" });
    expect(pnpm.files.age!.text).toContain("minimumReleaseAge: 4320");
    expect(pnpm.files.ci).toContain("pnpm-lock.yaml --diff");
    expect(pnpm.files.scripts).toContain('"sharp@0.33.5": true');
    const yarn = policy(db, { manager: "yarn" });
    expect(yarn.files.age!.text).toContain("npmMinimalAgeGate: 4320");
    expect(yarn.files.ci).toContain("yarn.lock --diff");
    expect(policy(db, { manager: "yarn1" }).files.age).toBeUndefined();
    const bun = policy(db, { manager: "bun" });
    expect(bun.files.age!.text).toContain("minimumReleaseAge = 259200");
    expect(bun.files.scripts).toContain("trustedDependencies");
  });
});

describe("which package manager wrote the lockfile", () => {
  const read = (p: string) => readFileSync(new URL(`../public/examples/${p}`, import.meta.url), "utf8");
  it("reads it from the lockfile", async () => {
    const { parseLockfile } = await import("../src/core/lockfile");
    expect(parseLockfile(read("node-red/package-lock.json")).manager).toBeUndefined();
    expect(parseLockfile(read("excalidraw/pnpm-lock.yaml")).manager).toBe("pnpm");
    expect(parseLockfile(read("outline/yarn.lock"), "outline", JSON.parse(read("outline/manifests.json"))).manager).toBe("yarn");
    expect(parseLockfile(read("react/yarn.lock"), "react", JSON.parse(read("react/manifests.json"))).manager).toBe("yarn1");
  });
});
