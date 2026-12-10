// keyholders: the same graph from the command line, with the native Relate
// client. Reads a package-lock.json, pnpm-lock.yaml or yarn.lock (a file, git revision or public GitHub
// repository), asks npm who can publish each package, prints the answers, and
// writes the graph as a single-file Relate store that the relate CLI, Bolt,
// the HTTP API or a coding agent over MCP can query.
//
//   keyholders <lockfile | owner/name | GitHub URL> [options]
//   keyholders org <lockfile> <lockfile> ... [--offline] [--json]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { GraphDb, type Maintainers } from "../core/graphdb";
import { fetchRepoLockfile, parseRepoInput } from "../core/github";
import { DEFAULT_PLATFORM, directDependencies, focusWorkspaces, forPlatform, parseLockfile, productionOnly, ROOT_KEY, workspaceAt, onRegistry, type DependencyGraph } from "../core/lockfile";
import { fetchMaintainers, fetchReleases, type FetchProgress, type Publishers, type Releases } from "../core/npmMeta";
import { loadDiff, sameAccounts, trustDiff, type TrustDiff } from "../core/diff";
import { openNativeStore } from "./relate-node";
import { lockfileAfterChange } from "./whatif";
import { looksLikePnpm } from "../core/pnpm";
import { collectManifests, looksLikeYarn, type Manifests } from "../core/yarn";
import { serveMcp } from "./mcp";
import { GuardedQueries } from "./guarded";
import { simulateTakeover, type Takeover } from "../core/takeover";
import { accountRoutes, chokepoints, without, type AccountRoutes, type Chokepoint, type Without } from "../core/routes";
import { fixPlan, type FixPlan } from "../core/fixes";
import { ALTERNATIVES } from "../data/alternatives";
import { resolveManifest } from "../core/resolve";
import { fetchLogs, historyFromLogs, type VersionLog } from "../core/history";
import { GUARD_TEXT, guardUpdate, reasons, type GuardFlag } from "../core/guard";
import { addHistory, keyActivity, silentKeys, sleepingKeys, unattended, type KeyActivity, type SilentKey, type SilentSummary, type SleepingKey, type Unattended } from "../core/keys";

// An npm package name, optionally with a version or range: express, @scope/pkg@^2.
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@[A-Za-z0-9.^~<>=|*+ -]+)?$/;
import { installScripts } from "../core/install";
import { policy as makePolicy } from "../core/policy";
import { loadOrg, orgReport, type OrgProject } from "../core/org";
import { advice } from "../core/manager";
import { count, noun } from "../core/plural";

const HELP = `keyholders: who can ship code into your app?

Usage:
  keyholders <lockfile | owner/name | GitHub URL> [options]
  keyholders org <lockfile> <lockfile> ... [--offline] [--json] [--out org.rl]
                   many projects in one graph: which accounts can ship code into how many of them

  <lockfile>       a package-lock.json, pnpm-lock.yaml, bun.lock or yarn.lock (the package.json files
                   next to a yarn.lock are read too), or git:<rev> for the one in a git revision
  owner/name       a public GitHub repository with one of those lockfiles committed

Options:
  --out <file.rl>  where to write the Relate store (default: <project>.rl)
  --no-store       do not write a store
  --dev            count dev tools too (default: production only)
  --takeover <account>  simulate a takeover of this npm account: its new releases
                   are written into the graph in a transaction, the questions are
                   answered, and the transaction is rolled back; repeat for several
  --why <account>  how this npm account reaches the project: its packages, the direct
                   dependencies it comes through, and the single packages it hangs on
  --without <name@version>  the project without this installed package: what goes with
                   it and which accounts lose their key; repeat to remove several
  --workspace <name>  in a monorepo, count only this workspace package (and what it
                   pulls in) instead of all of them; repeat for several
  --diff <before>  compare with an earlier lockfile (file or git:<rev>), e.g. --diff git:HEAD
  --add <package>  before you install it: what \`npm install <package>\` would add,
                   resolved with --package-lock-only --ignore-scripts (nothing runs, nothing
                   changes in your folder); repeat for several packages
  --replace <old=new>  what replacing a dependency would change: npm uninstall old, then
                   npm install new (lockfile only); old= with nothing after the = means
                   "use what Node has built in" (fetch instead of axios); repeat for several
  --max-new-accounts <n>  with --diff or --add: exit with code 1 if more than n accounts are added
  --max-new-reach <n>     with --diff or --add: exit with code 1 if a new account could put
                          its code into more than n packages
  --max-flagged-releases <n>  with --diff: exit with code 1 if more than n of the new versions
                          were released in an unusual way (the release guard: a build record
                          gone, an account new to the package, a key or a package silent for
                          two years, all release lines at once, a new install script, a
                          dependency less than 30 days old). Counts only versions released in
                          the last --flag-age days
  --flag-age <days>       the release guard counts and details flags on versions younger than
                          this (default 7: attacks are found and removed within hours to days;
                          older flags are listed in one line each). 0 counts every flag
  --offline        no network: read who can publish each package (maintainers.json), how each
                   version was published (releases.json) and the release history (history.json)
                   from the lockfile's folder, as the bundled examples in public/examples carry
  --no-history     skip the release history (sleeping keys, the release guard); it needs
                   one larger npm request per package
  --json           print the answers as JSON
  --policy <dir>   write renovate.json, the release-age setting and ci-steps.yml: slower updates for the
                   dependencies that bring wide-reaching or lone accounts, the CI rule
  --mcp            serve the graph to a coding agent over MCP (stdio), with a
                   trust_diff_install tool to call before \`npm install\`
  -h, --help       show this help

Examples:
  keyholders package-lock.json
  keyholders louislam/uptime-kuma
  keyholders package-lock.json --diff git:origin/main --max-new-accounts 0
  keyholders package-lock.json --add left-pad --max-new-accounts 0`;

interface Options { target?: string; out?: string; store: boolean; dev: boolean; workspaces: string[]; takeover: string[]; why: string[]; without: string[]; diff?: string; add: string[]; replace: Array<{ from: string; to: string }>; maxNew?: number; maxReach?: number; maxFlagged?: number; flagAge: number; history: boolean; offline: boolean; json: boolean; mcp: boolean; policy?: string }

function parseArgs(argv: string[]): Options {
  const o: Options = { store: true, dev: false, workspaces: [], takeover: [], why: [], without: [], add: [], replace: [], json: false, mcp: false, history: true, offline: false, flagAge: 7 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) fail(`${a} needs a value`);
      return v;
    };
    if (a === "-h" || a === "--help") { console.log(HELP); process.exit(0); }
    else if (a === "--out") o.out = value();
    else if (a === "--no-store") o.store = false;
    else if (a === "--dev") o.dev = true;
    else if (a === "--workspace") o.workspaces.push(value());
    else if (a === "--takeover") o.takeover.push(value());
    else if (a === "--why") o.why.push(value());
    else if (a === "--without") o.without.push(value());
    else if (a === "--diff") o.diff = value();
    else if (a === "--add") o.add.push(value());
    else if (a === "--replace") {
      const [from, to = ""] = value().split("=");
      if (!from) fail("--replace needs old=new, or old= for something Node has built in");
      o.replace.push({ from, to });
    }
    else if (a === "--max-new-accounts") o.maxNew = Number(value());
    else if (a === "--max-new-reach") o.maxReach = Number(value());
    else if (a === "--max-flagged-releases") o.maxFlagged = Number(value());
    else if (a === "--flag-age") o.flagAge = Number(value());
    else if (a === "--no-history") o.history = false;
    else if (a === "--offline") o.offline = true;
    else if (a === "--json") o.json = true;
    else if (a === "--mcp") o.mcp = true;
    else if (a === "--policy") o.policy = value();
    else if (a.startsWith("-")) fail(`unknown option ${a}`);
    else if (!o.target) o.target = a;
    else fail(`unexpected argument ${a}`);
  }
  if (!o.target) { console.log(HELP); process.exit(2); }
  if (o.maxNew !== undefined && (!Number.isInteger(o.maxNew) || o.maxNew < 0)) fail("--max-new-accounts needs a whole number");
  if (o.maxReach !== undefined && (!Number.isInteger(o.maxReach) || o.maxReach < 0)) fail("--max-new-reach needs a whole number");
  if (o.maxFlagged !== undefined && (!Number.isInteger(o.maxFlagged) || o.maxFlagged < 0)) fail("--max-flagged-releases needs a whole number");
  if (!Number.isInteger(o.flagAge) || o.flagAge < 0) fail("--flag-age needs a whole number of days");
  if ((o.add.length || o.replace.length) && o.diff) fail("use --add or --replace, or --diff, not both");
  if ((o.add.length || o.replace.length) && !o.out) o.store = false; // a what-if: no store unless asked for
  return o;
}

function fail(message: string): never {
  console.error(`keyholders: ${message}`);
  process.exit(2);
}

const log = (s: string) => process.stderr.write(s + "\n");
const n = (x: number) => x.toLocaleString("en");

// The files under a folder, for Yarn 1 workspace globs (node_modules and
// dot-folders skipped, five levels deep).
function filesUnder(root: string, dir = "", depth = 0): string[] {
  if (depth > 5) return [];
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const p = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return e.name === "node_modules" || e.name.startsWith(".") ? [] : filesUnder(root, p, depth + 1);
    return e.isFile() ? [p] : [];
  });
}

// A lockfile from a path, a git revision (git:<rev>[:<path>]) or GitHub. A
// yarn.lock comes with the package.json files it needs (see core/yarn.ts).
async function readLockfile(target: string, sameAs?: string): Promise<{ text: string; label: string; manifests?: Manifests; graph?: DependencyGraph; workspace?: string }> {
  const git = target.match(/^git:([^:]+)(?::(.+))?$/);
  if (git) {
    // Default: the same lockfile as the one being checked (pnpm-lock.yaml, yarn.lock or package-lock.json).
    const path = git[2] ?? (sameAs && existsSync(sameAs) ? relative(process.cwd(), resolve(sameAs)) : "package-lock.json");
    const show = (p: string) => execFileSync("git", ["show", `${git[1]}:./${p}`], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "ignore"] });
    let text: string;
    try {
      text = show(path);
    } catch {
      fail(`could not read ${path} at git revision ${git[1]}`);
    }
    if (!looksLikeYarn(text)) return { text, label: `${path} at ${git[1]}` };
    const dir = dirname(path) === "." ? "" : dirname(path) + "/";
    const manifests = await collectManifests(
      text,
      async (p) => { try { return show(dir + p); } catch { return undefined; } },
      async () => execFileSync("git", ["ls-tree", "-r", "--name-only", git[1], "--", dir || "."], { encoding: "utf8", maxBuffer: 64 << 20 })
        .split("\n").filter((p) => p.startsWith(dir)).map((p) => p.slice(dir.length)),
    );
    return { text, label: `${path} at ${git[1]}`, manifests };
  }
  if (existsSync(target)) {
    const text = readFileSync(target, "utf8");
    if (!looksLikeYarn(text)) return { text, label: target };
    const dir = dirname(resolve(target));
    const manifests = await collectManifests(
      text,
      async (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), "utf8") : undefined),
      async () => filesUnder(dir),
    );
    return { text, label: target, manifests };
  }
  const t = parseRepoInput(target);
  if (t) {
    log(`Fetching the lockfile of ${target} from GitHub…`);
    try {
      const got = await fetchRepoLockfile(target);
      return { text: got.text, label: got.label, manifests: got.manifests, workspace: got.workspace };
    } catch (e) {
      // A library or a project without a lockfile: resolve its package.json.
      if (!(e instanceof Error) || !/commits no lockfile/.test(e.message)) throw e;
      const url = `https://raw.githubusercontent.com/${t.owner}/${t.repo}/${t.ref}/${t.dir ? t.dir + "/" : ""}package.json`;
      log(`No lockfile in ${target}: resolving its package.json from npm the way a fresh install would…`);
      const graph = await resolveManifest(await (await fetch(url)).json());
      return { text: "", label: `${target} (package.json, resolved)`, graph };
    }
  }
  if (NPM_NAME.test(target)) {
    const at = target.lastIndexOf("@");
    const [name, range] = at > 0 ? [target.slice(0, at), target.slice(at + 1)] : [target, "latest"];
    log(`Resolving what npm install ${target} brings, the way a fresh install picks versions…`);
    const graph = await resolveManifest({ name: `npm-install-${name.replace(/[@/]/g, "-").replace(/^-+/, "")}`, dependencies: { [name]: range } });
    return { text: "", label: `npm install ${target}`, graph };
  }
  fail(`${target}: no such file, not a GitHub repository, and not an npm package name`);
}

// One npm answer per package name, shared by both lockfiles of a diff.
const known = new Map<string, Publishers>();
let snapshot: { maintainers: Maintainers; releases: Releases; history?: { asOf: string; names: ReturnType<typeof historyFromLogs> } } | undefined;
async function maintainersFor(graph: DependencyGraph): Promise<Maintainers> {
  if (snapshot) return Object.fromEntries(graph.packages.filter((p) => snapshot!.maintainers[p.key]).map((p) => [p.key, snapshot!.maintainers[p.key]]));
  let shown = 0;
  return fetchMaintainers(graph.packages, {
    source: "collaborators", // exact write access today; Node is not limited by CORS
    cache: { get: (k) => known.get(k), set: (k, v) => void known.set(k, v) },
    onProgress: (p: FetchProgress) => {
      if (p.done !== shown && (p.done - shown >= 200 || p.done === p.total)) { shown = p.done; log(`  npm: ${n(p.done)} of ${count(p.total, "package")}`); }
    },
  });
}

function memoryDb(graph: DependencyGraph, maintainers: Maintainers): GraphDb {
  const g = new GraphDb(openNativeStore(":memory:"));
  g.load(graph, maintainers);
  return g;
}

async function main() {
  if (process.argv[2] === "org") return runOrg(process.argv.slice(3));
  const o = parseArgs(process.argv.slice(2));
  let { text, label, manifests, graph: resolved, workspace: linkedFolder } = await readLockfile(o.target!);
  if (o.add.length || o.replace.length) {
    if (!existsSync(o.target!)) fail("--add and --replace need a package-lock.json file");
    const own = readFileSync(o.target!, "utf8");
    if (looksLikePnpm(own)) fail("--add resolves with npm and needs a package-lock.json. For pnpm: run `pnpm add --lockfile-only <package>` in a copy, then compare with --diff.");
    if (looksLikeYarn(own)) fail("--add resolves with npm and needs a package-lock.json. For Yarn: run `yarn add <package> --mode=update-lockfile` (Yarn 2+) in a copy, then compare with --diff.");
    o.diff = o.target;
    const add = [...o.add, ...o.replace.map((r) => r.to).filter(Boolean)];
    const remove = o.replace.map((r) => r.from);
    const what = [...remove.map((r) => `npm uninstall ${r}`), ...(add.length ? [`npm install ${add.join(" ")}`] : [])].join(", then ");
    log(`Resolving ${what} (lockfile only, no scripts)…`);
    text = lockfileAfterChange(o.target!, { add, remove });
    label = `${label} after ${what}`;
  }
  const repo = existsSync(o.target!) ? null : parseRepoInput(o.target!);
  const nameHint = existsSync(o.target!) ? basename(resolve(o.target!, "..")) : repo ? (repo.dir.split("/").pop() || repo.repo) : o.target!.replace(/[#?].*$/, "").split("/").pop();
  const parsed = forPlatform(resolved ?? parseLockfile(text, nameHint, manifests), DEFAULT_PLATFORM);
  if (parsed.note) log(`Note: ${parsed.note}`);
  // Monorepos: all workspaces count unless --workspace picks some.
  const wsAll = parsed.packages.filter((p) => p.workspace && parsed.edges.some(([a, b, , k]) => a === ROOT_KEY && b === p.key && k === "workspace"));
  // A link to a folder of the monorepo counts that workspace, as --workspace would.
  const linked = linkedFolder && !o.workspaces.length ? workspaceAt(parsed, linkedFolder) : undefined;
  if (linked) o.workspaces.push(linked.name);
  const wsKeys = o.workspaces.map((w) => {
    const hit = wsAll.find((p) => p.name === w);
    if (!hit) fail(`no workspace named ${w}. This project has: ${wsAll.map((p) => p.name).sort().join(", ") || "none"}`);
    return hit.key;
  });
  const focus = (g: DependencyGraph) => (wsKeys.length ? focusWorkspaces(g, wsKeys) : g);
  const full = focus(parsed);
  const counting = wsKeys.length
    ? `counting the workspace${wsKeys.length > 1 ? "s" : ""} ${o.workspaces.join(", ")} (of ${wsAll.length})`
    : wsAll.length > 1 ? `counting all ${wsAll.length} workspaces; pick with --workspace <name>` : "";
  if (counting) log(`Monorepo: ${counting}.`);
  const scoped = o.dev ? full : productionOnly(full);
  const where = o.dev ? "counting dev tools" : "in production";

  if (o.offline) {
    const dir = existsSync(o.target ?? "") ? dirname(resolve(o.target!)) : "";
    const read = (f: string) => (dir && existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), "utf8")) : undefined);
    const m = read("maintainers.json");
    if (!m) fail("--offline needs a lockfile on disk with a maintainers.json next to it (see public/examples)");
    snapshot = { maintainers: m, releases: read("releases.json") ?? {}, history: read("history.json") };
    log(`Offline: accounts${snapshot.history ? ", release history" : ""} and publish facts from the snapshot in ${basename(dir)}/.`);
  } else log(`Asking npm who can publish each of ${count(full.packages.length - 1, "package")}…`);
  const maintainers = await maintainersFor(full);
  if (o.mcp) {
    if (!existsSync(o.target!)) fail("--mcp needs a package-lock.json file");
    // read_cypher runs in a child process over a read-only copy of the graph,
    // so a runaway query can be stopped without stopping the server.
    const dir = mkdtempSync(join(tmpdir(), "keyholders-mcp-"));
    const file = join(dir, "graph.rl");
    const store = openNativeStore(file);
    const db = new GraphDb(store);
    db.load(full, maintainers);
    // With a snapshot next to the lockfile, read_cypher sees the same model as
    // the .rl the CLI writes: who uploaded each version, and the release history.
    if (snapshot) db.addReleases(snapshot.releases);
    if (o.history && snapshot?.history) addHistory(db, snapshot.history);
    store.checkpoint();
    const queries = new GuardedQueries(file);
    const cleanup = () => { queries.close(); rmSync(dir, { recursive: true, force: true }); };
    process.on("exit", cleanup);
    for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(0));
    serveMcp({ lockfile: o.target!, graph: full, db, maintainers, maintainersFor, queries, tx: store, history: o.history ? snapshot?.history : undefined });
    log("Serving MCP on stdio: get_schema, read_cypher, trust_diff_install, check_release, sleeping_keys, simulate_takeover, fix_plan, chokepoints, account_routes, without_packages.");
    return;
  }
  const g = memoryDb(scoped, maintainers);
  // A what-if install only needs the accounts; publish facts are for the full report.
  if (!o.add.length && !o.replace.length && !snapshot) log("Asking npm how each installed version was published…");
  const releases = o.add.length || o.replace.length ? {} : snapshot ? snapshot.releases : await fetchReleases(full.packages);
  g.addReleases(releases);
  // The release history of every package: who released it, first and last.
  // Not for a what-if install (only the accounts matter there).
  const historyWanted = o.history && !o.add.length && !o.replace.length && !snapshot;
  const asOf = snapshot?.history?.asOf ?? new Date().toISOString();
  let logs: Record<string, VersionLog> = {};
  if (historyWanted) {
    const names = [...new Set(full.packages.filter((p) => onRegistry(p) && p.version).map((p) => p.name))];
    log(`Reading the release history of ${count(names.length, "package")} (--no-history skips it)…`);
    logs = await fetchLogs(names);
  }
  const history = historyWanted ? { asOf, names: historyFromLogs(logs) } : o.history ? snapshot?.history : undefined;
  if (history) addHistory(g, history);
  const keys: { activity: KeyActivity; sleeping: SleepingKey[]; unattended: Unattended[]; silent: { summary: SilentSummary; top: SilentKey[] } } | undefined = history
    ? { activity: keyActivity(g, asOf), sleeping: sleepingKeys(g, 8), unattended: unattended(g, asOf, 5), silent: silentKeys(g, asOf, 5) }
    : undefined;

  const stats = g.stats();
  const people = g.rankPeople(5);
  const trust = g.trustByDirect(50);
  const fix = fixPlan(g);
  const scripts = installScripts(g);
  // Path questions (src/core/routes.ts): the narrowest points, and what was asked for by flag.
  const narrow = o.add.length || o.replace.length ? [] : chokepoints(g, 12);
  const routes = o.why.map((account) => accountRoutes(g, account) ?? { person: account, packages: [], shortest: [], groups: [], through: [], gatekeepers: [] });
  const removal = o.without.length ? { asked: o.without, ...without(g, o.without) } : undefined;
  // In CI the command is the pinned npx URL from docs/cli.md, set once as KEYHOLDERS.
  const pol = makePolicy(g, { cli: '"$KEYHOLDERS"', unattended: history ? unattended(g, asOf, 1000) : [], manager: full.manager });
  const pm = advice(full.manager);
  // The files --policy writes, named after where each goes.
  const policyFiles = [
    "renovate.json",
    ...(pol.files.age ? [pol.files.age.file.replace(/^\./, "")] : []),
    "ci-steps.yml",
    ...(pol.files.pins ? ["pins.txt"] : []),
    ...(pol.files.scripts ? ["install-scripts.txt"] : []),
  ];
  if (o.policy) {
    mkdirSync(o.policy, { recursive: true });
    writeFileSync(join(o.policy, "renovate.json"), pol.files.renovate + "\n");
    if (pol.files.age) writeFileSync(join(o.policy, pol.files.age.file.replace(/^\./, "")), pol.files.age.text + "\n");
    if (pol.files.pins) writeFileSync(join(o.policy, "pins.txt"), `# goes into ${pol.files.pins.file}\n${pol.files.pins.text}\n`);
    if (pol.files.scripts) writeFileSync(join(o.policy, "install-scripts.txt"), pol.files.scripts + "\n");
    writeFileSync(join(o.policy, "ci-steps.yml"), "# env: KEYHOLDERS: the pinned npx URL from docs/cli.md\n" + pol.files.ci + "\n");
  }
  const single = g.singlePublisher(5);
  const publishing = g.publishing();
  const uploaders = g.rankUploaders(5);
  const direct = directDependencies(scoped, o.dev).size;

  let diff: TrustDiff | undefined;
  let guard: GuardResult | undefined;
  if (o.diff) {
    const before = await readLockfile(o.diff, o.target);
    const bFull = focus(forPlatform(parseLockfile(before.text, nameHint, before.manifests), DEFAULT_PLATFORM));
    const bScoped = o.dev ? bFull : productionOnly(bFull);
    log(`Comparing with ${before.label}…`);
    const both = new GraphDb(openNativeStore(":memory:"));
    loadDiff(both, bScoped, scoped, await maintainersFor(bFull), maintainers);
    diff = trustDiff(both);
    // The release guard: every version that is new in this update, checked
    // against its package's own history.
    if (o.history && !snapshot) {
      const was = new Set(bFull.packages.map((p) => p.key));
      const fresh = scoped.packages.filter((p) => !was.has(p.key) && onRegistry(p) && p.version && !p.workspace);
      // In Relate (src/core/guard.ts), on a database with this project's graph,
      // so each flag says how many packages in the project run the release.
      const r = await guardUpdate(new GraphDb(openNativeStore(":memory:")), scoped, fresh, logs);
      const now = Date.now();
      guard = {
        checked: r.checked,
        flagAge: o.flagAge,
        flagged: r.flagged.map((f) => {
          const ageDays = f.at ? Math.floor((now - Date.parse(f.at)) / 86_400_000) : null;
          return { ...f, reasons: reasons(f), ageDays, recent: !o.flagAge || ageDays === null || ageDays < o.flagAge };
        }),
      };
    }
  }

  let storeFile: string | undefined;
  let takeover: Takeover | undefined;
  if (o.store || o.takeover.length) {
    if (o.store) {
      storeFile = resolve(o.out ?? `${full.projectName.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "") || "keyholders"}.rl`);
      for (const f of [storeFile, storeFile + "-wal", storeFile + ".lock"]) if (existsSync(f)) rmSync(f);
    }
    const store = openNativeStore(storeFile ?? ":memory:");
    const sg = new GraphDb(store);
    sg.load(full, maintainers); // the whole lockfile; Package.dev tells production from dev tools
    sg.addReleases(releases);
    if (history) addHistory(sg, history);
    store.checkpoint();
    // On the written store itself, so "unchanged" is about the file you get.
    if (o.takeover.length) takeover = simulateTakeover(sg, store, o.takeover);
  }

  if (o.replace.length && diff && !o.json) {
    console.log(["", `Keyholders: what replacing ${o.replace.map((r) => `${r.from} with ${r.to || "what Node has built in"}`).join(", ")} would change for ${full.projectName} (${where})`, ...formatDiff(diff)].join("\n"));
  } else if (o.add.length && diff && !o.json) {
    console.log(["", `Keyholders: what npm install ${o.add.join(" ")} would change for ${full.projectName} (${where})`, ...formatDiff(diff)].join("\n"));
  } else if (o.json) {
    console.log(JSON.stringify({ project: full.projectName, source: label, scope: o.dev ? "all" : "production", workspaces: wsKeys.length ? o.workspaces : wsAll.map((p) => p.name), stats, people, trust, fix, policy: pol, chokepoints: narrow, routes, without: removal, installScripts: scripts, single, publishing, uploaders, keys, diff, releaseGuard: guard, takeover, store: storeFile && basename(storeFile) }, null, 2));
  } else {
    const top = people[0];
    const lines = [
      "",
      `Keyholders: ${full.projectName} (${label})${counting ? `, ${counting.replace(/; pick.*/, "")}` : ""}`,
      `${count(stats.packages, "package")} ${where}, ${count(stats.people, "npm account")} can publish ${noun(stats.packages, "it", "one of them")}.`,
      ...(stats.bundled
        ? [`${n(stats.bundled)} of the packages ship inside another package (bundled); only that package's accounts can change them, so their own accounts are not counted.`]
        : []),
      // A project with no runtime dependencies (Hono, say): say why the count is 0.
      ...(!o.dev && stats.packages === 0 && full.packages.length > 1
        ? [`Nothing from npm runs in production: every one of the ${count(full.packages.filter((p) => !p.workspace && p.key !== ROOT_KEY).length, "package")} in the lockfile is a dev tool. --dev counts them.`]
        : []),
      "",
    ];
    if (top) {
      lines.push(`If one account were taken over: ${top.person} can publish code that ${top.reach} of ${count(stats.packages, "package")} run (${Math.round(top.share * 100)}%)${direct > 1 ? `, through ${top.direct} of your ${direct} direct dependencies` : ""}.`);
      lines.push("", "Accounts with the widest reach:");
      const world = smallWorld();
      for (const p of people) {
        const w = world?.accounts[p.person];
        lines.push(`  ${p.person.padEnd(22)} reach ${String(p.reach).padStart(4)} (${String(Math.round(p.share * 100)).padStart(2)}%), can publish ${p.packages} installed ${p.packages === 1 ? "version" : "versions"}${w ? `; across npm: ${n(w[0])} of ${n(world!.highImpact)} high-impact packages` : ""}`);
      }
    }
    // One direct dependency (npm install <name>): "drop it" is not advice.
    if (direct > 1 && pol.slow.length) {
      lines.push("", `First, a policy to commit: updates of ${pol.slow.length} of your ${pol.direct} direct ${noun(pol.direct, "dependency", "dependencies")} wait ${count(pol.days.slow, "day")} instead of ${pol.days.all}`,
        `(they bring in ${pol.wide.slice(0, 3).join(", ")}${pol.wide.length > 3 ? ` or ${pol.wide.length - 3} other wide-reaching ${pol.wide.length - 3 === 1 ? "account" : "accounts"}` : ""}, or one account alone can publish them):`,
        `  ${pol.slow.map((x) => x.name).join(", ")}`,
        o.policy ? `  Wrote ${policyFiles.join(", ")} to ${o.policy}/.` : `  --policy <folder> writes renovate.json${pol.files.age ? `, the ${pol.files.age.file} setting` : ""} and the CI steps for it.`);
    }
    if (pol.frozen.length) {
      lines.push("", `Pin what nobody tends: ${pol.frozen.length} ${pol.frozen.length === 1 ? "package has" : "packages have"} had no release in two years, and every account that can publish ${pol.frozen.length === 1 ? "it" : "them"} is asleep (the coa and rc pattern).`,
        `An exact version in ${pm.pin} means a woken key's next release only comes in when someone changes it:`,
        `  ${pol.frozen.slice(0, 12).map((f) => `${f.name}@${f.version}`).join(", ")}${pol.frozen.length > 12 ? ` and ${pol.frozen.length - 12} more` : ""}`,
        o.policy ? `  Wrote pins.txt (and a renovate rule that asks for approval) to ${o.policy}/.` : `  --policy <folder> writes the ${pol.files.pins?.file ?? "overrides"} block and a renovate rule that asks for approval.`);
    }
    if (direct > 1) lines.push("", ...formatFix(fix, where));
    if (scripts.known && scripts.packages.length) {
      const names = [...new Set(scripts.packages.map((p) => p.name))];
      lines.push("", `Code that runs at ${pm.name === "npm" ? "npm install" : "install"}: ${names.length} ${names.length === 1 ? "package has an install script" : "packages have install scripts"} ${where}, and ${scripts.accounts.length} ${scripts.accounts.length === 1 ? "account" : "accounts"} can publish ${names.length === 1 ? "it" : "them"}:`);
      for (const p of scripts.packages) lines.push(`  ${`${p.name}@${p.version}`.padEnd(30)} ${p.accounts.join(", ") || "no account known"}${p.chain.length > 1 ? `  (through ${p.chain.slice(0, -1).join(" -> ")})` : ""}`);
      lines.push(`Allow only these (${pm.name}):`, ...pm.scripts(scripts.packages).split("\n").map((l) => `  ${l}`));
    }
    lines.push(...formatRoutes(narrow, routes, removal));
    if (single.length) {
      lines.push("", "Packages only one account can publish, by reach:");
      for (const s of single) lines.push(`  ${s.name.padEnd(30)} only ${s.account}, ${s.dependents} ${s.dependents === 1 ? "package depends" : "packages depend"} on it`);
    }
    if (publishing.checked) {
      lines.push("", `How the versions you run reached npm${stats.bundled ? ` (not counting the ${n(stats.bundled)} bundled)` : ""}: ${publishing.direct} uploaded straight from an account, ${publishing.provenance} with provenance (${publishing.trusted} through trusted publishing).`);
      if (uploaders.length) lines.push(`Accounts that uploaded the versions you run, by how many packages run those uploads: ${uploaders.map((u) => `${u.person} (${count(u.uploaded, "version")}, run by ${count(u.reach, "package")})`).join(", ")}.`);
    }
    if (keys) lines.push("", ...formatKeys(keys));
    if (diff) lines.push("", ...formatDiff(diff));
    if (guard) lines.push("", ...formatGuard(guard));
    if (storeFile) {
      const f = basename(storeFile);
      lines.push(
        "",
        `Wrote the graph to ${f} (all ${count(full.packages.length - 1, "package")}; Package.dev marks dev tools). Ask it yourself:`,
        `  relate --database ${f} --read-only "MATCH (:Person {name: '${people[0]?.person ?? ""}'})-[:MAINTAINS]->(p:Package) RETURN p.name, p.version ORDER BY p.name"`,
        "Or open it in Neo4j Browser (https://browser.neo4j.io, neo4j://127.0.0.1:7687, user relate, password in the .auth-token file it writes):",
        `  relate serve --bolt 7687 --database ${f} --read-only`,
        "Or let a coding agent ask it over MCP (read-only):",
        `  relate serve --mcp stdio --database ${f} --read-only`,
        "  MCP client config:",
        `  { "mcpServers": { "keyholders": { "command": "relate", "args": ["serve", "--mcp", "stdio", "--database", ${JSON.stringify(storeFile)}, "--read-only"] } } }`,
      );
    }
    if (takeover) lines.push("", ...formatTakeover(takeover));
    console.log(lines.join("\n"));
  }

  let refused = false;
  if (diff && o.maxNew !== undefined && diff.added.length > o.maxNew) {
    console.error(`\nkeyholders: ${diff.added.length} new ${diff.added.length === 1 ? "account" : "accounts"}, more than the allowed ${o.maxNew}.`);
    refused = true;
  }
  const wide = diff && o.maxReach !== undefined ? diff.added.filter((a) => a.reach > o.maxReach!) : [];
  if (wide.length) {
    console.error(`\nkeyholders: ${wide.map((a) => `${a.person} (reach ${a.reach})`).join(", ")} ${wide.length === 1 ? "is a new account" : "are new accounts"} with a reach over the allowed ${o.maxReach}.`);
    refused = true;
  }
  const recentFlags = guard?.flagged.filter((f) => f.recent).length ?? 0;
  if (guard && o.maxFlagged !== undefined && recentFlags > o.maxFlagged) {
    console.error(`\nkeyholders: ${recentFlags} recent new ${recentFlags === 1 ? "version was" : "versions were"} released in an unusual way, more than the allowed ${o.maxFlagged}.`);
    refused = true;
  }
  if (refused) process.exit(1);
}

const since = (iso: string | null) => (iso ? iso.slice(0, 10) : "never");

// Sleeping keys, as lines.
export function formatKeys(k: { activity: KeyActivity; sleeping: SleepingKey[]; unattended: Unattended[]; silent?: { summary: SilentSummary; top: SilentKey[] } }): string[] {
  const a = k.activity;
  if (!a.accounts) return [];
  const idle = a.asleep + a.never;
  const out = [
    `Sleeping keys: ${n(idle)} of the ${count(a.accounts, "account")} ${noun(idle, "has", "have")} not released any of these packages in two years (${n(a.asleep)}) or ever (${n(a.never)}), and can still publish them.`,
    `Code that ${noun(idle, "it", "one of them")} can publish runs in ${n(a.sleepingReach)} of ${count(a.packages, "package")}. A key nobody uses is a key nobody watches: the accounts behind coa and rc (no release for three years) were taken over in November 2021.`,
  ];
  if (k.sleeping.length) {
    out.push("Sleeping keys with the widest reach:");
    for (const s of k.sleeping) out.push(`  ${s.person.padEnd(22)} reach ${String(s.reach).padStart(4)}, can publish ${s.packages} ${s.packages === 1 ? "package" : "packages"} by name, last release here: ${since(s.last)}`);
  }
  if (k.unattended.length) {
    out.push("Packages with no release in two years whose every account is asleep too (the coa and rc pattern):");
    for (const u of k.unattended) out.push(`  ${`${u.name}@${u.version}`.padEnd(30)} last release ${since(u.last)}, ${u.dependents} ${u.dependents === 1 ? "package depends" : "packages depend"} on it; ${u.accounts.join(", ")}`);
  }
  out.push("Asleep here does not mean inactive on npm: an account may release other packages. Your lockfile is what holds a sleeping key's next release back; the release guard (--diff) flags it when one wakes up.");
  const s = k.silent?.summary;
  if (s?.pairs) {
    out.push("", `Where a stolen key would go unnoticed: of the ${n(s.pairs)} pairs of an account and a package it can publish, ${n(s.silentPairs)} would release without any history signal of the release guard`,
      `(the account released the package in the last two years, the package is in use, and it never had a build record to lose). ${count(s.accounts, "account")}, ${count(s.packages, "package")}; their code runs in ${n(s.silentReach)} of ${count(a.packages, "package")}.`,
      "For these, only a release-age delay and a careful look at each update help. Accounts with the most such reach:");
    for (const t of k.silent!.top) out.push(`  ${t.person.padEnd(22)} reach ${String(t.reach).padStart(4)}, through ${t.packages.slice(0, 4).join(", ")}${t.packages.length > 4 ? ` and ${t.packages.length - 4} more` : ""}`);
  }
  return out;
}

// The release guard, as lines.
export type GuardResult = { checked: number; flagAge: number; flagged: Array<GuardFlag & { reasons: string[]; ageDays: number | null; recent: boolean }> };
export function formatGuard(g: GuardResult): string[] {
  if (!g.checked) return ["Release guard: no new versions in this update."];
  if (!g.flagged.length) return [g.checked === 1 ? "Release guard: the one new version was released the way its package usually is." : `Release guard: all ${n(g.checked)} new versions were released the way their packages usually are.`];
  const recent = g.flagged.filter((f) => f.recent);
  const older = g.flagged.filter((f) => !f.recent);
  const out = [recent.length
    ? `Release guard: ${n(recent.length)} of ${count(g.checked, "new version")} ${g.flagAge ? `released in the last ${count(g.flagAge, "day")} ` : ""}${noun(recent.length, "was", "were")} released in an unusual way. Facts, not a verdict; look before you merge:`
    : `Release guard: ${count(g.checked, "new version")}; none of those released in the last ${count(g.flagAge, "day")} was released in an unusual way.`];
  for (const c of recent) {
    const reach = c.reach ? `, runs in ${n(c.reach)} ${c.reach === 1 ? "package" : "packages"} of the project` : "";
    out.push(`  ${c.name}@${c.version}${c.by ? ` (uploaded by ${c.by}, ${since(c.at ?? null)}${reach})` : reach ? ` (${reach.slice(2)})` : ""}: ${c.signals.map((s) => GUARD_TEXT[s]).join("; ")}`);
    for (const r of c.reasons) out.push(`    ${r}`);
  }
  if (older.length) {
    out.push(`Flags on versions that have been on npm for ${count(g.flagAge, "day")} or more (an attack is usually found by then; --flag-age 0 counts them):`);
    for (const c of older) out.push(`  ${c.name}@${c.version} (${c.ageDays === null ? "age unknown" : count(c.ageDays, "day")}): ${c.signals.join(", ")}`);
  }
  return out;
}

// The path answers from src/core/routes.ts, as lines.
export function formatRoutes(narrow: Chokepoint[], routes: AccountRoutes[], removal?: Without & { asked: string[] }): string[] {
  const out: string[] = [];
  const chain = (c: string[]) => c.map((k) => (k === ROOT_KEY ? "project" : k)).join(" > ");
  const deep = narrow.filter((c) => !c.direct && c.accounts.length >= 2).slice(0, 4);
  if (deep.length) {
    out.push("", "Narrow points below your direct dependencies (every chain to these accounts runs through the one package;", "an `overrides` entry in package.json can pin or replace it):");
    for (const c of deep) out.push(`  ${c.key.padEnd(34)} ${String(c.accounts.length).padStart(3)} ${noun(c.accounts.length, "account")}${c.packages > 1 ? `, and ${c.packages - 1} more ${c.packages === 2 ? "package" : "packages"} hang on it` : ""}`);
  }
  for (const r of routes) {
    out.push("");
    if (!r.packages.length) { out.push(`${r.person}: can publish none of the installed packages.`); continue; }
    out.push(`${r.person} can publish ${r.packages.length} installed ${r.packages.length === 1 ? "package" : "packages"}. Shortest chain: ${chain(r.shortest)}.`);
    if (r.groups.length) out.push(`  Chains to that package: ${r.groups.map((g) => `${g.chains} of ${g.links} ${g.links === 1 ? "link" : "links"}`).join(", ")}.`);
    out.push(`  Comes in through ${r.through.length} direct ${r.through.length === 1 ? "dependency" : "dependencies"}:`);
    for (const t of r.through.slice(0, 12)) out.push(`    ${chain(t.chain)}`);
    if (r.through.length > 12) out.push(`    and ${r.through.length - 12} more`);
    out.push(r.gatekeepers.length ? `  Hangs on: ${r.gatekeepers.join(", ")}. Without any one of these, ${r.person} is off the list.` : `  No single package to remove: ${r.person} has separate ways in.`);
  }
  if (removal) {
    const missing = removal.asked.filter((k) => !removal.removed.includes(k));
    out.push("", `Without ${removal.removed.join(", ") || "(nothing)"}: ${removal.packages.length} more ${removal.packages.length === 1 ? "package goes" : "packages go"} with it, ${removal.accounts.length} ${removal.accounts.length === 1 ? "account loses its key" : "accounts lose their key"}; ${count(removal.left.packages, "package")} and ${count(removal.left.accounts, "account")} are left.`);
    if (removal.accounts.length) out.push(`  Off the list: ${removal.accounts.slice(0, 30).join(", ")}${removal.accounts.length > 30 ? `, and ${removal.accounts.length - 30} more` : ""}.`);
    if (missing.length) out.push(`  Not installed (use name@version as in the lockfile): ${missing.join(", ")}.`);
  }
  return out;
}

// The fix plan from src/core/fixes.ts, as lines.
// docs/small-world.md: each account's reach across npm's high-impact packages.
type SmallWorld = { highImpact: number; accounts: Record<string, [number, number]> };
let world: SmallWorld | null | undefined;
function smallWorld(): SmallWorld | null {
  if (world === undefined) {
    try { world = JSON.parse(readFileSync(new URL("../../public/small-world-reach.json", import.meta.url), "utf8")) as SmallWorld; } catch { world = null; }
  }
  return world;
}

export function formatFix(f: FixPlan, where = "in production"): string[] {
  if (!f.steps.length) return ["No direct dependency brings more than one account that nothing else brings: locking versions helps more than dropping packages."];
  const out = ["The changes that cut the most accounts (each step recounted by Relate):"];
  f.steps.forEach((s, i) => {
    const before = i ? f.steps[i - 1].accountsAfter : f.accountsBefore;
    out.push(`  ${i + 1}. replace or drop ${s.name}: ${s.removes.length} fewer ${s.removes.length === 1 ? "account" : "accounts"} ${where} (${before} -> ${s.accountsAfter})`);
    const alt = ALTERNATIVES[s.name];
    if (alt) out.push(`     measure a lead: --replace ${s.name}=${alt.to}  (${alt.to || "nothing"}: ${alt.why})`);
  });
  const last = f.steps.at(-1)!;
  out.push(`  ${f.accountsBefore} -> ${count(last.accountsAfter, "account")} (${Math.round((100 * (f.accountsBefore - last.accountsAfter)) / Math.max(1, f.accountsBefore))}% fewer), if a replacement brings no new accounts.`);
  if (f.naive) out.push(`  For comparison, dropping the ${f.naive.names.length} that bring the most accounts (${f.naive.names.join(", ")}) would leave ${f.naive.accountsAfter}.`);
  const s = f.stubborn[0];
  if (s && s.through > 1) out.push(`  No small change removes ${s.account}: it comes in through ${s.through} of your ${s.of} direct dependencies.`);
  return out;
}

export function formatTakeover(t: Takeover): string[] {
  const who = t.accounts.join(" and ") || t.unknown.join(" and ");
  const out = [`Takeover of ${who}, simulated in a Relate transaction and rolled back:`];
  if (t.unknown.length) out.push(`  ${t.unknown.join(", ")} can publish none of your packages.`);
  if (!t.releases.length) return [...out, "  Nothing to simulate."];
  const p = t.production;
  out.push(
    `  The attacker publishes ${count(t.releases.length, "new patch release")}, one for each release line of the ${count(new Set(t.releases.map((r) => r.name)).size, "package")} you have that ${t.accounts.length > 1 ? "these accounts" : "the account"} can publish. With your lockfile and \`npm ci\`, ${t.locked ? count(t.locked, "request") : "none of them"} would be installed.`,
    `  A fresh install or an update would take ${n(p.replaced)} of them into production, and ${n(p.dependents)} more production packages depend on those` +
      (p.direct.length ? `, through ${p.direct.length} of your direct dependencies: ${p.direct.join(", ")}.` : "."),
    t.installTime > p.replaced
      ? `  Counting dev tools, a fresh install would take ${n(t.installTime)} of the new releases (${n(t.installTime - p.replaced)} more than production) onto developer machines and CI, where they could run at install time if the attacker adds an install script.`
      : `  Dev tools add none. On developer machines and in CI, the same releases could run at install time if the attacker adds an install script.`,
  );
  if (p.chains.length) out.push("  Shortest chains:", ...p.chains.map((c) => `    ${c.join(" -> ")}`));
  const same = t.before.nodes === t.after.nodes && t.before.relationships === t.after.relationships;
  out.push(`  ${same ? "Nothing was kept" : "WARNING: the store changed"}: ${count(t.before.nodes, "node")} and ${count(t.before.relationships, "relationship")} before, ${n(t.after.nodes)} and ${n(t.after.relationships)} after the rollback.`);
  return out;
}

export function formatDiff(d: TrustDiff): string[] {
  const out = [`Trust diff: ${d.before.people} -> ${count(d.after.people, "account")} (${d.added.length} added, ${d.removed.length} gone), ${d.before.packages} -> ${count(d.after.packages, "package")}.`];
  if (d.added.length) {
    out.push("New accounts that can publish code you run:");
    for (const a of d.added) {
      out.push(`  + ${a.person.padEnd(22)} can publish ${a.packages.slice(0, 3).join(", ")}${a.packages.length > 3 ? ` and ${a.packages.length - 3} more` : ""}; reach ${a.reach}`);
      if (a.chain.length > 1) out.push(`    comes in through ${a.chain.join(" -> ")}`);
    }
  }
  if (d.removed.length) out.push(`Gone: ${d.removed.join(", ")}.`);
  if (d.newSingle.length) out.push(`New packages only one account can publish: ${d.newSingle.map((s) => `${s.name} (${s.account})`).join(", ")}.`);
  if (!d.added.length && !d.removed.length) out.push(`No account was added or removed. ${sameAccounts(d.packages)}`);
  return out;
}

// Many projects in one graph (src/core/org.ts).
async function runOrg(argv: string[]) {
  const offline = argv.includes("--offline");
  const json = argv.includes("--json");
  const outAt = argv.indexOf("--out");
  const outFile = outAt >= 0 ? argv[outAt + 1] : undefined;
  if (outAt >= 0 && !outFile?.endsWith(".rl")) fail("--out needs a file name ending in .rl");
  const files = argv.filter((a, i) => !a.startsWith("--") && (outAt < 0 || i !== outAt + 1));
  if (files.length < 2) fail("org needs at least two lockfiles");
  const projects: OrgProject[] = [];
  for (const file of files) {
    if (!existsSync(file)) fail(`no such file: ${file}`);
    const dir = dirname(resolve(file));
    const read = (f: string) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), "utf8")) : undefined);
    // The bundled examples carry their yarn package.json files as manifests.json.
    const saved = read("manifests.json");
    const { text, manifests } = saved ? { text: readFileSync(file, "utf8"), manifests: saved } : await readLockfile(file);
    const graph = productionOnly(forPlatform(parseLockfile(text, basename(dir), manifests), DEFAULT_PLATFORM));
    let maintainers: Maintainers;
    let history: OrgProject["history"];
    if (offline) {
      maintainers = read("maintainers.json");
      if (!maintainers) fail(`--offline needs a maintainers.json next to ${file}`);
      history = read("history.json");
    } else {
      log(`${basename(dir)}: asking npm who can publish ${count(graph.packages.length - 1, "package")}…`);
      maintainers = await maintainersFor(graph);
    }
    projects.push({ name: basename(dir), graph, maintainers, history });
  }
  if (!offline) {
    const names = [...new Set(projects.flatMap((p) => p.graph.packages.filter((k) => onRegistry(k) && k.version).map((k) => k.name)))];
    log(`Reading the release history of ${count(names.length, "package")}…`);
    const h = { asOf: new Date().toISOString(), names: historyFromLogs(await fetchLogs(names)) };
    for (const p of projects) p.history = h;
  }
  if (outFile && existsSync(outFile)) rmSync(outFile);
  const store = openNativeStore(outFile ?? ":memory:");
  const g = new GraphDb(store);
  const t0 = performance.now();
  loadOrg(g, projects);
  if (outFile) { store.checkpoint(); log(`Wrote the graph to ${outFile}: open it with the relate CLI or relate serve.`); }
  const t1 = performance.now();
  const r = orgReport(g, 10);
  const t2 = performance.now();
  if (json) { console.log(JSON.stringify({ ...r, ms: { load: Math.round(t1 - t0), queries: Math.round(t2 - t1) } }, null, 2)); return; }
  const s = r.summary;
  const out = [
    `${count(s.projects, "project")} in one Relate graph: ${count(s.names, "production package")} (${count(s.packages, "version")}), ${count(s.accounts, "npm account")} can publish ${noun(s.names, "it", "one of them")}.`,
    `${n(r.everywhere)} ${r.everywhere === 1 ? "account" : "accounts"} can ship code into every one of the ${s.projects} projects. ${r.cover.length} ${r.cover.length === 1 ? "account reaches" : "accounts together reach"} all of them: ${r.cover.map((c) => c.person).join(", ")}.`,
    "",
    "Accounts by the number of projects they can ship code into:",
    ...r.top.map((a) => `  ${a.person.padEnd(22)} ${String(a.projects).padStart(3)} of ${count(s.projects, "project")}, through ${a.packages} ${a.packages === 1 ? "package" : "packages"} (${a.names.slice(0, 3).join(", ")}${a.names.length > 3 ? ", …" : ""})`),
    "",
    "Packages most of the projects install, and how many accounts can publish each:",
    ...r.shared.map((x) => `  ${x.name.padEnd(30)} ${String(x.projects).padStart(3)} ${noun(x.projects, "project")}, ${x.accounts} ${x.accounts === 1 ? "account" : "accounts"}`),
  ];
  if (r.sleeping) out.push("", `Sleeping keys (no release of any of these packages in two years, or never; history as of ${r.asOf!.slice(0, 10)}): ${count(r.sleeping.accounts, "account")}. Widest:`,
    ...r.sleeping.reachProjects.map((a) => `  ${a.person.padEnd(22)} ${String(a.projects).padStart(3)} ${noun(a.projects, "project")}, ${a.packages} ${a.packages === 1 ? "package" : "packages"}, ${a.state === "never" ? "never released one" : "asleep"}`));
  if (r.silent) out.push("", `Where a stolen key would go unnoticed by the release guard (recent releases, never a build record): ${count(r.silent.accounts, "account")}. Widest:`,
    ...r.silent.top.map((a) => `  ${a.person.padEnd(22)} ${String(a.projects).padStart(3)} ${noun(a.projects, "project")}, through ${a.packages.slice
(0, 3).join(", ")}${a.packages.length > 3 ? ` and ${a.packages.length - 3} more` : ""}`));
  out.push("", `Built in ${n(Math.round(t1 - t0))} ms, answered in ${n(Math.round(t2 - t1))} ms (Cypher in src/core/org.ts).`);
  console.log(out.join("\n"));
}

main().catch((e) => fail((e as Error).message));
