// No lockfile (a library, or a project that does not commit one): resolve the
// package.json the way a fresh `npm install` picks versions, from npm's
// abbreviated metadata (the same documents npm itself reads). For each
// request, npm takes the `latest` tag when the range accepts it, otherwise the
// newest version the range accepts; a version already chosen for that name is
// reused when it fits. Production dependencies only (dependencies, optional
// and non-optional peer dependencies), as they install for someone who depends
// on the package. npm's own lockfile can differ in a few versions (it dedupes
// differently); the accounts behind a name rarely do.
//
// Native builds are told apart by name, since abbreviated metadata has no
// os/cpu fields (@img/sharp-darwin-arm64), and dropped later by forPlatform.
import semver from "semver";
import { ROOT_KEY, type DependencyGraph, type PackageNode } from "./lockfile";
import { platformFromName } from "./yarn";
import { RateGate } from "./npmMeta";

const REGISTRY = "https://registry.npmjs.org";
const ACCEPT = "application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8";

interface Version {
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  bundleDependencies?: string[] | boolean;
  hasInstallScript?: boolean;
  deprecated?: string;
}
interface Packument { name: string; "dist-tags"?: Record<string, string>; versions: Record<string, Version> }
export interface ManifestToResolve {
  name?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

export class ResolveError extends Error {
  override name = "ResolveError";
}

// A dist-tag such as "latest", "next" or "beta" instead of a range.
const TAG = /^[a-z][\w.-]*$/i;

// A request's real target: "npm:other@^2" is an alias for another package.
function target(name: string, range: string): { name: string; range: string } | null {
  const alias = /^npm:((?:@[^/]+\/)?[^@]+)(?:@(.*))?$/.exec(range);
  if (alias) return { name: alias[1], range: alias[2] || "*" };
  if (semver.validRange(range) !== null || TAG.test(range)) return { name, range };
  return null; // git, URL, file, workspace: not from the registry
}

function pick(doc: Packument, range: string, chosen: string[]): string | null {
  // A version already installed for this name, when it fits (npm dedupes).
  const reuse = semver.maxSatisfying(chosen, range);
  if (reuse) return reuse;
  const latest = doc["dist-tags"]?.latest;
  if (semver.validRange(range) === null) {
    const tagged = doc["dist-tags"]?.[range];
    return tagged && doc.versions[tagged] ? tagged : null;
  }
  if (latest && doc.versions[latest] && semver.satisfies(latest, range)) return latest;
  return semver.maxSatisfying(Object.keys(doc.versions), range);
}

export async function resolveManifest(
  manifest: ManifestToResolve,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; onProgress?: (resolved: number) => void; maxPackages?: number } = {},
): Promise<DependencyGraph> {
  const { fetchImpl = fetch, signal, onProgress, maxPackages = 4000 } = options;
  const gate = new RateGate();
  const docs = new Map<string, Promise<Packument | null>>();
  // Whether npm answered at all: a blocked registry is not a missing package.
  let unreachable = false, reached = false;
  const doc = (name: string) => {
    if (!docs.has(name)) {
      docs.set(name, (async () => {
        for (let attempt = 0; attempt < 4; attempt++) {
          if (gate.closed) return null;
          await gate.ready();
          let res: Response;
          try {
            res = await fetchImpl(`${REGISTRY}/${name.replace("/", "%2F")}`, { headers: { Accept: ACCEPT }, signal });
          } catch (e) {
            // Offline or blocked: one more try after a pause, then this name counts as missing.
            if ((e as Error).name === "AbortError") throw e;
            if (attempt >= 1) { unreachable = true; return null; }
            gate.hold(null, attempt);
            continue;
          }
          if (res.status === 429 || res.status >= 500) { gate.hold(res.headers.get("retry-after"), attempt); continue; }
          reached = true;
          if (!res.ok) return null;
          try {
            const d = (await res.json()) as Packument;
            return d && typeof d === "object" && d.versions && typeof d.versions === "object" ? d : null;
          } catch (e) {
            if ((e as Error).name === "AbortError") throw e;
            return null; // cut off or not JSON
          }
        }
        return null;
      })());
    }
    return docs.get(name)!;
  };

  const root: PackageNode = { key: ROOT_KEY, name: manifest.name || "project", version: "", license: "", dev: false };
  const nodes = new Map<string, PackageNode>([[ROOT_KEY, root]]);
  const chosen = new Map<string, string[]>(); // name -> versions picked
  const edges: DependencyGraph["edges"] = [];
  const pairs = new Set<string>();
  const missing: string[] = [];

  type Req = { from: string; name: string; range: string; kind: "prod" | "optional" | "peer" };
  const requestsOf = (m: ManifestToResolve | Version, from: string): Req[] => {
    const out: Req[] = [];
    for (const [n, r] of Object.entries(m.dependencies ?? {})) out.push({ from, name: n, range: r, kind: "prod" });
    for (const [n, r] of Object.entries(m.optionalDependencies ?? {})) out.push({ from, name: n, range: r, kind: "optional" });
    for (const [n, r] of Object.entries(m.peerDependencies ?? {})) {
      if (!m.peerDependenciesMeta?.[n]?.optional) out.push({ from, name: n, range: r, kind: "peer" });
    }
    // An optional dependency listed under dependencies too counts once, as optional.
    const opt = new Set(Object.keys(m.optionalDependencies ?? {}));
    return out.filter((q) => !(q.kind === "prod" && opt.has(q.name)));
  };

  let level = requestsOf(manifest, ROOT_KEY);
  while (level.length) {
    // One level at a time, its documents fetched in parallel (8 at once).
    const names = [...new Set(level.map((q) => target(q.name, q.range)?.name).filter((n): n is string => !!n))];
    for (let i = 0; i < names.length; i += 8) await Promise.all(names.slice(i, i + 8).map(doc));
    const next: Req[] = [];
    for (const q of level) {
      const t = target(q.name, q.range);
      if (!t) continue;
      const d = await doc(t.name);
      const version = d ? pick(d, t.range, chosen.get(t.name) ?? []) : null;
      if (!d || !version) {
        if (q.kind !== "optional") missing.push(`${t.name}@${t.range}`);
        continue;
      }
      const key = `${t.name}@${version}`;
      // One edge per pair, as in the lockfile parsers (a peer that is also a dependency).
      const pair = q.from + "\u0000" + key;
      if (!pairs.has(pair)) { pairs.add(pair); edges.push([q.from, key, q.range, q.kind]); }
      if (nodes.has(key)) continue;
      if (nodes.size >= maxPackages) throw new ResolveError(`More than ${maxPackages.toLocaleString("en")} packages: too big to resolve in the browser. Use the CLI on a lockfile instead.`);
      const v = d.versions[version];
      chosen.set(t.name, [...(chosen.get(t.name) ?? []), version]);
      nodes.set(key, { key, name: t.name, version, license: "", dev: false, installScript: !!v.hasInstallScript, ...platformFromName(t.name) });
      // Bundled dependencies ship inside the tarball: no request of their own.
      const bundled = new Set(Array.isArray(v.bundleDependencies) ? v.bundleDependencies : v.bundleDependencies ? Object.keys(v.dependencies ?? {}) : []);
      next.push(...requestsOf(v, key).filter((r) => !bundled.has(r.name)));
    }
    onProgress?.(nodes.size - 1);
    level = next;
  }
  if (nodes.size === 1 && missing.length && unreachable && !reached) throw new ResolveError("Could not reach registry.npmjs.org from here. A network filter may block it.");
  if (nodes.size === 1 && missing.length) throw new ResolveError(`npm did not answer for ${missing.slice(0, 3).join(", ")}. Try again in a minute.`);
  const note = [
    "Resolved the way a fresh npm install picks versions (there is no lockfile to read), production dependencies only.",
    missing.length ? `${missing.length} ${missing.length === 1 ? "request" : "requests"} could not be resolved (${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", …" : ""}).` : "",
  ].filter(Boolean).join(" ");
  return { projectName: root.name, packages: [...nodes.values()], edges, note };
}
