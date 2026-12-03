import { describe, expect, it } from "vitest";
import { directDependencies, forPlatform, parseLockfile, productionOnly, ROOT_KEY, workspaceAt } from "../src/core/lockfile";
import { stripTrailingCommas } from "../src/core/bun";

// Shaped like a real bun.lock (Bun 1.2+): JSON with trailing commas.
const LOCK = `{
  "lockfileVersion": 1,
  "workspaces": {
    "": {
      "name": "shop",
      "dependencies": { "web": "workspace:*", "ms": "^2.1.3", "fork": "github:o/fork#abc1234", },
      "devDependencies": { "esbuild": "^0.25.0", },
      "peerDependencies": { "typescript": "^5", },
      "optionalPeers": ["typescript"],
    },
    "apps/web": {
      "name": "web",
      "dependencies": { "ms": "^1.0.0", "lib": "^1.0.0", },
    },
  },
  "catalog": { "ms": "2.1.3", },
  "packages": {
    "web": ["web@workspace:apps/web"],
    "ms": ["ms@2.1.3", "", {}, "sha512-a"],
    "web/ms": ["ms@1.0.0", "", {}, "sha512-b"],
    "lib": ["lib@1.0.0", "", { "dependencies": { "ms": "^1.0.0", "debug": "^4" }, "peerDependencies": { "react": "*", "zod": "*" }, "optionalPeers": ["zod"] }, "sha512-c"],
    "lib/ms": ["ms@1.0.1", "", {}, "sha512-d"],
    "debug": ["debug@4.4.0", "", { "dependencies": { "ms": "^2.1.3" } }, "sha512-e"],
    "react": ["react@19.0.0", "", {}, "sha512-f"],
    "zod": ["zod@4.0.0", "", {}, "sha512-g"],
    "typescript": ["typescript@5.9.3", "", {}, "sha512-h"],
    "fork": ["fork@github:o/fork#abc1234", {}, "o-fork-abc1234", "sha512-i"],
    "esbuild": ["esbuild@0.25.0", "", { "optionalDependencies": { "@esbuild/linux-x64": "0.25.0", "@esbuild/darwin-arm64": "0.25.0" } }, "sha512-j"],
    "@esbuild/linux-x64": ["@esbuild/linux-x64@0.25.0", "", { "os": "linux", "cpu": "x64" }, "sha512-k"],
    "@esbuild/darwin-arm64": ["@esbuild/darwin-arm64@0.25.0", "", { "os": "darwin", "cpu": "arm64" }, "sha512-l"],
  }
}
`;

describe("bun.lock", () => {
  const g = parseLockfile(LOCK);
  const edges = g.edges.map(([a, b, , k]) => `${a} -> ${b} (${k})`);

  it("reads JSON with trailing commas, and only outside strings", () => {
    expect(stripTrailingCommas('{"a": [1, 2,], "b": "x,}",}')).toBe('{"a": [1, 2], "b": "x,}"}');
    expect(g.projectName).toBe("shop");
  });

  it("resolves like node_modules: a workspace's or a package's own copy first, then the hoisted one", () => {
    expect(edges).toContain("web@0.0.0-workspace -> ms@1.0.0 (prod)");
    expect(edges).toContain("lib@1.0.0 -> ms@1.0.1 (prod)");
    expect(edges).toContain("debug@4.4.0 -> ms@2.1.3 (prod)");
    expect(edges).toContain(`${ROOT_KEY} -> ms@2.1.3 (prod)`);
    expect(edges).toContain(`${ROOT_KEY} -> web@0.0.0-workspace (workspace)`);
    expect(workspaceAt(g, "apps/web")?.name).toBe("web");
  });

  it("splits production from dev tools and optional peers, and drops other platforms", () => {
    const prod = productionOnly(forPlatform(g)).packages.map((p) => p.key).sort();
    expect(prod).toEqual([ROOT_KEY, "debug@4.4.0", "fork@github:o/fork#abc1234", "lib@1.0.0", "ms@1.0.0", "ms@1.0.1", "ms@2.1.3", "react@19.0.0", "web@0.0.0-workspace"].sort());
    const all = forPlatform(g).packages.map((p) => p.key);
    expect(all).toContain("@esbuild/linux-x64@0.25.0");
    expect(all).not.toContain("@esbuild/darwin-arm64@0.25.0");
    expect(directDependencies(forPlatform(g), false)).toEqual(new Set(["ms@2.1.3", "fork@github:o/fork#abc1234", "ms@1.0.0", "lib@1.0.0"]));
  });

  it("marks a git dependency so npm is not asked about it", () => {
    expect(g.packages.find((p) => p.name === "fork")?.origin).toBe("git");
  });

  it("refuses a newer lockfile version instead of guessing", () => {
    expect(() => parseLockfile(LOCK.replace('"lockfileVersion": 1', '"lockfileVersion": 2'))).toThrow(/newer than Keyholders knows/);
  });
});
