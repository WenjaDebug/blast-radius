// Parses an npm package-lock.json (lockfileVersion 2 or 3) into a package graph.
//
// Nodes are keyed by `name@version`: the same version installed at two paths
// in node_modules is one package for the questions this app asks.

import { looksLikePnpm, parsePnpmLock } from "./pnpm";
import { parseBunLock, readBunLock } from "./bun";
import { looksLikeYarn, parseYarnLock, type Manifests } from "./yarn";

import type { Manager } from "./manager";

export const ROOT_KEY = "<root>";

export interface PackageNode {
  key: string; // name@version, or ROOT_KEY for the project itself
  name: string;
  version: string;
  license: string; // from the lockfile when present, may be refined from npm later
  dev: boolean; // only needed for development
  // Platform restrictions from package.json, as npm records them (["linux"],
  // ["!win32"]). Native builds like @img/sharp-linux-x64 install only on a match.
  os?: string[];
  cpu?: string[];
  libc?: string[];
  workspace?: boolean; // the project's own package in an npm workspace (monorepo), not from the registry
  dir?: string; // a workspace's folder, relative to the lockfile ("packages/kit")
  // Shipped inside another package's tarball ("inBundle" in the lockfile, from
  // its bundleDependencies), at every path it is installed. A new release of it
  // reaches the project only when the bundler publishes again, so the accounts
  // that can publish it are not keyholders of this project; the bundler's are.
  bundled?: boolean;
  bundledBy?: string; // key of the package whose tarball carries it
  // Not from a registry: a git repository or a tarball URL the lockfile pins,
  // a tarball or folder on disk, or a runtime the package manager downloads
  // (pnpm's node@runtime:). No npm account can publish a new version of it,
  // so it is never looked up on npm by its name (which may belong to someone else).
  origin?: Origin;
  // Runs a script when installed (preinstall, install or postinstall, or a
  // native build): npm's hasInstallScript, pnpm 6 to 8's requiresBuild. Its
  // publishers can run code on every machine that installs it, not only in
  // the app. Undefined when the lockfile does not say (Yarn, pnpm 9).
  installScript?: boolean;
}

export type Origin = "git" | "url" | "file" | "runtime";

// Where a resolved spec or tarball URL points, when it is not a registry.
// Registry tarballs, also on mirrors, end in /-/<name>-<version>.tgz.
export function originOf(spec: string | undefined): Origin | undefined {
  if (!spec) return undefined;
  const s = spec.trim().replace(/#.*$/, "");
  if (/^runtime:/.test(s)) return "runtime";
  if (/^(file|link|portal):/.test(s)) return "file";
  if (/^(git\+|git:|github:|gitlab:|bitbucket:|ssh:)/.test(s) || /\.git$/.test(s)) return "git";
  if (/^https?:\/\/(codeload\.github\.com|github\.com|gitlab\.com|bitbucket\.org)\//.test(s)) return "git";
  if (/^https?:\/\//.test(s) && !/\/-\/[^/]+\.tgz$/.test(s)) return "url";
  return undefined;
}

// A package whose accounts npm can name: not the project, not one of its
// own workspaces, not pinned from git, a URL or a local file.
export const onRegistry = (p: PackageNode): boolean => p.key !== ROOT_KEY && !p.workspace && !p.origin;

export interface Platform { os: string; cpu: string; libc: "glibc" | "musl" }

// A typical server or CI machine. One machine installs one of sharp's dozen
// platform builds, so counting them all would inflate every number.
export const DEFAULT_PLATFORM: Platform = { os: "linux", cpu: "x64", libc: "glibc" };

// How a package asks for a dependency: the section of its package.json.
// "workspace": the project's own packages in a monorepo, which npm links in.
export type EdgeKind = "prod" | "optional" | "peer" | "dev" | "workspace";

// from depends on to. `range` is what `from` asked for (e.g. "^4.3.1"); it
// decides which versions a fresh install could have picked.
export type Edge = [from: string, to: string, range?: string, kind?: EdgeKind];

export interface DependencyGraph {
  projectName: string;
  packages: PackageNode[];
  edges: Edge[];
  note?: string; // what the lockfile could not tell (yarn.lock without its package.json files)
  manager?: Manager; // which package manager wrote the lockfile (npm when unset)
}

export class LockfileError extends Error {
  override name = "LockfileError";
}

interface LockEntry {
  name?: string;
  version?: string;
  license?: string;
  dev?: boolean;
  devOptional?: boolean;
  os?: string[] | string;
  cpu?: string[] | string;
  libc?: string[] | string;
  link?: boolean;
  inBundle?: boolean;
  hasInstallScript?: boolean;
  resolved?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

// package.json allows a single string where npm usually writes a list
// (sass-embedded says `"libc": "glibc"`); the lockfile copies it as is.
const asList = (v: string[] | string): string[] => (Array.isArray(v) ? v : [v]);

// `manifests`: the package.json files next to a yarn.lock, by folder ("." for
// the project); npm and pnpm lockfiles do not need them.
export function parseLockfile(text: string, nameHint?: string, manifests?: Manifests): DependencyGraph {
  text = text.replace(/^\uFEFF/, ""); // a byte order mark, as some Windows editors save it
  // pnpm-lock.yaml and yarn.lock go to their own parsers (pnpm.ts, yarn.ts).
  if (looksLikePnpm(text)) return { ...parsePnpmLock(text, nameHint), manager: "pnpm" };
  if (looksLikeYarn(text)) return { ...parseYarnLock(text, nameHint, manifests), manager: /^__metadata:\s*$/m.test(text.slice(0, 2000)) ? "yarn" : "yarn1" };
  const bun = readBunLock(text);
  if (bun) return { ...parseBunLock(bun, nameHint), manager: "bun" };
  let lock: { name?: string; lockfileVersion?: number; packages?: Record<string, LockEntry> };
  try {
    lock = JSON.parse(text);
  } catch {
    throw new LockfileError("This file is not a lockfile Keyholders can read. Drop a package-lock.json, pnpm-lock.yaml, yarn.lock or bun.lock.");
  }
  if (!lock || typeof lock !== "object" || !lock.packages) {
    if (lock?.lockfileVersion === 1) {
      throw new LockfileError("lockfileVersion 1 (npm 6) is not supported. Run `npm install --package-lock-only` with npm 7 or newer.");
    }
    throw new LockfileError("No \"packages\" section found. Is this a package-lock.json from npm 7 or newer?");
  }
  // Entries that are not objects (a hand-edited or damaged file) carry nothing usable.
  const pk: Record<string, LockEntry> = Object.fromEntries(Object.entries(lock.packages).filter(([, e]) => e && typeof e === "object" && !Array.isArray(e)));

  // Node's resolution: from install path P, dependency N is the nearest
  // P/node_modules/N walking up towards the root.
  const resolvePath = (from: string, dep: string): string | null => {
    let base = from;
    for (;;) {
      const candidate = (base ? base + "/" : "") + "node_modules/" + dep;
      if (pk[candidate]) return candidate;
      if (!base) return null;
      const i = base.lastIndexOf("/node_modules/");
      base = i >= 0 ? base.slice(0, i) : "";
    }
  };

  // Workspaces and `npm link` entries point at another path.
  const followLink = (path: string): string => {
    const e = pk[path];
    return e?.link && e.resolved !== undefined ? e.resolved : path;
  };

  // A workspace entry ("packages/engine.io") often has no name of its own;
  // the link that points at it ("node_modules/engine.io") carries it.
  const linkedName = new Map<string, string>();
  const workspaces: string[] = [];
  for (const [path, e] of Object.entries(pk)) {
    if (!e.link || e.resolved === undefined) continue;
    linkedName.set(e.resolved, path.split("node_modules/").pop()!);
    if (/^node_modules\/(@[^/]+\/)?[^/]+$/.test(path) && pk[e.resolved] && !e.resolved.includes("node_modules/")) workspaces.push(path);
  }
  const nameOf = (path: string): string =>
    pk[path]?.name ?? linkedName.get(path) ?? (path.includes("node_modules/") ? path.split("node_modules/").pop()! : path.split("/").pop()!);

  const keyOf = (path: string): string => {
    if (path === "") return ROOT_KEY;
    return `${nameOf(path)}@${pk[path]?.version ?? "0.0.0"}`;
  };

  const projectName = lock.name || pk[""]?.name || "project";
  const nodes = new Map<string, PackageNode>();
  const edges = new Map<string, Edge>();

  for (const [rawPath, entry] of Object.entries(pk)) {
    if (entry.link) continue; // the link target has its own entry
    const path = rawPath;
    const key = keyOf(path);
    const name = path === "" ? projectName : nameOf(path);
    const isWorkspace = path !== "" && !path.includes("node_modules/");
    const existing = nodes.get(key);
    // The bundler: the nearest enclosing install path that is not itself bundled.
    let bundler: string | undefined;
    if (entry.inBundle) {
      let base = path;
      do {
        const i = base.lastIndexOf("/node_modules/");
        base = i >= 0 ? base.slice(0, i) : "";
      } while (base && pk[base]?.inBundle);
      bundler = keyOf(base);
    }
    if (!existing) {
      nodes.set(key, {
        key,
        name,
        version: entry.version ?? "",
        license: typeof entry.license === "string" ? entry.license : "",
        // devOptional: an optional dependency of a dev dependency, so dev-only.
        dev: !!entry.dev || !!entry.devOptional,
        ...(entry.os ? { os: asList(entry.os) } : {}),
        ...(entry.cpu ? { cpu: asList(entry.cpu) } : {}),
        ...(entry.libc ? { libc: asList(entry.libc) } : {}),
        ...(isWorkspace ? { workspace: true, dir: path } : {}),
        ...(bundler ? { bundled: true, bundledBy: bundler } : {}),
        ...(!isWorkspace && path !== "" && originOf(entry.resolved) ? { origin: originOf(entry.resolved) } : {}),
        ...(path !== "" ? { installScript: !!entry.hasInstallScript } : {}),
      });
    } else {
      if (!entry.dev && !entry.devOptional) existing.dev = false; // needed in production by at least one path
      if (!bundler && existing.bundled) { delete existing.bundled; delete existing.bundledBy; } // also installed from the registry
    }

    // Peer dependencies are real runtime edges too (a Babel plugin runs inside
    // @babel/core, react-dom needs react). npm installs them next to the
    // dependent, so the same lookup finds them; an optional peer that is not
    // installed simply does not resolve.
    const deps = new Map<string, [string, EdgeKind]>();
    const add = (section: Record<string, string> | undefined, kind: EdgeKind) => {
      for (const [dep, range] of Object.entries(section ?? {})) deps.set(dep, [range, kind]);
    };
    add(entry.peerDependencies, "peer");
    add(entry.optionalDependencies, "optional");
    add(entry.dependencies, "prod");
    if (path === "" || isWorkspace) add(entry.devDependencies, "dev");
    for (const [dep, [range, kind]] of deps) {
      const target = resolvePath(path, dep);
      if (!target) continue; // optional dependency not installed on this platform
      const targetKey = keyOf(followLink(target));
      // The same name@version installed at two paths asks for the same ranges,
      // so one edge per pair of keys loses nothing.
      if (targetKey !== key) edges.set(key + "\u0000" + targetKey, [key, targetKey, range, kind]);
    }
  }

  if (!nodes.has(ROOT_KEY)) throw new LockfileError("The lockfile has no root package entry.");

  // npm links every workspace into the top-level node_modules; the project
  // depends on each of them, even when the root package.json lists none.
  for (const link of workspaces) {
    const key = keyOf(pk[link].resolved!);
    if (key !== ROOT_KEY && !edges.has(ROOT_KEY + "\u0000" + key)) edges.set(ROOT_KEY + "\u0000" + key, [ROOT_KEY, key, "", "workspace"]);
  }

  return {
    projectName,
    packages: [...nodes.values()],
    edges: [...edges.values()],
  };
}

// What runs in production: the project's production dependencies and everything
// they pull in. Dev-only packages (test runners, linters, build tools) run on
// developer machines and CI instead.
export function productionOnly(graph: DependencyGraph): DependencyGraph {
  const keep = new Set(graph.packages.filter((p) => !p.dev || p.key === ROOT_KEY).map((p) => p.key));
  return dropStranded(graph, {
    ...graph,
    packages: graph.packages.filter((p) => keep.has(p.key)),
    edges: graph.edges.filter(([a, b, , kind]) => kind !== "dev" && keep.has(a) && keep.has(b)),
  });
}

// What the project reaches over `edges`.
function reachable(edges: Edge[]): Set<string> {
  const out = new Map<string, string[]>();
  for (const [a, b] of edges) out.set(a, [...(out.get(a) ?? []), b]);
  const seen = new Set([ROOT_KEY]);
  const stack = [ROOT_KEY];
  while (stack.length) for (const b of out.get(stack.pop()!) ?? []) if (!seen.has(b)) { seen.add(b); stack.push(b); }
  return seen;
}

// A package the project reached only through what a filter removed is not
// installed either: the WebAssembly runtime (@emnapi/core, @napi-rs/wasm-runtime)
// that only a wasm32 build of a native module needs, or a workspace the project
// lists as a dev dependency. Without this, such leftovers and their accounts
// would count. Packages the full graph never reached (a lockfile that does not
// say what the project needs) are left alone.
function dropStranded(full: DependencyGraph, cut: DependencyGraph): DependencyGraph {
  const before = reachable(full.edges);
  const after = reachable(cut.edges);
  const gone = (k: string) => before.has(k) && !after.has(k);
  if (!cut.packages.some((p) => gone(p.key))) return cut;
  return {
    ...cut,
    packages: cut.packages.filter((p) => !gone(p.key)),
    edges: cut.edges.filter(([a, b]) => !gone(a) && !gone(b)),
  };
}

// npm's rule for os, cpu and libc lists: "!x" excludes x; if any plain entries
// exist, one of them must match.
function allows(list: string[] | undefined, value: string): boolean {
  if (!list || list.length === 0) return true;
  if (list.includes("!" + value)) return false;
  const plain = list.filter((v) => !v.startsWith("!"));
  return plain.length === 0 || plain.includes(value);
}

export function installsOn(p: PackageNode, platform: Platform): boolean {
  // Older lockfiles do not record libc; musl builds say so in their name.
  const libc = p.libc ?? (p.os?.includes("linux") && /musl/.test(p.name) ? ["musl"] : undefined);
  return allows(p.os, platform.os) && allows(p.cpu, platform.cpu) && (platform.os !== "linux" || allows(libc, platform.libc));
}

// The packages one machine would actually install.
export function forPlatform(graph: DependencyGraph, platform: Platform = DEFAULT_PLATFORM): DependencyGraph {
  const keep = new Set(graph.packages.filter((p) => p.key === ROOT_KEY || installsOn(p, platform)).map((p) => p.key));
  return dropStranded(graph, {
    ...graph,
    packages: graph.packages.filter((p) => keep.has(p.key)),
    edges: graph.edges.filter(([a, b]) => keep.has(a) && keep.has(b)),
  });
}

// The project's direct dependencies: what the project, or one of its own
// workspace packages in a monorepo, asks for (the workspaces themselves are
// not counted). Dev dependencies only when `dev` is set.
export function directDependencies(graph: DependencyGraph, dev: boolean): Set<string> {
  const own = new Set(graph.packages.filter((p) => p.workspace).map((p) => p.key));
  // Without dev tools, a package marked dev (an optional peer, say) is not one either.
  const devOnly = new Set(dev ? [] : graph.packages.filter((p) => p.dev).map((p) => p.key));
  return new Set(
    graph.edges.filter(([a, b, , kind]) => (a === ROOT_KEY || own.has(a)) && !own.has(b) && !devOnly.has(b) && (dev || kind !== "dev")).map(([, b]) => b),
  );
}

// A monorepo often holds more than the product: docs, playgrounds, examples,
// each a workspace that counts as part of the project. `keys` picks the
// workspaces to count (their keys in the graph); the project then depends on
// those alone, and on what they pull in. A package stays a dev tool if it was one.
export function focusWorkspaces(graph: DependencyGraph, keys: string[]): DependencyGraph {
  const chosen = new Set(keys);
  const wasDev = new Map(graph.packages.map((p) => [p.key, p.dev]));
  const edges = graph.edges.filter(([a, b]) => a !== ROOT_KEY || chosen.has(b));
  const out = new Map<string, Edge[]>();
  for (const e of edges) out.set(e[0], [...(out.get(e[0]) ?? []), e]);
  const walk = (follow: (e: Edge) => boolean) => {
    const seen = new Set([ROOT_KEY]);
    const stack = [ROOT_KEY];
    while (stack.length) for (const e of out.get(stack.pop()!) ?? []) if (follow(e) && !seen.has(e[1])) { seen.add(e[1]); stack.push(e[1]); }
    return seen;
  };
  const keep = walk(() => true);
  const prod = walk(([, b, , kind]) => kind !== "dev" && wasDev.get(b) === false);
  return {
    ...graph,
    packages: graph.packages.filter((p) => keep.has(p.key)).map((p) => ({ ...p, dev: !prod.has(p.key) })),
    edges: edges.filter(([a, b]) => keep.has(a) && keep.has(b)),
  };
}

// The workspace in a folder of the monorepo, given relative to the lockfile
// ("packages/kit"), or undefined when no workspace lives there.
export function workspaceAt(graph: DependencyGraph, dir: string): PackageNode | undefined {
  const d = dir.replace(/^\.?\/+|\/+$/g, "");
  return graph.packages.find((p) => p.workspace && p.dir === d);
}
