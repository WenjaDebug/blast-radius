import { describe, expect, it } from "vitest";
import { suggestVersion, whatIfIncident } from "../src/core/whatif";
import type { PackageNode } from "../src/core/lockfile";

const pkg = (name: string, version: string): PackageNode => ({ key: `${name}@${version}`, name, version, license: "", dev: false });

describe("what if", () => {
  it("suggests the next patch of the newest installed copy", () => {
    const packages = [pkg("debug", "2.6.9"), pkg("debug", "4.4.3"), pkg("ms", "2.1.3")];
    expect(suggestVersion(packages, "debug")).toBe("4.4.4");
    expect(suggestVersion(packages, "left-pad")).toBeNull();
  });

  it("builds an incident the replay understands", () => {
    expect(whatIfIncident("debug", "4.4.4").packages).toEqual([{ name: "debug", badVersion: "4.4.4" }]);
  });
});
