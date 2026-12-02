// Fetches the lockfile of a public GitHub repository, from the browser.
//
// raw.githubusercontent.com serves files with `Access-Control-Allow-Origin: *`
// and needs no token. The ref `HEAD` is the repository's default branch, so a
// plain "owner/name" works without asking api.github.com (60 requests an hour
// without a token). A monorepo whose lockfile is not at the top can be given
// as a link to the folder or to the file itself.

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
  if (raw) return splitFile(raw[1], raw[2], raw[3], raw[4]);
  s = s.replace(/^github\.com\//, "").replace(/^git@github\.com:/, "");
  const parts = s.split("/");
  if (parts.length < 2) return null;
  const [owner, repoRaw, kind, ref, ...rest] = parts;
  const repo = repoRaw.replace(/\.git$/, "");
  if (!NAME.test(owner) || !NAME.test(repo)) return null;
  if (parts.length === 2) return { owner, repo, ref: "HEAD", dir: "" };
  if ((kind === "tree" || kind === "blob") && ref) {
    const path = rest.join("/");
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
  ["yarn.lock", "Yarn"],
  ["bun.lock", "Bun"],
  ["bun.lockb", "Bun"],
];

export interface FetchedLockfile { text: string; url: string; label: string; home: string }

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

  const files = t.file ? [t.file] : ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml"];
  let reached = false;
  for (const file of files) {
    const url = rawUrl(t, file);
    const res = await get(fetchImpl, url, signal);
    if (!res) continue;
    reached = true;
    if (res.ok) {
      const tool = OTHERS.find(([f]) => f === file)?.[1];
      if (tool) throw new RepoError(`That is a ${tool} lockfile. Keyholders reads npm's package-lock.json and pnpm-lock.yaml, for now.`);
      return { text: await res.text(), url, label, home };
    }
    if (res.status !== 404) throw new RepoError(`GitHub answered HTTP ${res.status} for ${file}. Try again in a minute.`);
  }
  if (!reached) throw new RepoError("Could not reach raw.githubusercontent.com. A network filter can block it; download the package-lock.json and drop it here instead.");
  if (t.file) throw new RepoError(`Found no ${t.file} ${where}${t.ref === "HEAD" ? "" : ` on ${t.ref}`}. Is the repository public and the link right?`);

  // No npm lockfile: find out why, so the message names what is there.
  const probes = await Promise.all(
    [...OTHERS.map(([f]) => f), "package.json"].map(async (f) => [f, (await get(fetchImpl, rawUrl(t, f), signal))?.ok ?? false] as const),
  );
  const found = probes.filter(([, ok]) => ok).map(([f]) => f);
  const other = OTHERS.find(([f]) => found.includes(f));
  if (other) {
    throw new RepoError(
      `${t.owner}/${t.repo} uses ${other[1]} (${other[0]} ${where}), not npm or pnpm. Keyholders reads package-lock.json and pnpm-lock.yaml, for now.`,
    );
  }
  if (found.includes("package.json")) {
    throw new RepoError(
      `${t.owner}/${t.repo} has a package.json ${where} but commits no lockfile, so there is no exact list of what it installs. ` +
        "If its packages live in a subfolder, paste the link to that folder.",
    );
  }
  throw new RepoError(
    `Found nothing ${where}. Is the repository public and spelled right? For a monorepo, paste the link to the folder with the package-lock.json.`,
  );
}
