// Parses an npm package-lock.json (lockfileVersion 2 or 3) into a package graph.
//
// Nodes are keyed by `name@version`: the same version installed at two paths
// in node_modules is one package for the questions this app asks.

export const ROOT_KEY = "<root>";

export interface PackageNode {
  key: string; // name@version, or ROOT_KEY for the project itself
  name: string;
  version: string;
  license: string; // from the lockfile when present, may be refined from npm later
  dev: boolean; // only needed for development
}

export interface DependencyGraph {
  projectName: string;
  packages: PackageNode[];
  edges: Array<[from: string, to: string]>; // from depends on to
}

export class LockfileError extends Error {}

interface LockEntry {
  name?: string;
  version?: string;
  license?: string;
  dev?: boolean;
  link?: boolean;
  resolved?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export function parseLockfile(text: string): DependencyGraph {
  let lock: { name?: string; lockfileVersion?: number; packages?: Record<string, LockEntry> };
  try {
    lock = JSON.parse(text);
  } catch {
    throw new LockfileError("This file is not valid JSON. Drop a package-lock.json.");
  }
  if (!lock || typeof lock !== "object" || !lock.packages) {
    if (lock?.lockfileVersion === 1) {
      throw new LockfileError("lockfileVersion 1 (npm 6) is not supported. Run `npm install --package-lock-only` with npm 7 or newer.");
    }
    throw new LockfileError("No \"packages\" section found. Is this a package-lock.json from npm 7 or newer?");
  }
  const pk = lock.packages;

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

  const keyOf = (path: string): string => {
    if (path === "") return ROOT_KEY;
    const e = pk[path];
    const name = e?.name ?? path.split("node_modules/").pop()!;
    return `${name}@${e?.version ?? "0.0.0"}`;
  };

  const projectName = lock.name || pk[""]?.name || "project";
  const nodes = new Map<string, PackageNode>();
  const edges = new Set<string>();

  for (const [rawPath, entry] of Object.entries(pk)) {
    if (entry.link) continue; // the link target has its own entry
    const path = rawPath;
    const key = keyOf(path);
    const name = path === "" ? projectName : entry.name ?? path.split("node_modules/").pop()!;
    const existing = nodes.get(key);
    if (!existing) {
      nodes.set(key, {
        key,
        name,
        version: entry.version ?? "",
        license: typeof entry.license === "string" ? entry.license : "",
        dev: !!entry.dev,
      });
    } else if (!entry.dev) {
      existing.dev = false; // needed in production by at least one path
    }

    // Peer dependencies are real runtime edges too (a Babel plugin runs inside
    // @babel/core, react-dom needs react). npm installs them next to the
    // dependent, so the same lookup finds them; an optional peer that is not
    // installed simply does not resolve.
    const deps: Record<string, string> = {
      ...(entry.dependencies ?? {}),
      ...(entry.optionalDependencies ?? {}),
      ...(entry.peerDependencies ?? {}),
      ...(path === "" ? entry.devDependencies ?? {} : {}),
    };
    for (const dep of Object.keys(deps)) {
      const target = resolvePath(path, dep);
      if (!target) continue; // optional dependency not installed on this platform
      const targetKey = keyOf(followLink(target));
      if (targetKey !== key) edges.add(key + "\u0000" + targetKey);
    }
  }

  if (!nodes.has(ROOT_KEY)) throw new LockfileError("The lockfile has no root package entry.");

  return {
    projectName,
    packages: [...nodes.values()],
    edges: [...edges].map((e) => e.split("\u0000") as [string, string]),
  };
}
