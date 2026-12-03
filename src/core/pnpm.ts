// Parses a pnpm-lock.yaml (lockfileVersion 6 to 9) into the same package graph
// as an npm lockfile, keyed by name@version.
//
// pnpm 9 keeps package metadata (os, cpu, libc) under `packages` and the
// resolved dependencies of each install under `snapshots`; pnpm 6 to 8 keep
// both under `packages`, with a leading slash. A snapshot key carries peer
// variants in parentheses (react-dom@18.2.0(react@18.2.0)); they are one
// package for this graph. Newer pnpm versions write a second YAML document
// first (the package manager itself); the project is the document with the
// project's importers.
//
// What pnpm does not record: the version range each package asked for (only
// the project's own `specifier`), licences, and whether a package is a dev
// tool. Dev tools are what only devDependencies reach, as for npm.
import { parseAllDocuments } from "yaml";
import { LockfileError, originOf, ROOT_KEY, type DependencyGraph, type Edge, type EdgeKind, type PackageNode } from "./lockfile";

type Deps = Record<string, string | { specifier?: string; version: string }>;
interface Importer { dependencies?: Deps; optionalDependencies?: Deps; devDependencies?: Deps }
interface Meta {
  os?: string[]; cpu?: string[]; libc?: string[]; requiresBuild?: boolean; dependencies?: Deps; optionalDependencies?: Deps; name?: string; version?: string;
  peerDependencies?: Record<string, string>; peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}
interface PnpmLock { lockfileVersion?: string | number; importers?: Record<string, Importer>; packages?: Record<string, Meta>; snapshots?: Record<string, Meta>; dependencies?: Deps; devDependencies?: Deps; optionalDependencies?: Deps }

const stripPeers = (s: string) => s.replace(/\(.*$/, "");
// A dependency's resolved version: a string, or { specifier, version } in pnpm 9.
// Numbers (a YAML version written without quotes) are read as text; anything else is damage.
const versionOf = (spec: unknown): string | undefined => {
  const v = spec && typeof spec === "object" ? (spec as { version?: unknown }).version : spec;
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined;
};
// "name@1.2.3" -> ["name", "1.2.3"], scoped names included.
const splitKey = (s: string): [string, string] | null => {
  const m = /^(@?[^@]+)@(.+)$/.exec(s);
  return m ? [m[1], m[2]] : null;
};
const joinPath = (from: string, rel: string) => {
  const parts = from === "." ? [] : from.split("/");
  for (const p of rel.split("/")) {
    if (p === "..") parts.pop();
    else if (p && p !== ".") parts.push(p);
  }
  return parts.join("/") || ".";
};

export function looksLikePnpm(text: string): boolean {
  return /^(---\s*\n)?\s*lockfileVersion:\s*['"]?\d/m.test(text.slice(0, 2000)) && !text.trimStart().startsWith("{");
}

export function parsePnpmLock(text: string, projectName = "project"): DependencyGraph {
  let docs: PnpmLock[];
  try {
    docs = parseAllDocuments(text).map((d) => d.toJS() as PnpmLock).filter(Boolean);
  } catch {
    throw new LockfileError("This pnpm-lock.yaml could not be read as YAML.");
  }
  const withProject = docs.filter((d) => d.importers || d.dependencies || d.devDependencies);
  const lock = withProject.find((d) => Object.values(d.importers ?? {}).some((i) => i?.dependencies || i?.devDependencies || i?.optionalDependencies)) ?? withProject.at(-1);
  if (!lock) throw new LockfileError("No importers found. Is this a pnpm-lock.yaml?");
  const major = Number.parseFloat(String(lock.lockfileVersion ?? "0"));
  if (!(major >= 6)) throw new LockfileError(`pnpm lockfileVersion ${lock.lockfileVersion} is not supported. Run \`pnpm install --lockfile-only\` with pnpm 8 or newer.`);
  const v6 = major < 9;
  if (lock.importers !== undefined && (typeof lock.importers !== "object" || lock.importers === null || Array.isArray(lock.importers))) {
    throw new LockfileError("The importers section of this pnpm-lock.yaml could not be read.");
  }
  const importers: Record<string, Importer> = lock.importers ?? { ".": { dependencies: lock.dependencies, devDependencies: lock.devDependencies, optionalDependencies: lock.optionalDependencies } };

  // Metadata and resolved dependencies by snapshot key (peer suffix kept).
  const meta = new Map<string, Meta>();
  const table = (t: unknown): Record<string, Meta> => (t && typeof t === "object" && !Array.isArray(t) ? (t as Record<string, Meta>) : {});
  for (const [k, m] of Object.entries(table(lock.packages))) meta.set(v6 ? k.replace(/^\//, "") : k, m ?? {});
  const snaps = new Map<string, Meta>();
  for (const [k, m] of Object.entries(table(v6 ? lock.packages : lock.snapshots))) snaps.set(v6 ? k.replace(/^\//, "") : k, m ?? {});

  // Workspace packages: an importer is named after a link that points at it.
  const wsName = new Map<string, string>();
  for (const [path, imp] of Object.entries(importers)) {
    for (const section of [imp?.dependencies, imp?.devDependencies, imp?.optionalDependencies]) {
      for (const [dep, spec] of Object.entries(section ?? {})) {
        const v = versionOf(spec);
        if (v?.startsWith("link:")) wsName.set(joinPath(path, v.slice(5)), dep);
      }
    }
  }
  const wsKey = (path: string) => (path === "." ? ROOT_KEY : `${wsName.get(path) ?? path}@0.0.0-workspace`);

  const nodes = new Map<string, PackageNode>();
  const edges = new Map<string, Edge>();
  nodes.set(ROOT_KEY, { key: ROOT_KEY, name: projectName, version: "", license: "", dev: false });
  for (const path of Object.keys(importers)) {
    if (path === ".") continue;
    const key = wsKey(path);
    nodes.set(key, { key, name: wsName.get(path) ?? path, version: "", license: "", dev: false, workspace: true, dir: path });
    edges.set(ROOT_KEY + "\u0000" + key, [ROOT_KEY, key, "", "workspace"]);
  }

  // A dependency value: a version (with peers), an alias (other@1.0.0), or a link.
  const resolve = (from: string, dep: string, value: string): { key: string; snap?: string } | null => {
    if (value.startsWith("link:")) return { key: wsKey(joinPath(from, value.slice(5))) };
    const v = value.replace(/^npm:/, "").replace(/^\//, "");
    const alias = /^\d/.test(v) ? null : splitKey(stripPeers(v));
    const [name, version] = alias ?? [dep, stripPeers(v)];
    const snap = alias ? v : `${dep}@${v}`;
    return { key: `${name}@${version}`, snap };
  };

  const visited = new Set<string>();
  const todo: Array<{ snap: string; key: string }> = [];
  const addNode = (key: string, snap?: string) => {
    if (!nodes.has(key)) {
      const [name, version] = splitKey(key) ?? [key, ""];
      const m = meta.get(snap ? stripPeers(snap) : key) ?? meta.get(key) ?? {};
      nodes.set(key, {
        key, name, version, license: "", dev: false,
        // file: and link: point at a folder or tarball in the project, not at npm.
        ...(/^(file|link):/.test(version) ? { workspace: true } : originOf(version) ? { origin: originOf(version) } : {}),
        // pnpm 6 to 8 record requiresBuild; pnpm 9 dropped it, so there it stays unknown.
        ...(v6 ? { installScript: m.requiresBuild === true } : {}),
        ...(m.os ? { os: [m.os].flat() } : {}),
        ...(m.cpu ? { cpu: [m.cpu].flat() } : {}),
        ...(m.libc ? { libc: [m.libc].flat() } : {}),
      });
    }
    if (snap && !visited.has(snap)) { visited.add(snap); todo.push({ snap, key }); }
  };
  // Peer dependencies show up among a snapshot's dependencies, resolved. An
  // optional peer is there only because something else installed it (often a
  // dev tool); like npm, it does not make the package a production one.
  const optionalPeer = new Set<string>();
  const link = (fromKey: string, fromPath: string, section: Deps | undefined, kind: EdgeKind, m?: Meta) => {
    for (const [dep, spec] of Object.entries(section ?? {})) {
      const value = versionOf(spec);
      if (value === undefined) continue; // damaged entry
      const peer = m?.peerDependencies?.[dep];
      const range = typeof spec === "string" ? peer ?? "" : String(spec?.specifier ?? "");
      const r = resolve(fromPath, dep, value);
      if (!r || r.key === fromKey) continue;
      addNode(r.key, r.snap);
      const k = peer !== undefined ? "peer" : kind;
      if (peer !== undefined && m?.peerDependenciesMeta?.[dep]?.optional) optionalPeer.add(fromKey + "\u0000" + r.key);
      if (!edges.has(fromKey + "\u0000" + r.key)) edges.set(fromKey + "\u0000" + r.key, [fromKey, r.key, range, k]);
    }
  };
  for (const [path, imp] of Object.entries(importers)) {
    const key = wsKey(path);
    link(key, path, imp?.dependencies, "prod");
    link(key, path, imp?.optionalDependencies, "optional");
    link(key, path, imp?.devDependencies, "dev");
  }
  while (todo.length) {
    const { snap, key } = todo.pop()!;
    const s = snaps.get(snap) ?? snaps.get(stripPeers(snap)) ?? {};
    const m = meta.get(stripPeers(snap)) ?? s;
    link(key, ".", s.dependencies, "prod", m);
    link(key, ".", s.optionalDependencies, "optional", m);
  }

  // Dev tools: what only devDependencies reach.
  const out = new Map<string, string[]>();
  for (const [id, [a, b, , kind]] of edges) if (kind !== "dev" && !optionalPeer.has(id)) out.set(a, [...(out.get(a) ?? []), b]);
  const prod = new Set([ROOT_KEY]);
  const stack = [ROOT_KEY];
  while (stack.length) for (const b of out.get(stack.pop()!) ?? []) if (!prod.has(b)) { prod.add(b); stack.push(b); }
  for (const n of nodes.values()) n.dev = !prod.has(n.key);

  return { projectName, packages: [...nodes.values()], edges: [...edges.values()] };
}
