// Parses a yarn.lock, Yarn 1 ("# yarn lockfile v1") or Yarn 2 and newer
// (Berry, YAML with __metadata), into the same package graph as an npm
// lockfile, keyed by name@version.
//
// What yarn.lock does not record, and where it comes from instead:
// - Which dependencies are dev tools. Berry merges a workspace's dependencies
//   and devDependencies into one list; Yarn 1 does not list the project at all.
//   The package.json files say it, so they are passed in as `manifests`, keyed
//   by folder relative to the lockfile ("." for the project itself). Dev tools
//   are then what only devDependencies reach, as for npm and pnpm.
// - Platforms (Yarn 1). Berry writes `conditions: os=linux & cpu=x64`. Yarn 1
//   writes nothing, so a native build's platform is read from its name
//   (@esbuild/linux-x64, @rollup/rollup-linux-x64-musl), the convention every
//   such package follows. Without it, all of esbuild's 20 builds would count.
// - Bundled dependencies and licences: neither version records them.
import { parse as parseYaml } from "yaml";
import { LockfileError, originOf, ROOT_KEY, type DependencyGraph, type Edge, type EdgeKind, type PackageNode } from "./lockfile";

export interface Manifest {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
}
export type Manifests = Record<string, Manifest>;

interface Entry {
  version?: string;
  resolution?: string; // Berry: name@npm:1.2.3, name@workspace:path, name@patch:...
  resolved?: string; // Yarn 1: the tarball URL
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  dependenciesMeta?: Record<string, { optional?: boolean }>;
  conditions?: string;
}

export const looksLikeYarn = (text: string): boolean => {
  const head = text.slice(0, 2000);
  return /^# yarn lockfile v1/m.test(head) || /^__metadata:\s*$/m.test(head);
};
const isBerry = (text: string) => /^__metadata:\s*$/m.test(text.slice(0, 2000));

// "name@range" -> ["name", "range"], scoped names included.
const split = (s: string): [string, string] => {
  const m = /^(@?[^@]+)@(.*)$/.exec(s);
  return m ? [m[1], m[2]] : [s, ""];
};
const unquote = (s: string) => (s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1).replace(/\\(.)/g, "$1") : s);

// Yarn 1's own format: two-space indentation, `key value` pairs, `section:` blocks.
function parseV1(text: string): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  let current: Entry | null = null;
  let section: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0) {
      current = {};
      section = null;
      for (const d of line.replace(/:$/, "").split(/,\s*/)) out[unquote(d)] = current;
    } else if (current && indent === 2) {
      section = null;
      if (line.endsWith(":")) {
        const name = line.slice(0, -1) as "dependencies" | "optionalDependencies";
        if (name === "dependencies" || name === "optionalDependencies") section = current[name] = {};
        continue;
      }
      const m = /^("(?:[^"\\]|\\.)*"|\S+)\s+(.*)$/.exec(line);
      if (m && (m[1] === "version" || m[1] === "resolved")) current[m[1]] = unquote(m[2]);
    } else if (section && indent >= 4) {
      const m = /^("(?:[^"\\]|\\.)*"|\S+)\s+(.*)$/.exec(line);
      if (m) section[unquote(m[1])] = unquote(m[2]);
    }
  }
  return out;
}

// Berry's `conditions: os=linux & cpu=x64 & libc=glibc`.
function platformOf(conditions: string | undefined): Partial<PackageNode> {
  const out: Record<string, string[]> = {};
  for (const [, k, v] of (conditions ?? "").matchAll(/\b(os|cpu|libc)=([\w-]+)/g)) (out[k] ??= []).push(v);
  return out;
}
// Yarn 1: the platform a native build is for, from its name.
const OS = "darwin|linux|win32|freebsd|openbsd|netbsd|sunos|android|aix|openharmony";
const CPU = "x64|arm64|ia32|arm|ppc64|s390x|riscv64|loong64|mips64el|universal";
export function platformFromName(name: string): Partial<PackageNode> {
  if (name === "fsevents") return { os: ["darwin"] };
  if (/[-/]wasm32-wasi$/.test(name)) return { cpu: ["wasm32"] };
  const m = new RegExp(`[-/](${OS})-(${CPU})(?:-(gnu|glibc|musl|msvc|gnueabihf|musleabihf|eabi))?$`).exec(name);
  if (!m) return {};
  const libc = m[3]?.startsWith("musl") ? ["musl"] : m[3]?.startsWith("gnu") || m[3] === "glibc" ? ["glibc"] : undefined;
  return { os: [m[1]], ...(m[2] === "universal" ? {} : { cpu: [m[2]] }), ...(libc ? { libc } : {}) };
}

// The folders of a Berry project's workspaces, from the lockfile itself.
export function yarnWorkspaceDirs(text: string): string[] {
  if (!isBerry(text)) return [];
  return [...new Set([...text.matchAll(/^\s+resolution: "?(?:@?[^@"]+)@workspace:([^"\n]+)"?$/gm)].map((m) => m[1].trim()))].filter((d) => d !== ".");
}

// The package.json files a yarn.lock needs, given a way to read a file
// relative to the lockfile's folder and, for Yarn 1 workspaces, to list the
// files under it. Used for GitHub (raw files + the git tree), a folder on disk
// and a git revision.
export async function collectManifests(
  text: string,
  read: (path: string) => Promise<string | undefined>,
  list?: (globs: string[]) => Promise<string[]>,
): Promise<Manifests> {
  const json = async (path: string): Promise<Manifest | undefined> => {
    const t = await read(path);
    if (t === undefined) return undefined;
    try {
      // Only what the graph needs (a package.json also holds scripts, authors and URLs).
      const { name, dependencies, devDependencies, optionalDependencies, peerDependencies, workspaces } = JSON.parse(t) as Manifest;
      return JSON.parse(JSON.stringify({ name, dependencies, devDependencies, optionalDependencies, peerDependencies, workspaces })) as Manifest;
    } catch { return undefined; }
  };
  const root = await json("package.json");
  if (!root) return {};
  const out: Manifests = { ".": root };
  let dirs = yarnWorkspaceDirs(text);
  const globs = (Array.isArray(root.workspaces) ? root.workspaces : root.workspaces?.packages ?? []).filter((g) => !g.startsWith("!"));
  if (!dirs.length && globs.length && list) {
    const match = globs.map((g) => new RegExp("^" + g.replace(/\/+$/, "").replace(/[.+^${}()|[\]\\]/g, "\\$&").split("**").map((part) => part.replace(/\*/g, "[^/]+")).join(".*") + "$"));
    dirs = (await list(globs))
      .filter((p) => p.endsWith("/package.json") && !p.includes("node_modules/"))
      .map((p) => p.slice(0, -"/package.json".length))
      .filter((d) => match.some((m) => m.test(d)));
  }
  for (let i = 0; i < dirs.length; i += 8) {
    await Promise.all(dirs.slice(i, i + 8).map(async (d) => { const m = await json(`${d}/package.json`); if (m) out[d] = m; }));
  }
  return out;
}

export function parseYarnLock(text: string, projectName = "project", manifests: Manifests = {}): DependencyGraph {
  const berry = isBerry(text);
  let entries: Record<string, Entry>;
  try {
    entries = berry ? (parseYaml(text, { maxAliasCount: -1 }) as Record<string, Entry>) : parseV1(text);
  } catch {
    throw new LockfileError("This yarn.lock could not be read.");
  }
  const root = manifests["."];
  if (!berry && !root) {
    throw new LockfileError("A Yarn 1 yarn.lock does not say what the project itself depends on. Add the package.json next to it.");
  }

  // Descriptor ("lodash@npm:^4.17.0") -> entry, and each entry's package key.
  const byDescriptor = new Map<string, Entry>();
  for (const [k, e] of Object.entries(entries)) {
    if (k === "__metadata" || !e || typeof e !== "object") continue;
    for (const d of k.split(/,\s*/)) byDescriptor.set(d.trim(), e);
  }
  // Workspaces: Berry lists them (name@workspace:path); Yarn 1 only through the manifests.
  const wsByName = new Map<string, string>(); // package name -> folder
  const wsEntry = new Map<string, Entry>(); // folder -> Berry entry
  for (const e of new Set(byDescriptor.values())) {
    const m = /^(@?[^@]+)@workspace:(.+)$/.exec(e.resolution ?? "");
    if (m) { wsByName.set(m[1], m[2]); wsEntry.set(m[2], e); }
  }
  for (const [dir, m] of Object.entries(manifests)) if (m.name && !wsByName.has(m.name)) wsByName.set(m.name, dir);
  const wsDirs = new Set([...wsByName.values(), ...Object.keys(manifests)]);
  wsDirs.add(".");
  const nameOfDir = new Map([...wsByName].map(([n, d]) => [d, n]));
  const wsKey = (dir: string) => (dir === "." ? ROOT_KEY : `${nameOfDir.get(dir) ?? dir}@0.0.0-workspace`);

  const keyOf = new Map<Entry, string>();
  const nodes = new Map<string, PackageNode>();
  const edges = new Map<string, Edge>();
  const name0 = root?.name ?? (berry ? [...wsByName].find(([, d]) => d === ".")?.[0] : undefined) ?? projectName;
  // The project's own name when its package.json has one, as for npm.
  nodes.set(ROOT_KEY, { key: ROOT_KEY, name: root?.name ?? (projectName !== "project" ? projectName : name0), version: "", license: "", dev: false });
  for (const dir of wsDirs) {
    if (dir === ".") continue;
    const key = wsKey(dir);
    nodes.set(key, { key, name: nameOfDir.get(dir) ?? dir, version: "", license: "", dev: false, workspace: true, dir });
    edges.set(ROOT_KEY + "\u0000" + key, [ROOT_KEY, key, "", "workspace"]);
  }

  const nodeFor = (e: Entry, dep: string, range: string): string => {
    const known = keyOf.get(e);
    if (known) return known;
    let name: string;
    let version = e.version ?? "";
    if (berry) name = split(e.resolution ?? `${dep}@`)[0];
    else name = range.startsWith("npm:") ? split(range.slice(4))[0] : dep; // alias: other@npm:real@^1
    const local = /^(link|portal|file):/.test(split(e.resolution ?? "")[1]) || /^(link|file):/.test(range);
    if (local) version = split(e.resolution ?? `${dep}@${range}`)[1] || range;
    const key = `${name}@${version}`;
    keyOf.set(e, key);
    if (!nodes.has(key)) {
      nodes.set(key, {
        key, name, version, license: "", dev: false,
        ...(local ? { workspace: true } : {}),
        ...(!local && originOf(berry ? split(e.resolution ?? "")[1] : e.resolved) ? { origin: originOf(berry ? split(e.resolution ?? "")[1] : e.resolved) } : {}),
        ...(berry ? platformOf(e.conditions) : platformFromName(name)),
      });
      todo.push([e, key]);
    }
    return key;
  };
  const todo: Array<[Entry, string]> = [];

  // A dependency value: npm range, workspace:*, patch:, alias, git URL.
  const resolve = (dep: string, value: string): string | null => {
    if (value.startsWith("workspace:")) {
      const dir = wsByName.get(dep) ?? value.slice(10);
      return wsDirs.has(dir) ? wsKey(dir) : null;
    }
    const e = byDescriptor.get(`${dep}@${value}`) ?? (berry && !/^[a-z]+:/.test(value) ? byDescriptor.get(`${dep}@npm:${value}`) : undefined);
    if (e) {
      const ws = /^(@?[^@]+)@workspace:(.+)$/.exec(e.resolution ?? "");
      return ws ? wsKey(ws[2]) : nodeFor(e, dep, value);
    }
    // Yarn 1 links a workspace without an entry.
    const dir = wsByName.get(dep);
    return dir !== undefined ? wsKey(dir) : null;
  };
  // Peers are not resolved in the lockfile (Berry resolves them at install
  // time, per dependent). They are provided by the dependent's parent, so the
  // edge goes to the version installed under that name; with several, the
  // newest. An optional peer does not make a package a production one.
  const byName = new Map<string, string[]>();
  for (const [d, e] of byDescriptor) {
    if (/@workspace:/.test(e.resolution ?? "")) continue;
    const [n] = split(berry ? e.resolution ?? d : d);
    byName.set(n, [...(byName.get(n) ?? []), d]);
  }
  const optionalPeer = new Set<string>();

  const link = (from: string, dep: string, value: string, kind: EdgeKind, optionalIfPeer = false) => {
    const to = resolve(dep, value);
    if (!to || to === from) return;
    const id = from + "\u0000" + to;
    if (optionalIfPeer) optionalPeer.add(id);
    const range = value.replace(/^npm:/, "");
    if (!edges.has(id)) edges.set(id, [from, to, range, kind]);
  };

  // The project and its workspaces: package.json when given, else the Berry entry.
  for (const dir of wsDirs) {
    const from = wsKey(dir);
    const m = manifests[dir];
    const e = wsEntry.get(dir);
    if (m) {
      const devOnly = (d: string) => !m.dependencies?.[d] && !m.optionalDependencies?.[d] && !m.peerDependencies?.[d];
      // Berry rewrites ranges (npm:^1.0.0) and may hold patch: descriptors; prefer its entry's values.
      const value = (d: string, v: string) => e?.dependencies?.[d] ?? v;
      for (const [d, v] of Object.entries(m.dependencies ?? {})) link(from, d, value(d, v), "prod");
      for (const [d, v] of Object.entries(m.optionalDependencies ?? {})) link(from, d, value(d, v), "optional");
      for (const [d, v] of Object.entries(m.devDependencies ?? {})) if (devOnly(d)) link(from, d, value(d, v), "dev");
    } else if (e) {
      for (const [d, v] of Object.entries(e.dependencies ?? {})) link(from, d, v, e.dependenciesMeta?.[d]?.optional ? "optional" : "prod");
    }
  }
  while (todo.length) {
    const [e, key] = todo.pop()!;
    for (const [d, v] of Object.entries(e.dependencies ?? {})) {
      const optional = e.dependenciesMeta?.[d]?.optional || Object.keys(e.dependenciesMeta ?? {}).some((k) => k.startsWith(d + "@") && e.dependenciesMeta![k].optional);
      link(key, d, v, optional ? "optional" : "prod");
    }
    for (const [d, v] of Object.entries(e.optionalDependencies ?? {})) link(key, d, v, "optional");
    for (const [d, range] of Object.entries(e.peerDependencies ?? {})) {
      const candidates = (byName.get(d) ?? []).map((desc) => byDescriptor.get(desc)!).filter(Boolean);
      if (!candidates.length) continue;
      const newest = candidates.sort((a, b) => cmp(b.version ?? "", a.version ?? ""))[0];
      const to = nodeFor(newest, d, range);
      if (to === key) continue;
      const id = key + "\u0000" + to;
      if (e.peerDependenciesMeta?.[d]?.optional) optionalPeer.add(id);
      if (!edges.has(id)) edges.set(id, [key, to, range, "peer"]);
    }
  }

  // Yarn 1 workspaces whose package.json files could not be listed: what they
  // ask for is still in the lockfile, as the entries nothing else asks for.
  // The project depends on those; dev tools cannot be told apart then.
  const globs = Array.isArray(root?.workspaces) ? root.workspaces : root?.workspaces?.packages;
  const unlisted = !berry && !!globs?.length && wsDirs.size === 1;
  if (unlisted) {
    const asked = new Set<string>();
    for (const e of new Set(byDescriptor.values())) for (const [d, v] of Object.entries({ ...e.dependencies, ...e.optionalDependencies })) asked.add(`${d}@${v}`);
    for (const [d, v] of Object.entries({ ...root?.dependencies, ...root?.optionalDependencies, ...root?.devDependencies })) asked.add(`${d}@${v}`);
    for (const desc of byDescriptor.keys()) {
      if (asked.has(desc)) continue;
      const [d, v] = split(desc);
      link(ROOT_KEY, d, v, "prod");
    }
    while (todo.length) {
      const [e, key] = todo.pop()!;
      for (const [d, v] of Object.entries(e.dependencies ?? {})) link(key, d, v, "prod");
      for (const [d, v] of Object.entries(e.optionalDependencies ?? {})) link(key, d, v, "optional");
    }
  }

  // Dev tools: what only devDependencies reach.
  const out = new Map<string, string[]>();
  for (const [id, [a, b, , kind]] of edges) if (kind !== "dev" && !optionalPeer.has(id)) out.set(a, [...(out.get(a) ?? []), b]);
  const prod = new Set([ROOT_KEY]);
  const stack = [ROOT_KEY];
  while (stack.length) for (const b of out.get(stack.pop()!) ?? []) if (!prod.has(b)) { prod.add(b); stack.push(b); }
  for (const n of nodes.values()) n.dev = !prod.has(n.key);

  const missing = [...wsDirs].filter((d) => !manifests[d]);
  const note = !berry ? (unlisted ? `The project has workspaces (${globs!.join(", ")}), but their package.json files could not be listed (GitHub limits how often its file list can be read). Everything in the lockfile counts, and dev tools could not be told apart from production code.` : undefined)
    : missing.length === wsDirs.size ? "No package.json was given, so dev tools could not be told apart from production code: every package counts as production."
    : missing.length ? `${missing.length} of ${wsDirs.size} workspace package.json files were not found; their dev tools count as production.`
    : undefined;
  return { projectName: nodes.get(ROOT_KEY)!.name, packages: [...nodes.values()], edges: [...edges.values()], ...(note ? { note } : {}) };
}

// Version order, enough to pick the newest of a few installed versions.
function cmp(a: string, b: string): number {
  const pa = a.split(/[.+-]/), pb = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number(pa[i] ?? 0), y = Number(pb[i] ?? 0);
    if (Number.isNaN(x) || Number.isNaN(y)) { const c = (pa[i] ?? "").localeCompare(pb[i] ?? ""); if (c) return c; continue; }
    if (x !== y) return x - y;
  }
  return 0;
}
