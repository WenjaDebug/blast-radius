// Parses Bun's text lockfile (bun.lock, Bun 1.2 and newer) into the same
// package graph as the other lockfiles, keyed by name@version.
//
// The file is JSON with trailing commas. `workspaces` holds the project ("")
// and its workspace packages with their package.json dependencies; `packages`
// maps an install path to [ "name@version", registry, { dependencies, os, cpu,
// ... }, integrity ]. The path works like node_modules: "debug" is hoisted,
// "@babel/core/semver" is the semver that @babel/core gets, and a workspace's
// own copies sit under its name ("@scope/app/zod"). A dependency is found by
// trying the requester's path first and then each path above it, as Node does.
// Workspace entries are ["name@workspace:folder"]; git and tarball entries
// carry their source in the first element.
//
// The binary bun.lockb (before Bun 1.2) is not read.
import { LockfileError, originOf, ROOT_KEY, type DependencyGraph, type Edge, type EdgeKind, type PackageNode } from "./lockfile";

interface Meta {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalPeers?: string[];
  os?: string | string[];
  cpu?: string | string[];
  libc?: string | string[];
}
interface Workspace { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string>; optionalPeers?: string[] }
interface BunLock { lockfileVersion?: number; workspaces?: Record<string, Workspace>; packages?: Record<string, unknown[]> }

// Removes the commas JSON does not allow before } and ], outside strings.
export function stripTrailingCommas(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === ",") {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] !== "}" && text[j] !== "]") out += c;
    } else out += c;
  }
  return out;
}

export function readBunLock(text: string): BunLock | null {
  if (!/"lockfileVersion"/.test(text.slice(0, 500)) || !/"workspaces"\s*:/.test(text.slice(0, 2000))) return null;
  try {
    const lock = JSON.parse(stripTrailingCommas(text)) as BunLock;
    return lock && typeof lock === "object" && lock.workspaces && typeof lock.workspaces === "object" ? lock : null;
  } catch {
    return null;
  }
}

// "@scope/a@1.0.0" -> ["@scope/a", "1.0.0"]; "x@github:o/r#abc" -> ["x", "github:o/r#abc"].
const splitId = (id: string): [string, string] => {
  const at = id.indexOf("@", 1);
  return at < 0 ? [id, ""] : [id.slice(0, at), id.slice(at + 1)];
};
// "@babel/core/semver" -> ["@babel/core", "semver"]
const pathNames = (path: string): string[] => {
  const out: string[] = [];
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i++) out.push(parts[i].startsWith("@") && i + 1 < parts.length ? `${parts[i]}/${parts[++i]}` : parts[i]);
  return out;
};
const asList = (v: string | string[] | undefined) => (v === undefined ? undefined : Array.isArray(v) ? v : [v]);

export function parseBunLock(lock: BunLock, projectName = "project"): DependencyGraph {
  if (lock.lockfileVersion !== undefined && lock.lockfileVersion > 1) {
    // Newer versions may change the layout; say so instead of guessing.
    throw new LockfileError(`bun.lock lockfileVersion ${lock.lockfileVersion} is newer than Keyholders knows (1).`);
  }
  const packages = lock.packages && typeof lock.packages === "object" ? lock.packages : {};
  const workspaces = lock.workspaces ?? {};
  const rootName = workspaces[""]?.name || projectName;

  const nodes = new Map<string, PackageNode>([[ROOT_KEY, { key: ROOT_KEY, name: rootName, version: "", license: "", dev: false }]]);
  const edges = new Map<string, Edge>();
  const optionalPeer = new Set<string>();
  const wsKeyOfDir = new Map<string, string>([["", ROOT_KEY]]);
  const wsKeyOfName = new Map<string, string>();
  for (const [dir, ws] of Object.entries(workspaces)) {
    if (dir === "" || !ws || typeof ws !== "object") continue;
    const name = ws.name || dir;
    const key = `${name}@0.0.0-workspace`;
    wsKeyOfDir.set(dir, key);
    wsKeyOfName.set(name, key);
    nodes.set(key, { key, name, version: "", license: "", dev: false, workspace: true, dir });
    edges.set(ROOT_KEY + "\u0000" + key, [ROOT_KEY, key, "", "workspace"]);
  }

  // The node for an install path, created on first use.
  const keyOfPath = new Map<string, string | null>();
  const nodeAt = (path: string): string | null => {
    if (keyOfPath.has(path)) return keyOfPath.get(path)!;
    const entry = packages[path];
    let key: string | null = null;
    if (Array.isArray(entry) && typeof entry[0] === "string") {
      const [name, version] = splitId(entry[0]);
      if (version.startsWith("workspace:")) key = wsKeyOfDir.get(version.slice(10)) ?? wsKeyOfName.get(name) ?? null;
      else if (/^(link|file|root):/.test(version)) {
        key = `${name}@${version}`;
        if (!nodes.has(key)) nodes.set(key, { key, name, version, license: "", dev: false, workspace: true });
      } else {
        const meta = (entry.find((e) => e && typeof e === "object" && !Array.isArray(e)) ?? {}) as Meta;
        const origin = originOf(version.replace(/^github:/, "git+https://github.com/"));
        key = `${name}@${version}`;
        if (!nodes.has(key)) {
          nodes.set(key, {
            key, name, version, license: "", dev: false,
            ...(origin ? { origin } : {}),
            ...(meta.os ? { os: asList(meta.os) } : {}),
            ...(meta.cpu ? { cpu: asList(meta.cpu) } : {}),
            ...(meta.libc ? { libc: asList(meta.libc) } : {}),
          });
          todo.push([path, key, meta]);
        }
      }
    }
    keyOfPath.set(path, key);
    return key;
  };
  const todo: Array<[string, string, Meta]> = [];

  // Node's lookup over Bun's install paths: the requester's own folder first,
  // then each folder above it, then the top.
  const resolve = (fromPath: string, dep: string): string | null => {
    const names = fromPath ? pathNames(fromPath) : [];
    for (let n = names.length; n >= 0; n--) {
      const candidate = [...names.slice(0, n), dep].join("/");
      if (packages[candidate]) return nodeAt(candidate);
    }
    return wsKeyOfName.get(dep) ?? null;
  };
  const link = (from: string, fromPath: string, deps: Record<string, string> | undefined, kind: EdgeKind, optional?: string[]) => {
    for (const [dep, range] of Object.entries(deps && typeof deps === "object" ? deps : {})) {
      const to = resolve(fromPath, dep);
      if (!to || to === from) continue;
      const id = from + "\u0000" + to;
      if (kind === "peer" && optional?.includes(dep)) optionalPeer.add(id);
      if (!edges.has(id)) edges.set(id, [from, to, String(range), kind]);
    }
  };

  for (const [dir, ws] of Object.entries(workspaces)) {
    if (!ws || typeof ws !== "object") continue;
    const from = wsKeyOfDir.get(dir)!;
    // A workspace's own copies are filed under its package name.
    const path = dir === "" ? "" : ws.name || dir;
    link(from, path, ws.dependencies, "prod");
    link(from, path, ws.optionalDependencies, "optional");
    link(from, path, ws.peerDependencies, "peer", ws.optionalPeers);
    link(from, path, ws.devDependencies, "dev");
  }
  while (todo.length) {
    const [path, key, meta] = todo.pop()!;
    link(key, path, meta.dependencies, "prod");
    link(key, path, meta.optionalDependencies, "optional");
    link(key, path, meta.peerDependencies, "peer", meta.optionalPeers);
  }

  // Dev tools: what only devDependencies reach (optional peers do not count).
  const out = new Map<string, string[]>();
  for (const [id, [a, b, , kind]] of edges) if (kind !== "dev" && !optionalPeer.has(id)) out.set(a, [...(out.get(a) ?? []), b]);
  const prod = new Set([ROOT_KEY]);
  const stack = [ROOT_KEY];
  while (stack.length) for (const b of out.get(stack.pop()!) ?? []) if (!prod.has(b)) { prod.add(b); stack.push(b); }
  for (const n of nodes.values()) n.dev = !prod.has(n.key);

  return { projectName: rootName, packages: [...nodes.values()], edges: [...edges.values()] };
}
