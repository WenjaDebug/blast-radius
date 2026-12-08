// The release guard on an update (src/core/guard.ts): the Cypher signals, on
// a database that also holds the project, so each flag carries its reach.
import { describe, expect, it } from "vitest";
import { GraphDb } from "../src/core/graphdb";
import { guardUpdate, reasons } from "../src/core/guard";
import type { VersionLog } from "../src/core/history";
import { parseLockfile } from "../src/core/lockfile";
import { newRelate } from "./relate";

const pkg = (name: string, version: string) => ({ key: `${name}@${version}`, name, version });
const project = parseLockfile(JSON.stringify({
  name: "p", version: "1.0.0", lockfileVersion: 3,
  packages: {
    "": { name: "p", version: "1.0.0", dependencies: { app: "1.0.0" } },
    "node_modules/app": { version: "1.0.0", resolved: "https://registry.npmjs.org/app/-/app-1.0.0.tgz", dependencies: { lib: "^2.0.0" } },
    "node_modules/lib": { version: "2.1.0", resolved: "https://registry.npmjs.org/lib/-/lib-2.1.0.tgz", dependencies: { fresh: "0.0.1" } },
    "node_modules/fresh": { version: "0.0.1", resolved: "https://registry.npmjs.org/fresh/-/fresh-0.0.1.tgz" },
  },
}));

const logs: Record<string, VersionLog> = {
  lib: [
    { v: "1.0.0", at: "2019-01-01T00:00:00Z", by: "owner", attested: false, deps: [] },
    { v: "2.0.0", at: "2020-01-01T00:00:00Z", by: "owner", attested: false, deps: [] },
    { v: "2.1.0", at: "2026-11-01T00:00:00Z", by: "stranger", attested: false, deps: ["fresh"], script: true },
  ],
  fresh: [{ v: "0.0.1", at: "2026-10-30T00:00:00Z", by: "stranger", attested: false }],
};

describe("guardUpdate", () => {
  it("flags the new version with its facts and its reach in the project", async () => {
    const fetched: string[][] = [];
    const fetch = async (names: string[]) => {
      fetched.push(names);
      return Object.fromEntries(names.map((n) => [n, logs[n] ?? []]));
    };
    const r = await guardUpdate(new GraphDb(newRelate()), project, [pkg("lib", "2.1.0")], {}, fetch);
    expect(r.checked).toBe(1);
    const [f] = r.flagged;
    expect(f.signals.sort()).toEqual(["dormant", "install-script-added", "new-uploader", "young-dependency"]);
    expect(f.youngDep).toBe("fresh");
    expect(f.reach).toBe(2); // lib itself and app, which depends on it
    expect(reasons(f)).toContain("The uploading account had never released lib before.");
    expect(fetched).toEqual([["lib"], ["fresh"]]);
  });
});
