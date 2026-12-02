import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { forPlatform, parseLockfile, productionOnly } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { installScripts } from "../src/core/install";

const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
const graph = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
const maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));

describe("code that runs at npm install", () => {
  it("lists the packages with an install script and who can publish them", () => {
    const db = new GraphDb(openNativeStore(":memory:"));
    db.load(productionOnly(graph), maintainers);
    const r = installScripts(db);
    expect(r.known).toBe(true);
    expect(r.packages.map((p) => p.name)).toEqual(["sharp"]); // fsevents is for macOS only
    expect(r.packages[0].chain).toEqual(["sharp"]);
    expect(r.accounts).toEqual(r.packages[0].accounts);
  });

  it("says nothing when the lockfile does not record install scripts", () => {
    const db = new GraphDb(openNativeStore(":memory:"));
    db.load({ ...graph, packages: graph.packages.map((p) => ({ ...p, installScript: undefined })) }, maintainers);
    expect(installScripts(db)).toEqual({ known: false, packages: [], accounts: [] });
  });
});
