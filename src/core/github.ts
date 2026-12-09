// Fetches the lockfile of a public GitHub repository, from the browser.
//
// raw.githubusercontent.com serves files with `Access-Control-Allow-Origin: *`
// and needs no token. The ref `HEAD` is the repository's default branch, so a
// plain "owner/name" works without asking api.github.com (60 requests an hour
// without a token). A monorepo whose lockfile is not at the top can be given
// as a link to the folder or to the file itself.

import { collectManifests, type Manifests } from "./yarn";

export interface RepoTarget {
  owner: string;
  repo: string;
  ref: string; // "HEAD" = default branch
  dir: string; // "" or "apps/web"
  file?: string; // set when the input named a file
}

export class RepoError extends Error {
  override name = "RepoError";
}

const NAME = /^[A-Za-z0-9_.-]+$/;

// Accepts "owner/name", "github.com/owner/name", a repo URL (with .git, or
// /tree/<ref>/<dir>), a /blob/<ref>/<path> link to a file, or a
// raw.githubusercontent.com link. Branch names with a slash are read as
// branch + folder; for those, paste the raw link.
export function parseRepoInput(input: string): RepoTarget | null {
  let s = input.trim().replace(/[?#].*$/, "").replace(/\/+$/, "");
  if (!s) return null;
  s = s.replace(/^git\+/, "").replace(/^(https?:\/\/)?(www\.)?/, "");
  const raw = s.match(/^raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
  if (raw) return /(^|\/)package\.json$/.test(raw[4]) ? { owner: raw[1], repo: raw[2], ref: raw[3], dir: raw[4].replace(/\/?package\.json$/, "") } : splitFile(raw[1], raw[2], raw[3], raw[4]);
  s = s.replace(/^github\.com\//, "").replace(/^git@github\.com:/, "");
  const parts = s.split("/");
  if (parts.length < 2) return null;
  const [owner, repoRaw, kind, ref, ...rest] = parts;
  const repo = repoRaw.replace(/\.git$/, "");
  if (!NAME.test(owner) || !NAME.test(repo)) return null;
  if (parts.length === 2) return { owner, repo, ref: "HEAD", dir: "" };
  if ((kind === "tree" || kind === "blob") && ref) {
    const path = rest.join("/");
    // A link to a package.json means its folder: the lockfile sits next to it or above it.
    if (/(^|\/)package\.json$/.test(path)) return { owner, repo, ref, dir: path.replace(/\/?package\.json$/, "") };
    if (kind === "blob" || /\.(json|ya?ml|lock|lockb)$/.test(path)) return splitFile(owner, repo, ref, path);
    return { owner, repo, ref, dir: path };
  }
  return null;
}

function splitFile(owner: string, repo: string, ref: string, path: string): RepoTarget {
  const i = path.lastIndexOf("/");
  return { owner, repo, ref, dir: i < 0 ? "" : path.slice(0, i), file: path.slice(i + 1) };
}

export const repoLabel = (t: RepoTarget) =>
  `${t.owner}/${t.repo}${t.dir ? `/${t.dir}` : ""}${t.ref !== "HEAD" ? ` (${t.ref})` : ""}`;

const rawUrl = (t: RepoTarget, file: string) =>
  `https://raw.githubusercontent.com/${t.owner}/${t.repo}/${t.ref}/${t.dir ? t.dir + "/" : ""}${file}`;

// Lockfiles of other package managers, to say what we found instead of failing silently.
const OTHERS: Array<[file: string, tool: string]> = [
  ["bun.lockb", "Bun's binary lockfile"],
];

// `manifests`: for a yarn.lock, the package.json files it needs (see yarn.ts).
// `workspace`: the input named a folder inside a monorepo whose lockfile sits
// higher up; the folder, relative to that lockfile (pick it with workspaceAt).
export interface FetchedLockfile { text: string; url: string; label: string; home: string; manifests?: Manifests; workspace?: string }

async function get(fetchImpl: typeof fetch, url: string, signal?: AbortSignal): Promise<Response | null> {
  try {
    return await fetchImpl(url, { signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    return null;
  }
}

export async function fetchRepoLockfile(
  input: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<FetchedLockfile> {
  const t = parseRepoInput(input);
  if (!t) throw new RepoError("Paste a public GitHub repository, like github.com/owner/name, or a link to its package-lock.json or pnpm-lock.yaml.");
  const label = repoLabel(t);
  const home = `https://github.com/${t.owner}/${t.repo}`;
  const where = t.dir ? `in ${t.dir}/ of ${t.owner}/${t.repo}` : `at the top of ${t.owner}/${t.repo}`;

  const here = await lockfileIn(t, fetchImpl, signal);
  if (here === "unreachable") throw new RepoError("Could not reach raw.githubusercontent.com. A network filter can block it; download the lockfile and drop it here instead.");
  if (here) return { ...here, label, home };
  if (t.file) throw new RepoError(`Found no ${t.file} ${where}${t.ref === "HEAD" ? "" : ` on ${t.ref}`}. Is the repository public and the link right?`);

  // No npm lockfile: find out why, so the message names what is there.
  const probes = await Promise.all(
    [...OTHERS.map(([f]) => f), "package.json"].map(async (f) => [f, (await get(fetchImpl, rawUrl(t, f), signal))?.ok ?? false] as const),
  );
  const found = probes.filter(([, ok]) => ok).map(([f]) => f);
  const other = OTHERS.find(([f]) => found.includes(f));
  if (other) {
    throw new RepoError(
      `${t.owner}/${t.repo} uses ${other[1]} (${other[0]} ${where}). Keyholders reads package-lock.json, pnpm-lock.yaml, yarn.lock and Bun's text bun.lock (\`bun install --save-text-lockfile\` writes one).`,
    );
  }
  // A folder of a monorepo: the lockfile sits in a folder above, usually at
  // the top, and this folder is one of its workspaces.
  if (t.dir && found.includes("package.json")) {
    const parts = t.dir.split("/");
    for (let up = parts.length - 1; up >= 0; up--) {
      const above = await lockfileIn({ ...t, dir: parts.slice(0, up).join("/") }, fetchImpl, signal);
      if (above && above !== "unreachable") return { ...above, label, home, workspace: parts.slice(up).join("/") };
    }
  }
  if (found.includes("package.json")) {
    throw new RepoError(
      `${t.owner}/${t.repo} has a package.json ${where} but commits no lockfile, so there is no exact list of what it installs. ` +
        "If its packages live in a subfolder, paste the link to that folder.",
    );
  }
  throw new RepoError(
    `Found no package.json or lockfile ${where}. Keyholders reads npm projects (JavaScript and TypeScript). If this is one, check that the repository is public and spelled right; for a monorepo, paste the link to the folder with the package.json.`,
  );
}

// The first lockfile in one folder (or the named file): null when there is
// none, "unreachable" when GitHub could not be reached at all.
async function lockfileIn(t: RepoTarget, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Omit<FetchedLockfile, "label" | "home"> | null | "unreachable"> {
  const files = t.file ? [t.file] : ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock"];
  let reached = false;
  for (const file of files) {
    const url = rawUrl(t, file);
    const res = await get(fetchImpl, url, signal);
    if (!res) continue;
    reached = true;
    if (res.ok) {
      const tool = OTHERS.find(([f]) => f === file)?.[1];
      if (tool) throw new RepoError(`That is ${tool}. Keyholders reads package-lock.json, pnpm-lock.yaml, yarn.lock and bun.lock.`);
      const text = await res.text();
      if (file === "yarn.lock") return { text, url, manifests: await yarnManifests(t, text, fetchImpl, signal) };
      return { text, url };
    }
    if (res.status !== 404) throw new RepoError(`GitHub answered HTTP ${res.status} for ${file}. Try again in a minute.`);
  }
  return reached ? null : "unreachable";
}

// A yarn.lock does not say which dependencies are dev tools; the package.json
// files do. Yarn 2+ names its workspace folders in the lockfile. Yarn 1 does
// not, so its `workspaces` globs are matched against the repository's file
// list: one api.github.com request for the whole tree. A big repository's tree
// comes back truncated, and api.github.com allows 60 requests an hour per
// address without a token; then each glob's folder is listed instead
// ("packages/*" lists packages/). Without either, those workspaces are left
// out and the graph says so.
function yarnManifests(t: RepoTarget, text: string, fetchImpl: typeof fetch, signal?: AbortSignal): Promise<Manifests> {
  const prefix = t.dir ? t.dir + "/" : "";
  const api = `https://api.github.com/repos/${t.owner}/${t.repo}`;
  return collectManifests(
    text,
    async (path) => {
      const res = await get(fetchImpl, rawUrl(t, path), signal);
      return res?.ok ? res.text() : undefined;
    },
    async (globs) => {
      const res = await get(fetchImpl, `${api}/git/trees/${t.ref}?recursive=1`, signal);
      const body = res?.ok ? ((await res.json()) as { tree?: Array<{ path: string }>; truncated?: boolean }) : undefined;
      if (body?.tree && !body.truncated) return body.tree.map((e) => e.path).filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length));
      return listGlobFolders(globs, async (dir) => {
        const r = await get(fetchImpl, `${api}/contents/${prefix}${dir}?ref=${encodeURIComponent(t.ref)}`, signal);
        const list = r?.ok ? ((await r.json()) as Array<{ name: string; type: string }>) : undefined;
        return Array.isArray(list) ? list.filter((e) => e.type === "dir").map((e) => e.name) : [];
      });
    },
  );
}

// The package.json paths a set of workspace globs can match, from folder
// listings: "packages/*" lists packages/, "apps/*/*" lists apps/ and each
// folder in it. A glob with ** is skipped (it would list the whole repository).
export async function listGlobFolders(globs: string[], listDirs: (dir: string) => Promise<string[]>): Promise<string[]> {
  const out = new Set<string>();
  for (const glob of globs) {
    if (glob.startsWith("!")) continue;
    const parts = glob.replace(/^\.\//, "").replace(/\/+$/, "").split("/");
    if (parts.includes("**") || !parts.some((p) => p.includes("*"))) {
      if (!parts.includes("**")) out.add(parts.join("/") + "/package.json"); // a plain folder
      continue;
    }
    let dirs = [""];
    for (const part of parts) {
      const next: string[] = [];
      for (const d of dirs) {
        if (!part.includes("*")) { next.push(d ? `${d}/${part}` : part); continue; }
        const re = new RegExp("^" + part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
        for (const name of await listDirs(d)) if (re.test(name)) next.push(d ? `${d}/${name}` : name);
      }
      dirs = next.slice(0, 500);
    }
    for (const d of dirs) out.add(`${d}/package.json`);
  }
  return [...out];
}
