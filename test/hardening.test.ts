// Shapes found in real lockfiles that the first parsers got wrong.
import { describe, expect, it } from "vitest";
import { forPlatform, onRegistry, originOf, parseLockfile, productionOnly, ROOT_KEY, workspaceAt } from "../src/core/lockfile";
import { parsePnpmLock } from "../src/core/pnpm";
import { parseYarnLock } from "../src/core/yarn";
import { fetchRepoLockfile, listGlobFolders } from "../src/core/github";

const keys = (g: { packages: Array<{ key: string }> }) => g.packages.map((p) => p.key).sort();

describe("packages stranded by the platform or the scope", () => {
  // sharp asks for every platform build; only the wasm32 one needs the
  // WebAssembly runtime. On Linux x64 neither is installed.
  const lock = JSON.stringify({
    name: "app", lockfileVersion: 3,
    packages: {
      "": { name: "app", dependencies: { sharp: "^0.34.0" } },
      "node_modules/sharp": { version: "0.34.0", optionalDependencies: { "@img/sharp-linux-x64": "0.34.0", "@img/sharp-wasm32": "0.34.0" } },
      "node_modules/@img/sharp-linux-x64": { version: "0.34.0", os: ["linux"], cpu: ["x64"], optional: true },
      "node_modules/@img/sharp-wasm32": { version: "0.34.0", cpu: ["wasm32"], optional: true, dependencies: { "@emnapi/runtime": "^1.2.0" } },
      "node_modules/@emnapi/runtime": { version: "1.4.0", optional: true, dependencies: { tslib: "^2.4.0" } },
      "node_modules/tslib": { version: "2.8.1", optional: true },
    },
  });

  it("drops what only an excluded platform build pulls in", () => {
    const g = forPlatform(parseLockfile(lock));
    expect(keys(g)).toEqual([ROOT_KEY, "@img/sharp-linux-x64@0.34.0", "sharp@0.34.0"].sort());
    expect(g.edges.every(([a, b]) => g.packages.some((p) => p.key === a) && g.packages.some((p) => p.key === b))).toBe(true);
  });

  it("keeps a package that another path still reaches", () => {
    const shared = JSON.parse(lock);
    shared.packages[""].dependencies.tslib = "^2.8.0";
    shared.packages["node_modules/tslib"] = { version: "2.8.1" };
    expect(keys(forPlatform(parseLockfile(JSON.stringify(shared))))).toContain("tslib@2.8.1");
  });

  it("drops a package that production reached only through a dev tool on this platform", () => {
    // npm marks sass devOptional (a dev dependency here, optional for a
    // platform build elsewhere) and its own dependency plain optional, so the
    // flags alone would count the watcher as production.
    const g = parseLockfile(JSON.stringify({
      name: "web", lockfileVersion: 3,
      packages: {
        "": { name: "web", dependencies: { "sass-embedded": "1.0.0" }, devDependencies: { sass: "1.0.0" } },
        "node_modules/sass-embedded": { version: "1.0.0", optionalDependencies: { "sass-embedded-unknown": "1.0.0" } },
        "node_modules/sass-embedded-unknown": { version: "1.0.0", optional: true, cpu: ["!x64", "!arm64"], dependencies: { sass: "1.0.0" } },
        "node_modules/sass": { version: "1.0.0", devOptional: true, optionalDependencies: { "@parcel/watcher": "2.4.1" } },
        "node_modules/@parcel/watcher": { version: "2.4.1", optional: true },
      },
    }));
    expect(keys(productionOnly(forPlatform(g)))).toEqual([ROOT_KEY, "sass-embedded@1.0.0"].sort());
    expect(keys(forPlatform(g))).toContain("@parcel/watcher@2.4.1"); // still a dev tool
  });

  it("leaves a graph alone when the project reaches nothing (no manifest to say what it needs)", () => {
    const g = { projectName: "x", packages: [{ key: ROOT_KEY, name: "x", version: "", license: "", dev: false }, { key: "a@1.0.0", name: "a", version: "1.0.0", license: "", dev: false }], edges: [] };
    expect(keys(forPlatform(g))).toEqual(keys(g));
    expect(keys(productionOnly(g))).toEqual(keys(g));
  });
});

describe("packages that do not come from the npm registry", () => {
  it("tells registry tarballs from git, URLs, files and runtimes", () => {
    expect(originOf("https://registry.npmjs.org/debug/-/debug-4.4.0.tgz")).toBeUndefined();
    expect(originOf("https://registry.yarnpkg.com/debug/-/debug-4.4.0.tgz#abc")).toBeUndefined();
    expect(originOf("https://npm.pkg.example.com/_packaging/feed/npm/registry/@s/x/-/x-1.0.0.tgz")).toBeUndefined();
    expect(originOf("npm:1.2.3")).toBeUndefined();
    expect(originOf("1.2.3")).toBeUndefined();
    expect(originOf(undefined)).toBeUndefined();
    expect(originOf("git+ssh://git@github.com/mattermost/marked.git#467bc9e")).toBe("git");
    expect(originOf("https://codeload.github.com/angular/domino/tar.gz/da2ec44")).toBe("git");
    expect(originOf("https://github.com/owner/repo.git#commit=abc")).toBe("git");
    expect(originOf("github:owner/repo")).toBe("git");
    expect(originOf("https://example.com/vendor/thing-1.0.0.tgz")).toBe("url");
    expect(originOf("file:vendor/thing.tgz")).toBe("file");
    expect(originOf("runtime:26.14.0")).toBe("runtime");
  });

  it("npm: a git dependency keeps its name and version but is not looked up on npm", () => {
    const g = parseLockfile(JSON.stringify({
      name: "w", lockfileVersion: 3,
      packages: {
        "": { name: "w", dependencies: { marked: "github:mattermost/marked#467bc9e", debug: "^4" } },
        "node_modules/marked": { version: "0.3.6", resolved: "git+ssh://git@github.com/mattermost/marked.git#467bc9e" },
        "node_modules/debug": { version: "4.4.0", resolved: "https://registry.npmjs.org/debug/-/debug-4.4.0.tgz" },
      },
    }));
    const marked = g.packages.find((p) => p.key === "marked@0.3.6")!;
    expect(marked.origin).toBe("git");
    expect(onRegistry(marked)).toBe(false);
    expect(onRegistry(g.packages.find((p) => p.key === "debug@4.4.0")!)).toBe(true);
    expect(onRegistry(g.packages.find((p) => p.key === ROOT_KEY)!)).toBe(false);
  });

  it("pnpm: codeload tarballs and node@runtime: entries", () => {
    const g = parsePnpmLock(`lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@angular/domino':
        specifier: github:angular/domino#da2ec44
        version: https://codeload.github.com/angular/domino/tar.gz/da2ec44
      node:
        specifier: runtime:26.14.0
        version: runtime:26.14.0
      ms:
        specifier: ^2.1.3
        version: 2.1.3
packages:
  '@angular/domino@https://codeload.github.com/angular/domino/tar.gz/da2ec44':
    resolution: {tarball: https://codeload.github.com/angular/domino/tar.gz/da2ec44}
    version: 2.1.6+git
  node@runtime:26.14.0:
    resolution: {type: variations}
  ms@2.1.3:
    resolution: {integrity: sha512-x}
snapshots:
  '@angular/domino@https://codeload.github.com/angular/domino/tar.gz/da2ec44': {}
  node@runtime:26.14.0: {}
  ms@2.1.3: {}
`);
    const origin = Object.fromEntries(g.packages.map((p) => [p.name, p.origin]));
    expect(origin).toMatchObject({ "@angular/domino": "git", node: "runtime", ms: undefined });
  });

  it("Yarn 1 and Berry: GitHub tarballs and git resolutions", () => {
    const v1 = parseYarnLock(`# yarn lockfile v1

"ci-info@github:watson/ci-info#f43f6a1":
  version "4.0.0"
  resolved "https://codeload.github.com/watson/ci-info/tar.gz/f43f6a1"

ms@^2.1.3:
  version "2.1.3"
  resolved "https://registry.yarnpkg.com/ms/-/ms-2.1.3.tgz#574c8138"
`, "p", { ".": { name: "p", dependencies: { "ci-info": "github:watson/ci-info#f43f6a1", ms: "^2.1.3" } } });
    expect(v1.packages.find((p) => p.name === "ci-info")?.origin).toBe("git");
    expect(v1.packages.find((p) => p.name === "ms")?.origin).toBeUndefined();

    const berry = parseYarnLock(`__metadata:
  version: 8

"p@workspace:.":
  version: 0.0.0-use.local
  resolution: "p@workspace:."
  dependencies:
    left: "https://github.com/o/left.git#commit=abc"
    ms: "npm:^2.1.3"

"left@https://github.com/o/left.git#commit=abc":
  version: 1.0.0
  resolution: "left@https://github.com/o/left.git#commit=abc"

"ms@npm:^2.1.3":
  version: 2.1.3
  resolution: "ms@npm:2.1.3"
`, "p");
    expect(berry.packages.find((p) => p.name === "left")?.origin).toBe("git");
    expect(berry.packages.find((p) => p.name === "ms")?.origin).toBeUndefined();
  });
});

describe("Yarn 1 workspaces when GitHub cannot list the repository", () => {
  const files: Record<string, string> = {
    "o/r/HEAD/yarn.lock": "# yarn lockfile v1\n",
    "o/r/HEAD/package.json": '{"workspaces":["packages/*","tools/eslint"]}',
    "o/r/HEAD/packages/a/package.json": '{"name":"a"}',
    "o/r/HEAD/tools/eslint/package.json": '{"name":"lint"}',
  };
  const raw = (url: string) => {
    const path = url.replace("https://raw.githubusercontent.com/", "");
    return path in files ? new Response(files[path]) : new Response("", { status: 404 });
  };

  it("lists each glob's folder when the tree comes back truncated", async () => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(url);
      if (url.includes("/git/trees/")) return new Response(JSON.stringify({ tree: [{ path: "README.md" }], truncated: true }));
      if (url.startsWith("https://api.github.com/repos/o/r/contents/packages?")) return new Response(JSON.stringify([{ name: "a", type: "dir" }, { name: "b", type: "dir" }, { name: "x.md", type: "file" }]));
      return raw(url);
    }) as unknown as typeof fetch;
    const got = await fetchRepoLockfile("o/r", f);
    expect(Object.keys(got.manifests!).sort()).toEqual([".", "packages/a", "tools/eslint"]); // packages/b has no package.json
    expect(asked.filter((u) => u.includes("/contents/"))).toHaveLength(1);
  });

  it("lists each glob's folder when the tree request is refused (rate limit)", async () => {
    const f = (async (url: string) => {
      if (url.includes("/git/trees/")) return new Response('{"message":"API rate limit exceeded"}', { status: 403 });
      if (url.includes("/contents/packages?")) return new Response(JSON.stringify([{ name: "a", type: "dir" }]));
      return raw(url);
    }) as unknown as typeof fetch;
    expect(Object.keys((await fetchRepoLockfile("o/r", f)).manifests!).sort()).toEqual([".", "packages/a", "tools/eslint"]);
  });

  it("expands nested globs and skips **", async () => {
    const tree: Record<string, string[]> = { apps: ["web", "api"], "apps/web": ["one"], "apps/api": [] };
    const got = await listGlobFolders(["apps/*/*", "./docs/", "examples/**", "!apps/legacy"], async (d) => tree[d] ?? []);
    expect(got.sort()).toEqual(["apps/web/one/package.json", "docs/package.json"]);
  });

  it("without any manifests, counts what the workspaces ask for instead of nothing", () => {
    const lock = `# yarn lockfile v1

react@^19.0.0:
  version "19.0.0"
  dependencies:
    scheduler "^0.25.0"

scheduler@^0.25.0:
  version "0.25.0"

jest@^29.0.0:
  version "29.7.0"
`;
    const g = parseYarnLock(lock, "react", { ".": { name: "react-root", workspaces: ["packages/*"], devDependencies: { jest: "^29.0.0" } } });
    expect(keys(productionOnly(g))).toEqual([ROOT_KEY, "react@19.0.0", "scheduler@0.25.0"].sort());
    expect(g.note).toMatch(/could not be listed/);
  });
});

describe("damaged or unexpected input", () => {
  // Each one either parses or fails with a LockfileError the page can show,
  // never with a TypeError from deep inside a parser.
  const cases: Record<string, string> = {
    empty: "", spaces: "   \n", nul: "null", list: "[]", number: "42", truncated: '{"lockfileVersion":3,"packages":{"":{"na',
    packagesNull: '{"lockfileVersion":3,"packages":null}', packagesList: '{"lockfileVersion":3,"packages":[]}',
    entryNull: '{"lockfileVersion":3,"packages":{"":{"name":"a"},"node_modules/x":null}}',
    entryText: '{"lockfileVersion":3,"packages":{"":{"name":"a","dependencies":{"x":"1"}},"node_modules/x":"hello"}}',
    depsText: '{"lockfileVersion":3,"packages":{"":{"name":"a","dependencies":"oops"},"node_modules/x":{"version":"1.0.0","dependencies":null,"os":"linux"}}}',
    linkToItself: '{"lockfileVersion":3,"packages":{"":{"name":"a","dependencies":{"x":"*"}},"node_modules/x":{"link":true,"resolved":"node_modules/x"}}}',
    pnpmImportersList: "lockfileVersion: '9.0'\nimporters: [1,2\n",
    pnpmImporterNull: "lockfileVersion: '9.0'\nimporters:\n  .:\n",
    pnpmOddValues: "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      x: 5\n      y: {specifier: '1'}\n      z: null\npackages: 7\nsnapshots: [1]\n",
    berryBroken: "__metadata:\n  version: 8\n\nfoo: [unclosed\n",
    berryOddValues: "__metadata:\n  version: 8\n\n\"a@npm:1\":\n  version: 1\n  dependencies: 5\n  resolution: 7\n",
    binary: "\u0000\u0001PK\u0003\u0004", html: "<!DOCTYPE html><html><body>404</body></html>",
  };
  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      try {
        productionOnly(forPlatform(parseLockfile(text)));
      } catch (e) {
        expect((e as Error).name).toBe("LockfileError");
      }
    });
  }

  it("reads a package-lock.json saved with a byte order mark", () => {
    const g = parseLockfile("﻿" + JSON.stringify({ name: "a", lockfileVersion: 3, packages: { "": { name: "a", dependencies: { x: "1" } }, "node_modules/x": { version: "1.0.0" } } }));
    expect(keys(g)).toEqual([ROOT_KEY, "x@1.0.0"]);
  });
});

describe("install scripts", () => {
  it("npm: hasInstallScript", () => {
    const g = parseLockfile(JSON.stringify({
      name: "a", lockfileVersion: 3,
      packages: { "": { name: "a", dependencies: { esbuild: "*", ms: "*" } }, "node_modules/esbuild": { version: "0.25.0", hasInstallScript: true }, "node_modules/ms": { version: "2.1.3" } },
    }));
    const by = Object.fromEntries(g.packages.map((p) => [p.key, p.installScript]));
    expect(by).toEqual({ [ROOT_KEY]: undefined, "esbuild@0.25.0": true, "ms@2.1.3": false });
  });

  it("pnpm 6 to 8: requiresBuild; pnpm 9: unknown", () => {
    const v6 = parsePnpmLock("lockfileVersion: '6.0'\nimporters:\n  .:\n    dependencies:\n      esbuild:\n        specifier: '*'\n        version: 0.25.0\n      ms:\n        specifier: '*'\n        version: 2.1.3\npackages:\n  /esbuild@0.25.0:\n    requiresBuild: true\n  /ms@2.1.3:\n    resolution: {integrity: x}\n");
    expect(Object.fromEntries(v6.packages.filter((p) => p.key !== ROOT_KEY).map((p) => [p.key, p.installScript]))).toEqual({ "esbuild@0.25.0": true, "ms@2.1.3": false });
    const v9 = parsePnpmLock("lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      ms:\n        specifier: '*'\n        version: 2.1.3\npackages:\n  ms@2.1.3:\n    resolution: {integrity: x}\nsnapshots:\n  ms@2.1.3: {}\n");
    expect(v9.packages.find((p) => p.key === "ms@2.1.3")?.installScript).toBeUndefined();
  });
});

describe("a link to a folder inside a monorepo", () => {
  const raw = (files: Record<string, string>) => (async (url: string) => {
    const path = url.replace("https://raw.githubusercontent.com/", "");
    return path in files ? new Response(files[path]) : new Response("", { status: 404 });
  }) as unknown as typeof fetch;

  it("finds the lockfile further up and names the folder as the workspace", async () => {
    const got = await fetchRepoLockfile("https://github.com/sveltejs/kit/tree/main/packages/kit", raw({
      "sveltejs/kit/main/pnpm-lock.yaml": "lockfileVersion: '9.0'",
      "sveltejs/kit/main/packages/kit/package.json": '{"name":"@sveltejs/kit"}',
    }));
    expect(got.url).toBe("https://raw.githubusercontent.com/sveltejs/kit/main/pnpm-lock.yaml");
    expect(got.workspace).toBe("packages/kit");
    expect(got.label).toBe("sveltejs/kit/packages/kit (main)");
  });

  it("prefers a lockfile in the folder itself", async () => {
    const got = await fetchRepoLockfile("https://github.com/o/r/tree/main/apps/web", raw({
      "o/r/main/package-lock.json": "{}", "o/r/main/apps/web/package-lock.json": "{}", "o/r/main/apps/web/package.json": "{}",
    }));
    expect(got.url).toMatch(/apps\/web\/package-lock\.json$/);
    expect(got.workspace).toBeUndefined();
  });

  it("each parser records where a workspace lives", () => {
    const npm = parseLockfile(JSON.stringify({ name: "m", lockfileVersion: 3, packages: { "": { name: "m", workspaces: ["packages/*"] }, "node_modules/kit": { resolved: "packages/kit", link: true }, "packages/kit": { name: "kit", version: "1.0.0" } } }));
    expect(workspaceAt(npm, "packages/kit")?.name).toBe("kit");
    const pnpm = parsePnpmLock("lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      kit:\n        specifier: workspace:*\n        version: link:packages/kit\n  packages/kit: {}\n");
    expect(workspaceAt(pnpm, "packages/kit/")?.name).toBe("kit");
    const berry = parseYarnLock(`__metadata:\n  version: 8\n\n"m@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "m@workspace:."\n\n"kit@workspace:packages/kit":\n  version: 0.0.0-use.local\n  resolution: "kit@workspace:packages/kit"\n`, "m");
    expect(workspaceAt(berry, "packages/kit")?.name).toBe("kit");
    expect(workspaceAt(berry, "packages/none")).toBeUndefined();
  });
});
