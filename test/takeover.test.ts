import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { forPlatform, parseLockfile } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { simulateTakeover } from "../src/core/takeover";

// The example web shop, with npm's lists as of its snapshot, in the native
// client (explicit transactions are a feature of the native client).
const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
const graph = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
const maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));

describe("takeover simulation", () => {
  const store = openNativeStore(":memory:");
  const db = new GraphDb(store);
  db.load(graph, maintainers);
  const t = simulateTakeover(db, store, ["dougwilson", "no-such-account"]);

  it("publishes a new patch release of each package the account can publish", () => {
    expect(t.accounts).toEqual(["dougwilson"]);
    expect(t.unknown).toEqual(["no-such-account"]);
    expect(t.releases).toContainEqual({ name: "cors", version: "2.8.7" });
    expect(t.releases.length).toBe(db.maintained("dougwilson").length);
  });

  it("finds what a fresh install would take, and nothing through the lockfile", () => {
    expect(t.locked).toBe(0);
    expect(t.production.replaced).toBeGreaterThan(0);
    expect(t.production.direct).toEqual(expect.arrayContaining(["cors", "express"]));
    expect(t.production.chains[0]).toEqual(["cors@2.8.7 (new)"]);
  });

  it("leaves the store as it was", () => {
    expect(t.after).toEqual(t.before);
    expect(db.run<{ n: number }>("MATCH (p:Package) WHERE p.malicious OR p.version = '2.8.7' RETURN count(p) AS n")[0].n).toBe(0);
    expect(db.run<{ n: number }>("MATCH (a:Person) WHERE a.takenOver RETURN count(a) AS n")[0].n).toBe(0);
  });

  it("keeps a dev tool's account out of production", () => {
    const devOnly = db.run<{ name: string }>("MATCH (a:Person)-[:MAINTAINS]->(p:Package) WITH a, collect(p.dev) AS d WHERE all(x IN d WHERE x) RETURN a.name AS name ORDER BY size(d) DESC LIMIT 1")[0].name;
    const d = simulateTakeover(db, store, [devOnly]);
    expect(d.releases.length).toBeGreaterThan(0);
    expect(d.production.replaced).toBe(0);
    expect(d.installTime).toBeGreaterThan(0);
  });
});
