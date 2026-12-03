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
    expect(p.files.npmrc).toContain("min-release-age=3");
    expect(p.files.ci).toContain("--max-new-accounts 0");
    expect(p.files.ci).toContain("npm approve-scripts sharp");
  });
});
