import { day } from "./core/day";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { advice, type Manager } from "./core/manager";
import { DEFAULT_PLATFORM, directDependencies, focusWorkspaces, forPlatform, onRegistry, parseLockfile, productionOnly, ROOT_KEY, workspaceAt, type DependencyGraph } from "./core/lockfile";
import { fetchMaintainers, fetchReleases, type FetchProgress, type Publishers, type Releases } from "./core/npmMeta";
import { fetchRepoLockfile, parseRepoInput, repoLabel } from "./core/github";
import { resolveManifest } from "./core/resolve";

// An npm package name, optionally with a version or range: express, @scope/pkg@^2.
const NPM_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@[A-Za-z0-9.^~<>=|*+ -]+)?$/;
import type { Manifests } from "./core/yarn";
import { FixPanel, type Measured } from "./components/FixPanel";
import { UpdateDiffPanel } from "./components/UpdateDiffPanel";
import { TakeoverPanel } from "./components/TakeoverPanel";
import { InstallPanel } from "./components/InstallPanel";
import type { InstallScripts } from "./core/install";
import { NarrowPoints, RoutesPanel, WithoutPanel } from "./components/RoutesPanel";
import type { Policy } from "./core/policy";
import { PolicyPanel } from "./components/PolicyPanel";
import type { FixPlan } from "./core/fixes";
import { localPublisherCache, localReleaseCache, poolDate, poolFallback } from "./browserCache";
import { sameAccounts, type TrustDiff } from "./core/diff";
import type { BlastResult, Maintainers, Publishing, RankedPackage, RankedPerson, Replay, SinglePublisher, TrustRow, Uploader } from "./core/graphdb";
import { QUERIES } from "./core/graphdb";
import { RelateClient, type Stats } from "./worker/client";
import type { EngineState, Scope } from "./worker/db.worker";
import type { Spread } from "./components/BlastGraph";
import { KeyRing } from "./components/KeyRing";
import { QueryPanel } from "./components/QueryPanel";
import { KeyHealthPanel, type KeySummary } from "./components/KeyHealthPanel";
import { AskGraph } from "./components/AskGraph";

// Cytoscape is the largest part of the page script; load it with the first graph.
// ?graph=paths|rings|disc opens the first screen in that view.
const graphView = ((): "paths" | "rings" | "disc" => { const v = typeof location !== "undefined" ? new URLSearchParams(location.search).get("graph") : null; return v === "rings" || v === "disc" ? v : "paths"; })();
const OrbitGraph = lazy(() => import("./components/OrbitGraph").then((m) => ({ default: m.OrbitGraph })));
import { INCIDENTS, type Incident } from "./data/incidents";
import { PROJECTS, type RealProject } from "./data/projects";
import { suggestVersion, whatIfIncident } from "./core/whatif";
import semver from "semver";
import { count, noun } from "./core/plural";

const EXAMPLE = { id: "acme-webshop", title: "the example web shop" };
// What a first visit shows: a real project from its dated snapshot.
const DEFAULT_REPO = "node-red/node-red";

// The five real projects: chips and ?repo= links load their dated snapshot
// (pinned commit, npm's exact write-access lists), so the page matches the
// README table; any other repository is read live.
const REPOS = PROJECTS;
const snapshotFor = (input: string) => {
  const t = parseRepoInput(input);
  if (!t || t.ref !== "HEAD" || t.dir || t.file) return undefined;
  return REPOS.find((r) => r.repo.toLowerCase() === `${t.owner}/${t.repo}`.toLowerCase());
};

// Where the graph on screen came from.
type Source = { kind: "example" | "file" | "repo"; label: string; url?: string; home?: string; note?: string; workspace?: string; snapshot?: { takenAt: string; commit: string; repo: string } };

type Focus =
  | { kind: "package"; key: string; blast: BlastResult; spread: Spread; why: string[][] }
  | { kind: "trust"; row: TrustRow }
  | { kind: "person"; person: string; affected: string[]; publishes: number; spread: Spread; uploaded: { uploaded: number; bare: number } }
  | { kind: "incident"; incident: Incident; replay: Replay; directFresh: string[]; directByName: string[]; spread: Spread };

// The defence that would have worked: a minimum release age. The September
// 2025 releases were pulled within about two hours; a package manager that
// skips versions younger than a few days never installs a release like that.
function Defence({ incident, requests, manager }: { incident: Incident; requests: number; manager?: Manager }) {
  const whatIf = incident.id === "what-if";
  const pm = advice(manager);
  return (
    <div className="defence">
      <h3>{whatIf ? "What keeps a release like this out" : "What would have stopped it"}</h3>
      <ol className="steps">
        <li>
          <strong>Commit the lockfile and install with <code>{pm.frozen}</code>.</strong>{" "}
          It installs exactly the versions in the lockfile, so nothing new {whatIf ? "comes" : "would have come"} in.
          The risk is the next install or update that rewrites the lockfile.
        </li>
        <li>
          <strong>Set a minimum release age.</strong>{" "}
          {whatIf ? "The malicious releases of September 2025 were found and removed within about two hours." : `The bad versions were online for ${incident.window.split(",")[0]}.`}{" "}
          A package manager that skips versions younger than a few days never installs a release like that:{" "}
          {requests === 1 ? "the one place that asks for it" : <>all {requests} places that ask for it</>} would {whatIf ? "stay" : "have stayed"} on the version before.
        </li>
      </ol>
      <details className="more">
      <summary>The setting for npm, pnpm, Yarn, Bun, Dependabot and Renovate</summary>
      <table className="settings">
        <thead><tr><th>Tool</th><th>Setting for a 3-day wait</th></tr></thead>
        <tbody>
          <tr><th>npm <span>11.10 or newer</span></th><td><code>min-release-age=3</code> in <code>.npmrc</code></td></tr>
          <tr><th>pnpm <span>10.16 or newer</span></th><td><code>minimumReleaseAge: 4320</code> in <code>pnpm-workspace.yaml</code> (minutes)</td></tr>
          <tr><th>Yarn <span>4.10 or newer</span></th><td><code>npmMinimalAgeGate: 4320</code> in <code>.yarnrc.yml</code> (minutes)</td></tr>
          <tr><th>Bun <span>1.3 or newer</span></th><td><code>minimumReleaseAge = 259200</code> under <code>[install]</code> in <code>bunfig.toml</code> (seconds)</td></tr>
          <tr><th>Dependabot</th><td>Waits 3 days before version updates by default</td></tr>
          <tr><th>Renovate</th><td><code>minimumReleaseAge</code> in <code>renovate.json</code></td></tr>
        </tbody>
      </table>
      <p className="aside">An urgent security fix cannot wait: set the wait to 0 for that one install (npm: <code>--min-release-age=0</code>).</p>
      <p className="sources">
        Sources:{" "}
        <a href="https://github.com/npm/cli/blob/latest/workspaces/config/lib/definitions/definitions.js" target="_blank" rel="noreferrer">npm</a>,{" "}
        <a href="https://pnpm.io/settings#minimumreleaseage" target="_blank" rel="noreferrer">pnpm</a>,{" "}
        <a href="https://github.blog/changelog/2026-07-14-dependabot-version-updates-introduce-default-package-cooldown/" target="_blank" rel="noreferrer">Dependabot changelog</a>,{" "}
        <a href="https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference" target="_blank" rel="noreferrer">Dependabot options</a>,{" "}
        <a href="https://docs.renovatebot.com/key-concepts/minimum-release-age/" target="_blank" rel="noreferrer">Renovate</a>
      </p>
      </details>
    </div>
  );
}

// The command-line tool, run straight from the repository, pinned to a commit:
// a tool that runs next to a CI token should not change under you.
const CLI_PACKAGE = "https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5";
type SmallWorld = { takenAt: string; highImpact: number; half: string[]; accounts: Record<string, [reach: number, rank: number]> };
let smallWorldOnce: Promise<SmallWorld | null> | null = null;
const smallWorld = () => (smallWorldOnce ??= fetch("small-world-reach.json").then((r) => (r.ok ? (r.json() as Promise<SmallWorld>) : null)).catch(() => null));
// Per replayed attack: the packages a fresh install would have run it in, or
// none when the project itself is not reached.
const reachOfAttacks = async (client: RelateClient) => Object.fromEntries(await Promise.all(INCIDENTS.map(async (inc) => {
  const r = await client.replay(inc.packages);
  return [inc.id, r.fresh.affected.includes(ROOT_KEY) ? r.fresh.affected : []] as const;
})));
// The example the empty address box names; Check on an empty box loads it.
const PLACEHOLDER_REPO = "louislam/uptime-kuma";
const PHISHING = INCIDENTS.find((i) => i.id === "npm-phishing-2025-09")!;

// A long section under its heading: open on a wide screen, folded on a phone
// (one tap opens it), so the page is short enough to see what is there.
function Fold({ title, children, closed = false }: { title: string; children: ReactNode; closed?: boolean /* starts folded on every screen, not only on phones */ }) {
  const [open, setOpen] = useState(() => !closed && (typeof window === "undefined" || window.innerWidth >= 700));
  // On a wide screen these sections stay open: a plain heading, not a button that does nothing.
  const [wide] = useState(() => typeof window !== "undefined" && window.innerWidth >= 700);
  if (wide && !closed) return <><h2 className="fold-title plain">{title}</h2><div>{children}</div></>;
  return (
    <>
      <h2 className={closed ? "fold-title always" : "fold-title"}><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{title}<span aria-hidden="true">{open ? "\u2212" : "+"}</span></button></h2>
      <div hidden={!open}>{children}</div>
    </>
  );
}

// The address box. Typing stays inside it: nothing else on the page is drawn again, and nothing is looked up before Check.
function RepoBox({ value, onType }: { value: string; onType: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); onType(value); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [value]);
  return <input id="repo" type="text" inputMode="url" enterKeyHint="go" placeholder={`owner/name, e.g. ${PLACEHOLDER_REPO}`} title="A public GitHub project as owner/name or its link, or the name of an npm package" value={text} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onChange={(e) => { setText(e.target.value); onType(e.target.value); }} />;
}



// A row's bar: its value as a share of the largest in the table.
const barStyle = (v: number, max = 0) => ({ "--bar": `${max > 0 ? Math.round((100 * v) / max) : 0}%` }) as CSSProperties;

// Keep the address shareable: ?repo=owner/name reopens the same project.
function setUrlRepo(repo: string | null) {
  const url = new URL(location.href);
  if (repo && repo !== DEFAULT_REPO) url.searchParams.set("repo", repo);
  else url.searchParams.delete("repo");
  history.replaceState(null, "", url);
}

// A number that counts up to its value when it first appears or changes.
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  const still = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  useEffect(() => {
    if (still) return;
    const start = performance.now(), a = from.current, ms = 900;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      setShown(Math.round(a + (value - a) * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick); else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, still]);
  return <>{(still ? value : shown).toLocaleString("en")}</>;
}

export default function App() {
  const client = useMemo(() => new RelateClient(), []);
  const loadNarrow = useCallback(() => client.chokepoints(12), [client]);
  const loadWithout = useCallback(async (key: string) => { const without = await client.without([key]); return { without, ms: client.lastMs }; }, [client]);
  const loadRoutes = useCallback((account: string) => client.accountRoutes(account), [client]);
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [allStats, setAllStats] = useState<Record<Scope, Stats> | null>(null);
  const [loadMs, setLoadMs] = useState<number | null>(null); // the last load into Relate, measured in the worker
  const [scope, setScope] = useState<Scope>("prod");
  // Sleeping keys: which example's release-history snapshot fits the loaded graph, and a count of graph loads.
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [diffError, setDiffError] = useState("");
  const [comparing, setComparing] = useState(false);
  const [tab, setTab] = useState<"accounts" | "attacks" | "keys" | "fix" | "cypher">("accounts");
  const [graphLoads, setGraphLoads] = useState(0);
  const scopeRef = useRef<Scope>("prod");
  const [otherPlatforms, setOtherPlatforms] = useState(0);
  const stats = allStats?.[scope] ?? null;
  const [packages, setPackages] = useState<RankedPackage[]>([]);
  const [people, setPeople] = useState<RankedPerson[]>([]);
  // Per replayed attack: the packages a fresh install would have run it in
  // (empty when the project itself is not reached), to order the list.
  const [attackReach, setAttackReach] = useState<Record<string, string[]>>({});
  const [trust, setTrust] = useState<TrustRow[]>([]);
  const [single, setSingle] = useState<SinglePublisher[]>([]);
  const [publishing, setPublishing] = useState<Publishing | null>(null);
  const [uploaders, setUploaders] = useState<Uploader[]>([]);
  // Progress of the second npm pass (how each installed version was published).
  const [releaseStatus, setReleaseStatus] = useState("");
  // Accounts for dev-only packages are still being looked up (production comes first).
  const [devPending, setDevPending] = useState(false);
  const [noAccounts, setNoAccounts] = useState(false);
  const [accountNote, setAccountNote] = useState("");
  const [fix, setFix] = useState<FixPlan | null>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);
  const [scripts, setScripts] = useState<InstallScripts | null>(null);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [diff, setDiff] = useState<{ label: string; result: TrustDiff } | null>(null);
  const [beforeRef, setBeforeRef] = useState("");
  // Maintainers of the loaded lockfile, to reuse for an earlier one.
  const loadedMaint = useRef<Maintainers>({});
  const loadedManifests = useRef<Manifests | undefined>(undefined);
  // The whole graph of a monorepo, before a workspace is picked, and the
  // release facts, so picking one needs no new request.
  const wholeGraph = useRef<DependencyGraph | null>(null);
  const [workspaces, setWorkspaces] = useState<Array<{ key: string; name: string }>>([]);
  const loadedReleases = useRef<Releases | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [search, setSearch] = useState("");
  const [wiName, setWiName] = useState("");
  const [wiNote, setWiNote] = useState<string | null>(null);
  const [wiVersion, setWiVersion] = useState("");
  const [found, setFound] = useState<Array<{ key: string; name: string; version: string }>>([]);
  const [source, setSource] = useState<Source | null>(null);
  // A project with no lockfile was resolved from its package.json: advice about
  // "the lockfile" then has to start with committing one.
  const noLock = source?.kind === "repo" && !source.label.startsWith("npm install") && /no lockfile/.test(source.note ?? "");
  const [repoInput, setRepoInput] = useState("");
  const [tip, setTip] = useState(""); // how an ambiguous entry was read
  const [tipExamples, setTipExamples] = useState(false); // the tip offers inputs to try
  const [repoHits, setRepoHits] = useState<string[]>([]); // GitHub repositories named like a bare word that was typed
  // A bare word is read as an npm package; most people meant a repository, so offer the ones with that name.
  const suggestRepos = (word: string) => {
    setRepoHits([]);
    void fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(word)}+in:name&per_page=3`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { items?: Array<{ full_name: string }> } | null) => setRepoHits((j?.items ?? []).map((i) => i.full_name).filter((n) => /^[\w.-]+\/[\w.-]+$/.test(n)).slice(0, 3)))
      .catch(() => {});
  };
  // What is in the box right now. The box keeps its own state, so a keystroke redraws the box and not the page.
  const typed = useRef("");
  // Set while a lockfile is being fetched and looked up, so it can be cancelled.
  const [loading, setLoading] = useState<AbortController | null>(null);
  const [engine, setEngine] = useState<EngineState>(client.engine);
  useEffect(() => client.onEngine(setEngine), [client]);
  const focusBox = useRef<HTMLDivElement>(null);
  // On a phone or tablet the answer appears below the fold; bring it into view.
  // The graph opens by itself for the account the headline names; only a
  // reader's own click scrolls to it.
  const autoFocus = useRef(false);
  useEffect(() => {
    if (focus && !autoFocus.current) {
      // Only when the first screen is out of sight; a pick inside it must not move the page.
      // On a phone the stage is taller than the screen, so the graph itself is what has to be in view.
      const el = (window.innerWidth < 700 ? document.querySelector(".stage-graph") : null) ?? document.querySelector(".stage") ?? focusBox.current;
      const r = el?.getBoundingClientRect();
      if (el && r && (r.bottom < 120 || r.top > window.innerHeight - 120 || (window.innerWidth < 700 && (r.top < -40 || r.top > window.innerHeight * 0.45)))) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    autoFocus.current = false;
  }, [focus]);

  // historyId: the snapshot whose release history the Keys panel reads; set as soon as the
  // rankings are in, so the sleeping-keys line does not appear seconds after the rest.
  const ingest = useCallback(async (parsed: DependencyGraph, maintainers: Maintainers, from: Source, historyFor?: string) => {
    setStatus("Building the graph in Relate…");
    setFocus(null);
    const g = forPlatform(parsed, DEFAULT_PLATFORM);
    if (!from.workspace) {
      wholeGraph.current = parsed;
      loadedReleases.current = null;
      const linked = new Set(parsed.edges.filter(([a, , , k]) => a === ROOT_KEY && k === "workspace").map(([, b]) => b));
      setWorkspaces(parsed.packages.filter((p) => linked.has(p.key)).map((p) => ({ key: p.key, name: p.name })).sort((a, b) => a.name.localeCompare(b.name)));
    }
    setOtherPlatforms(parsed.packages.length - g.packages.length);
    const s = await client.load(g, maintainers);
    setGraphLoads((x) => x + 1);
    setLoadMs(client.lastMs);
    loadedMaint.current = maintainers;
    setDiff(null);
    await client.scope("prod");
    scopeRef.current = "prod";
    // Scope, accounts and graph change in one render: the first screen must
    // never open the previous project's top account on the new graph.
    const ranked = await client.rankPeople(100000);
    setScope("prod");
    setPeople(ranked);
    setGraph(g);
    setAllStats(s);
    // The name on the page changes with the numbers, not seconds after them.
    setSource(from);
    setKeySum(null);
    setPackages(await client.rankPackages(10));
    setAttackReach(await reachOfAttacks(client));
    setHistoryId(historyFor ?? null);
    setTrust(await client.trustByDirect(8));
    setSingle(await client.singlePublisher(8));
    setFix(await client.fixPlan(3));
    setScripts(await client.installScripts());
    setPolicy(await client.policy(CLI_PACKAGE));
    setPublishing(null);
    setUploaders([]);
    setStatus("");
    return g;
  }, [client]);

  const applyReleases = useCallback(async (releases: Releases) => {
    await client.releases(releases);
    loadedReleases.current = releases;
    const [pub, up] = await Promise.all([client.publishing(), client.rankUploaders(8)]);
    setPublishing(pub);
    setUploaders(up);
  }, [client]);

  // After the headline is on screen: one request per installed version, in
  // the background, so the page is usable while it runs.
  // Production versions first, so their facts show before the dev tools are
  // asked about; the second call finds those in the cache.
  const checkReleases = async (packages: DependencyGraph["packages"], ctl: AbortController, what = "Checking how each installed version was published") => {
    const cache = localReleaseCache();
    try {
      setReleaseStatus(`${what}…`);
      const releases = await fetchReleases(packages, {
        signal: ctl.signal,
        cache,
        onProgress: (p) => setReleaseStatus(`${what}: ${p.done.toLocaleString("en")} of ${p.total.toLocaleString("en")}`),
      });
      if (!ctl.signal.aborted) await applyReleases(releases);
    } catch {
      /* cancelled or offline: the section stays hidden */
    } finally {
      cache.flush();
      setReleaseStatus("");
    }
  };

  // Every user action goes through this, so a failed fetch or query shows a
  // message instead of a stuck status line.
  const guard = (action: () => Promise<void>) => async () => {
    setError("");
    setTip("");
    setTipExamples(false);
    setRepoHits([]);
    try {
      await action();
    } catch (e) {
      if ((e as Error).name === "AbortError") setError("Stopped. The graph below is the one you had before.");
      else {
        const err = e as Error;
        // A blocked registry is not a bug: say what to do instead.
        const down = err.name === "ResolveError" && /Could not reach registry\.npmjs\.org/.test(err.message);
        setError(down ? `${err.message} This project commits no lockfile, so npm has to resolve it: make one with npm install --package-lock-only in a clone and drop it here, or try one of the examples above.` : `${["RepoError", "LockfileError", "ResolveError"].includes(err.name) ? "" : "Something went wrong: "}${err.message}`);
      }
    } finally {
      setStatus("");
    }
  };

  // One load at a time: starting a new one cancels the one in flight.
  // The newest load owns the page: starting one stops the one before,
  // including npm lookups it still runs in the background.
  const active = useRef<AbortController | null>(null);
  const startLoad = () => {
    setTab("accounts");
    active.current?.abort();
    const ctl = new AbortController();
    active.current = ctl;
    setDevPending(false);
    setNoAccounts(false);
    setAccountNote("");
    setMeasured(null);
    setReleaseStatus("");
    setLoading(ctl);
    setWarning("");
    return ctl;
  };
  const endLoad = (ctl: AbortController) => setLoading((cur) => (cur === ctl ? null : cur));

  const loadExample = (id: string) => guard(async () => {
    const ctl = startLoad();
    try {
      setStatus("Loading the example…");
      const get = async (file: string) => {
        const res = await fetch(`${import.meta.env.BASE_URL}examples/${id}/${file}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`could not load ${file} (HTTP ${res.status})`);
        return res.text();
      };
      const [lock, maint, rel] = await Promise.all([get("package-lock.json"), get("maintainers.json"), get("releases.json")]);
      loadedManifests.current = undefined;
      await ingest(parseLockfile(lock), JSON.parse(maint), { kind: "example", label: EXAMPLE.title }, id);
      // Replacements measured with the CLI (scripts/measure-alternatives.ts).
      setMeasured(await get("alternatives.json").then((t) => JSON.parse(t) as Measured).catch(() => null));
      await applyReleases(JSON.parse(rel));
      setHistoryId(id);
      setUrlRepo(null);
    } finally {
      endLoad(ctl);
    }
  })();

  // The rankings for the graph the worker is on now.
  const refreshLists = async (current: () => boolean = () => true) => {
    const [pk, pp, tr, sp, pub, up] = await Promise.all([client.rankPackages(10), client.rankPeople(100000), client.trustByDirect(8), client.singlePublisher(8), client.publishing(), client.rankUploaders(8)]);
    if (!current()) return;
    setPublishing((had) => (had ? pub : had));
    setUploaders((had) => (had.length ? up : had));
    setPackages(pk);
    setPeople(pp);
    setAttackReach(await reachOfAttacks(client));
    setTrust(tr);
    setSingle(sp);
    const [fx, sc, po] = [await client.fixPlan(3), await client.installScripts(), await client.policy(CLI_PACKAGE)];
    if (!current()) return;
    setFix(fx);
    setScripts(sc);
    setPolicy(po);
  };

  // A lockfile from a drop or from GitHub: ask npm who can publish each
  // package. Production packages first, so the answer shows as soon as they
  // are known; dev tools follow in the background, then how each installed
  // version was published.
  // `folder`: a link to a folder inside a monorepo; only that workspace is
  // counted, and npm is asked only about its packages.
  const fromLockfile = async (text: string, from: Source, ctl: AbortController, manifests?: Manifests, folder?: string) => {
    const g = parseLockfile(text, from.label.replace(/\.(json|ya?ml|lock)$/, "").split("/").pop(), manifests);
    loadedManifests.current = manifests;
    const ws = folder ? workspaceAt(g, folder) : undefined;
    if (ws) {
      wholeGraph.current = null;
      setWorkspaces([]);
      return fromGraph(focusWorkspaces(g, [ws.key]), { ...from, workspace: ws.name }, ctl);
    }
    return fromGraph(g, from, ctl);
  };
  const fromGraph = async (g: DependencyGraph, from: Source, ctl: AbortController) => {
    const mine = forPlatform(g, DEFAULT_PLATFORM);
    const prodKeys = new Set(productionOnly(mine).packages.map((p) => p.key));
    const prodPkgs = mine.packages.filter((p) => prodKeys.has(p.key));
    const devPkgs = mine.packages.filter((p) => !prodKeys.has(p.key));
    const cache = localPublisherCache();
    const lookup = async (packages: typeof mine.packages, say: (p: FetchProgress) => void) => {
      let last: FetchProgress = { done: 0, total: 0, failed: 0 };
      const maint = await fetchMaintainers(packages, {
        source: "latest",
        signal: ctl.signal,
        cache,
        fallback: poolFallback,
        onProgress: (p: FetchProgress) => { last = p; say(p); },
      });
      return { maint, last };
    };
    // Why the count may stand still: npm asked to wait, or the names it
    // skipped are being asked again slowly before the snapshot fills them in.
    const progress = (p: FetchProgress) => {
      const n = (x: number) => x.toLocaleString("en");
      const base = `${n(p.done)} of ${n(p.total)}`;
      const wait = p.waitMs && p.waitMs > 1500 ? ` npm asked us to wait ${Math.ceil(p.waitMs / 1000)} s.` : "";
      if (p.retry) return `${base}. npm skipped ${n(p.retry.total)}; asking again slowly (${n(p.retry.done)} done, at most 15 s), then the bundled snapshot fills in the rest.${wait}`;
      return base + (wait ? `.${wait}` : "");
    };
    // npm may skip some names (rate limits, filters). Those come from the
    // bundled snapshot when it has them; say how many, next to the headline,
    // and say which are not counted at all.
    const explain = async (p: FetchProgress, what: string) => {
      const old = p.fromSnapshot ?? 0;
      if (!old && !p.failed) return;
      const n = (x: number) => x.toLocaleString("en");
      const parts = [`npm did not answer for ${old + p.failed === p.total ? (p.total === 1 ? "the one" : `any of the ${n(p.total)}`) : `${n(old + p.failed)} of ${n(p.total)}`} ${p.total === 1 ? what.replace(/s$/, "") : what}.`];
      if (old) parts.push(`Their accounts come from the snapshot of ${(await poolDate()) ?? "an earlier day"} for ${n(old)} of them.`);
      if (p.failed) parts.push(`${n(p.failed)} ${noun(p.failed, "has", "have")} no account list here and ${noun(p.failed, "is", "are")} not counted, so the real number can be higher.`);
      setAccountNote((cur) => (cur ? cur + " " : "") + parts.join(" "));
    };
    // A big project waits a minute for npm. When the bundled pool knows most
    // of its packages, show that answer at once, marked as provisional, and
    // replace it when npm's live lists are in.
    const names = [...new Set(prodPkgs.filter(onRegistry).map((p) => p.name))];
    let provisional = false;
    if (names.length >= 300) {
      const old = await poolFallback(names).catch(() => ({} as Record<string, Publishers>));
      const known = names.filter((x) => old[x]).length;
      if (known >= 0.8 * names.length && !ctl.signal.aborted) {
        const prov: Maintainers = {};
        for (const p of prodPkgs) if (old[p.name]) prov[p.key] = { maintainers: old[p.name].maintainers, ...(p.license ? { license: p.license } : {}) };
        await ingest(g, prov, g.note ? { ...from, note: g.note } : from);
        setAccountNote(`Provisional: these counts use the account lists of ${(await poolDate()) ?? "an earlier day"} for ${known.toLocaleString("en")} of ${names.length.toLocaleString("en")} production packages, while npm is asked for today's. They update when npm has answered.`);
        provisional = true;
      }
    }
    setStatus("Asking npm who can publish each production package…");
    let first;
    try {
      first = await lookup(prodPkgs, (p) => setStatus(`Asking npm who can publish each production package: ${progress(p)}`));
    } finally {
      cache.flush();
    }
    if (provisional) setAccountNote("");
    await ingest(g, first.maint, g.note ? { ...from, note: g.note } : from);
    // Only when no account is known at all is the headline left out.
    const onNpm = prodPkgs.filter(onRegistry).length;
    const blocked = onNpm > 0 && Object.keys(first.maint).length === 0;
    setNoAccounts(blocked);
    if (!onNpm) setAccountNote(devPkgs.length
      ? `Nothing from npm runs in production here: ${devPkgs.length === 1 ? "its one package is a dev tool" : `all ${count(devPkgs.length, "package")} are dev tools`} (a library, a build or test setup). Their accounts can still reach your machine and CI: count them with "Everything, with dev tools" once that lookup is done.`
      : "Nothing from npm runs in production here: no other account can ship code into it.");
    if (!blocked) await explain(first.last, "production packages");
    if (blocked || ctl.signal.aborted) return;
    // The rest runs after the answer is on screen; a new load cancels it.
    void (async () => {
      try {
        await checkReleases(prodPkgs, ctl, "Checking how each production version was published");
        if (ctl.signal.aborted) return;
        if (devPkgs.length) {
          setDevPending(true);
          const second = await lookup(devPkgs, (p) => setReleaseStatus(`Asking npm about dev tools: ${progress(p)}`));
          cache.flush();
          if (ctl.signal.aborted) return;
          loadedMaint.current = { ...first.maint, ...second.maint };
          setAllStats(await client.load(mine, loadedMaint.current));
          setGraphLoads((x) => x + 1);
          if (loadedReleases.current) await client.releases(loadedReleases.current);
          setDiff(null);
          await client.scope(scopeRef.current);
          await refreshLists();
          setDevPending(false);
          await explain(second.last, "dev tools");
          await checkReleases(mine.packages, ctl, "Checking how each dev tool version was published");
        }
      } catch {
        /* cancelled by a newer load */
      } finally {
        setReleaseStatus("");
      }
    })();
  };

  // Monorepos: every workspace counts as part of the project (docs and
  // playgrounds too) until one is picked.
  const pickWorkspace = (key: string) => guard(async () => {
    const whole = wholeGraph.current;
    const releases = loadedReleases.current;
    if (!whole || !source) return;
    const name = workspaces.find((w) => w.key === key)?.name;
    await ingest(name ? focusWorkspaces(whole, [key]) : whole, loadedMaint.current, { ...source, workspace: name });
    if (releases) await applyReleases(releases);
  })();

  // A lockfile, and for a yarn.lock also the package.json next to it (both can
  // be dropped or chosen together).
  const loadFile = (files: File[]) => guard(async () => {
    const lock = files.find((f) => f.name !== "package.json") ?? files[0];
    const pj = files.find((f) => f.name === "package.json" && f !== lock);
    const ctl = startLoad();
    try {
      let manifests: Manifests | undefined;
      if (pj) {
        try { manifests = { ".": JSON.parse(await pj.text()) }; } catch { throw new Error("That package.json is not valid JSON."); }
      }
      await fromLockfile(await lock.text(), { kind: "file", label: lock.name }, ctl, manifests);
      setUrlRepo(null);
    } finally {
      endLoad(ctl);
    }
  })();

  const loadSnapshot = (p: RealProject) => guard(async () => {
    const ctl = startLoad();
    try {
      setRepoInput(p.repo === DEFAULT_REPO ? "" : p.repo);
      setStatus(`Loading ${p.title}…`);
      const get = async (file: string) => {
        const res = await fetch(`${import.meta.env.BASE_URL}examples/${p.id}/${file}`, { signal: ctl.signal });
        if (!res.ok) throw new Error(`could not load ${file} (HTTP ${res.status})`);
        return res.text();
      };
      const [lock, maint, rel, snap, man] = await Promise.all([get(p.lockfile), get("maintainers.json"), get("releases.json"), get("snapshot.json"), p.lockfile === "yarn.lock" ? get("manifests.json") : undefined]);
      const { takenAt } = JSON.parse(snap) as { takenAt: string };
      loadedManifests.current = man ? (JSON.parse(man) as Manifests) : undefined;
      await ingest(parseLockfile(lock, p.repo.split("/")[1], loadedManifests.current), JSON.parse(maint), {
        kind: "repo",
        label: p.repo,
        url: `https://raw.githubusercontent.com/${p.repo}/${p.sha}/${p.lockfile}`,
        home: `https://github.com/${p.repo}/tree/${p.sha}`,
        snapshot: { takenAt, commit: p.sha, repo: p.repo },
      }, p.id);
      // The address is shareable as soon as the numbers show, not after the release history.
      setUrlRepo(p.repo);
      await applyReleases(JSON.parse(rel));
      setHistoryId(p.id);
    } finally {
      endLoad(ctl);
    }
  })();

  // Nothing or something unreadable in the box: say what goes there and offer inputs to try.
  const askForInput = (text: string) => {
    setError("");
    setTip(text);
    setTipExamples(true);
    document.getElementById("repo")?.focus();
  };
  const loadRepo = (input: string, live = false) => {
    if (!parseRepoInput(input)) {
      // npm names are lower case; "Express" means express.
      const name = input.trim().toLowerCase();
      if (NPM_NAME.test(name) && !/\s/.test(name)) return loadPackage(name);
      if (!/github\.com|\//.test(input)) { askForInput(`"${input.trim()}" is not a GitHub project or an npm package name. Enter owner/name, paste a GitHub link, or type a package name.`); return Promise.resolve(); }
    }
    const snap = live ? undefined : snapshotFor(input);
    return snap ? loadSnapshot(snap) : loadLive(input);
  };

  // A package name instead of a repository: what installs with it, resolved
  // from npm the way a fresh install picks versions (src/core/resolve.ts).
  const loadPackage = (spec: string) => guard(async () => {
    const ctl = startLoad();
    try {
      setRepoInput(spec);
      const at = spec.lastIndexOf("@");
      const [name, range] = at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, "latest"];
      setStatus(`Resolving what npm install ${spec} brings…`);
      let g;
      try {
        g = await resolveManifest({ name: `a project that installs ${spec}`, dependencies: { [name]: range } }, { signal: ctl.signal, onProgress: (k) => setStatus(`Resolving what npm install ${spec} brings: ${count(k, "package")}`) });
      } catch (e) {
        if (e instanceof Error && /Could not reach registry\.npmjs\.org/.test(e.message)) {
          const down = new Error(`Could not reach registry.npmjs.org to resolve "${spec}". A network filter can block it. Upload the lockfile instead, or try one of the examples above.`);
          down.name = "RepoError";
          throw down;
        }
        if (!(e instanceof Error) || !/npm did not answer/.test(e.message)) throw e;
        // A bare word is read as an npm package. Most people who see this meant a repository.
        const hint = new Error(`No npm package could be loaded as "${name}". For a GitHub project, enter owner/name or paste its link. A private one cannot be read from here: upload its lockfile instead.`);
        hint.name = "RepoError";
        if (!/[@/]/.test(spec)) suggestRepos(name);
        throw hint;
      }
      loadedManifests.current = undefined;
      await fromGraph(g, { kind: "repo", label: `npm install ${spec}`, url: `https://www.npmjs.com/package/${name}`, home: `https://www.npmjs.com/package/${name}`, note: g.note }, ctl);
      setUrlRepo(spec);
      if (!/[@/]/.test(spec)) { setTip(`Showing the npm package "${name}". For a GitHub repository, enter owner/name or paste its link.`); suggestRepos(name); }
    } finally {
      endLoad(ctl);
    }
  })();

  const loadLive = (input: string) => guard(async () => {
    const ctl = startLoad();
    try {
      setRepoInput(input);
      setStatus("Fetching the lockfile from GitHub…");
      let got;
      try {
        got = await fetchRepoLockfile(input, fetch, ctl.signal);
      } catch (e) {
        // A library or a project without a lockfile: resolve its package.json instead.
        if (!(e instanceof Error) || !/commits no lockfile/.test(e.message)) throw e;
        const t = parseRepoInput(input)!;
        const url = `https://raw.githubusercontent.com/${t.owner}/${t.repo}/${t.ref}/${t.dir ? t.dir + "/" : ""}package.json`;
        const manifest = await (await fetch(url, { signal: ctl.signal })).json();
        setStatus("No lockfile in the repository: resolving its package.json from npm…");
        const g = await resolveManifest(manifest, { signal: ctl.signal, onProgress: (k) => setStatus(`No lockfile in the repository: resolving its package.json from npm, ${count(k, "package")}`
) });
        const home = `https://github.com/${t.owner}/${t.repo}`;
        await fromGraph(g, { kind: "repo", label: repoLabel(t), url, home, note: g.note }, ctl);
        setUrlRepo(input.trim());
        return;
      }
      await fromLockfile(got.text, { kind: "repo", label: got.label, url: got.url, home: got.home }, ctl, got.manifests, got.workspace);
      setUrlRepo(input.trim());
    } finally {
      endLoad(ctl);
    }
  })();

  // First visit: show a real project right away, or the repository in the link
  // (?repo=owner/name), so there is something to read before any click.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const repo = new URLSearchParams(location.search).get("repo");
    if (repo && (parseRepoInput(repo) || NPM_NAME.test(repo))) void loadRepo(repo);
    else void loadRepo(DEFAULT_REPO);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Trust diff: an earlier lockfile of the same project against the loaded one.
  const compare = (label: string, text: string | Promise<string>, exampleMaint?: Maintainers) => guard(async () => {
    setStatus(`Reading ${label}…`);
    setDiffError("");
    setDiff(null);
    setComparing(true);
    try {
      await compareInner(label, text, exampleMaint);
    } finally {
      setComparing(false);
    }
  })();
  const compareInner = async (label: string, text: string | Promise<string>, exampleMaint?: Maintainers) => {
    let read: string;
    try {
      read = await text;
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      setDiffError((e as Error).message);
      return;
    }
    const before = forPlatform(parseLockfile(read, undefined, loadedManifests.current), DEFAULT_PLATFORM);
    let maint: Maintainers = { ...(exampleMaint ?? {}) };
    if (!exampleMaint) {
      const have = loadedMaint.current;
      const missing = before.packages.filter((p) => !have[p.key]);
      const cache = localPublisherCache();
      setStatus(`Asking npm about ${count(missing.length, "package")} that only ${label} has…`);
      try {
        maint = { ...have, ...(await fetchMaintainers(missing, { source: "latest", cache, fallback: poolFallback })) };
      } finally {
        cache.flush();
      }
      // A name's publishers are the same for every version of it.
      const byName = new Map(Object.entries(have).map(([k, v]) => [k.replace(/@[^@]+$/, ""), v]));
      for (const p of before.packages) if (!maint[p.key] && byName.has(p.name)) maint[p.key] = byName.get(p.name)!;
    }
    setStatus("Comparing the two graphs…");
    setDiff({ label, result: await client.loadBefore(before, maint) });
  };

  const compareRef = (ref: string) => {
    if (!source?.url) return;
    if (!ref.trim()) { setDiff(null); setDiffError("Enter an earlier branch, tag or commit first, for example a release tag."); return; }
    const parts = source.url.replace("https://raw.githubusercontent.com/", "").split("/");
    const url = `https://raw.githubusercontent.com/${parts[0]}/${parts[1]}/${encodeURIComponent(ref.trim())}/${parts.slice(3).join("/")}`;
    void compare(`the lockfile at ${ref.trim()}`, fetch(url).then((r) => {
      if (!r.ok) throw new Error(`No ${parts.at(-1)} found at "${ref.trim()}". Enter a branch, tag or commit of ${parts[0]}/${parts[1]}.`);
      return r.text();
    }));
  };

  const compareExample = () => {
    const base = `${import.meta.env.BASE_URL}examples/${EXAMPLE.id}/`;
    void compare(
      "the shop before it added next-auth",
      fetch(base + "package-lock.before.json").then((r) => r.text()),
      loadedMaint.current,
    );
  };

  const showPackage = useCallback((key: string) => {
    if (key === ROOT_KEY) return;
    void guard(async () => {
      const [blast, spread, why] = await Promise.all([client.blast(key), client.spread([key]), client.why(key, 3)]);
      setFocus({ kind: "package", key, blast, spread, why });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const [switching, setSwitching] = useState<Scope | null>(null);
  const switchScope = (next: Scope) => guard(async () => {
    if (next === scope || switching) return;
    setSwitching(next);
    try {
    setStatus("Switching graphs…");
    // A project loaded while this runs owns the page: drop what this finds.
    const owner = active.current;
    const current = () => active.current === owner;
    await client.scope(next);
    if (!current()) return;
    scopeRef.current = next;
    await refreshLists(current);
    const d = await client.diff();
    if (!current()) return;
    setDiff((cur) => (cur && d ? { ...cur, result: d } : null));
    setFocus(null);
    setScope(next);
    } finally {
      setSwitching(null);
    }
  })();

  const directAmong = async (keys: string[]) => ((await client.cypher(
    "MATCH (e:Package)-[:DEPENDS_ON]->(d:Package) WHERE (e.key = '<root>' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false) AND d.key IN $keys RETURN collect(DISTINCT d.key) AS direct",
    { keys },
  )) as Array<{ direct: string[] }>)[0]?.direct ?? [];

  const replay = (incident: Incident) => guard(async () => {
    const r = await client.replay(incident.packages);
    const { edges, parents } = r.fresh;
    const [directFresh, directByName, spread] = await Promise.all([
      directAmong([...r.fresh.affected, ...edges.filter(([a]) => a === ROOT_KEY || graph?.packages.some((p) => p.key === a && p.workspace)).map(([, b]) => b)]),
      directAmong([...r.byName.affected, ...r.byName.hits]),
      client.spread(parents.filter((p) => p !== ROOT_KEY)),
    ]);
    // Draw the chains down to each parent that asked for an accepting range,
    // then one more step to the package it would have pulled.
    const childOf = new Map<string, string>();
    for (const [a, b] of edges) if (!childOf.has(a)) childOf.set(a, b);
    const paths = spread.paths.map((p) => (childOf.has(p.at(-1)!) ? [...p, childOf.get(p.at(-1)!)!] : p));
    if (childOf.has(ROOT_KEY)) paths.push([ROOT_KEY, childOf.get(ROOT_KEY)!]);
    const drawn: Spread = { targets: [...new Set(edges.map(([, b]) => b))], paths, edges: [...spread.edges, ...edges] };
    setFocus({ kind: "incident", incident, replay: r, directFresh, directByName, spread: drawn });
    setTab("attacks");
  })();

  // "What if?": suggest the next patch release when a known package is typed.
  const typeWhatIfName = (name: string) => {
    setWiName(name);
    setWiNote(null);
    const next = graph ? suggestVersion(graph.packages, name.trim()) : null;
    setWiVersion(next ?? "");
  };
  const runWhatIf = () => {
    const name = wiName.trim();
    if (!name) return;
    setWiNote(null);
    const known = graph ? suggestVersion(graph.packages, name) : null;
    if (!known) { setWiNote(`${name} is not among this project's packages, so no release of it could reach you.`); if (focus?.kind === "incident" && focus.incident.id === "what-if" && top) void showPerson(top.person); return; }
    const version = wiVersion.trim() || known;
    if (!semver.valid(version)) { setWiNote(`"${version}" is not a version npm could publish, such as ${known}.`); return; }
    if (!wiVersion.trim()) setWiVersion(version);
    void replay(whatIfIncident(name, version));
  };
  const packageNames = useMemo(() => [...new Set(graph?.packages.map((p) => p.name) ?? [])].sort(), [graph]);

  // Only the answer to the latest keystroke counts.
  const findSeq = useRef(0);
  const find = async (text: string) => {
    setSearch(text);
    const n = ++findSeq.current;
    const rows = text.trim() ? await client.find(text) : [];
    if (n === findSeq.current) setFound(rows);
  };

  // docs/small-world.md: each account's reach across npm's high-impact packages, loaded once.
  const [world, setWorld] = useState<SmallWorld | null>(null);
  const loadWorld = () => void smallWorld().then((w) => w && setWorld(w));

  const showPerson = (person: string) => guard(async () => {
    loadWorld();
    const keys = await client.maintained(person);
    const [affected, spread, uploaded] = await Promise.all([client.personBlast(person), client.spread(keys), client.uploadedBy(person)]);
    setFocus({ kind: "person", person, affected, publishes: keys.length, spread: { ...spread, account: person }, uploaded });
  })();

  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const f = [...(e.dataTransfer?.files ?? [])];
      if (f.length) void loadFile(f);
    };
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", prevent); window.removeEventListener("drop", drop); };
  });

  // Table rows are the main way in: make them look and act like buttons.
  const rowProps = (open: () => void, label: string) => ({
    role: "button",
    tabIndex: 0,
    "aria-label": label,
    onClick: open,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } },
  });

  const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const bare = (k: string) => k.replace(/@[^@]+$/, "");
  const name = (k: string) => (k === ROOT_KEY ? graph?.projectName ?? "your project" : k);
  const directCount = useMemo(
    () => (graph ? directDependencies(graph, scope === "all").size : 0),
    [graph, scope],
  );
  const snapProject = source?.snapshot ? PROJECTS.find((p) => p.repo === source.snapshot!.repo) : undefined;
  // The package the Ask examples follow: the most depended-on one the project
  // does not use directly (so the chain to it has links), else the top one.
  const askFocus = useMemo(() => {
    if (!graph) return null;
    const direct = directDependencies(graph, scope === "all");
    const pick = packages.find((p) => !direct.has(p.key)) ?? packages[0];
    const node = pick ? graph.packages.find((p) => p.key === pick.key) : graph.packages.find((p) => p.key !== ROOT_KEY && !p.workspace);
    return node ? { key: node.key, name: node.name } : null;
  }, [graph, scope, packages]);
  // The project's own workspace packages are not on npm: counts of "packages" leave them out, like the rankings do.
  const own = useMemo(() => new Set((graph?.packages ?? []).filter((p) => p.workspace).map((p) => p.key)), [graph]);
  const packagesIn = (keys: string[]) => keys.filter((k) => k !== ROOT_KEY && !own.has(k)).length;
  // The replayed attacks, the one that reaches furthest into this project first
  // (the list order stays as written while the counts are still coming).
  const attacks = INCIDENTS.map((inc) => ({ inc, reach: attackReach[inc.id] ? packagesIn(attackReach[inc.id]) : null }))
    .sort((a, b) => (b.reach ?? -1) - (a.reach ?? -1));
  const strongest = attacks[0]?.reach ? attacks[0] : null;
  // Offered when the attack on screen reaches little or nothing here.
  const strongerAttack = (id: string, reach: number) => strongest && strongest.inc.id !== id && strongest.reach! > reach
    ? <>The attack that reaches furthest here: <button className="link inline" onClick={() => void replay(strongest.inc)}>{strongest.inc.title}, {count(strongest.reach!, "package")}</button></>
    : null;
  const prod = scope === "prod";
  const top = people[0];
  const [todoOpen, setTodoOpen] = useState(false);
  const moreToggle = <button className="link more-toggle" aria-expanded={todoOpen} onClick={() => setTodoOpen((o) => !o)}>{todoOpen ? "Hide the files, accounts and commands" : "Show the files to copy, the accounts and the commands"}</button>;
  const [moreProjects, setMoreProjects] = useState(false);
  const [keySum, setKeySum] = useState<KeySummary | null>(null);
  const ka = keySum?.keys?.activity ?? null;
  // Accounts that publish none of the direct dependencies: found only by following the chains.
  const [beyondFor, setBeyondFor] = useState<{ stats: unknown; n: number } | null>(null);
  const beyond = beyondFor && beyondFor.stats === stats ? beyondFor.n : null;
  useEffect(() => {
    let live = true;
    if (!stats) return;
    void client.console(QUERIES.beyondDirect, false).then((r) => {
      const n = Number(r.table?.rows[0]?.[1]);
      if (live && Number.isFinite(n)) setBeyondFor({ stats, n });
    }).catch(() => {});
    return () => { live = false; };
  }, [client, stats]);
  const worldLine = (
    <p className="lede-world">
            Across all of npm, <strong>9 accounts can publish into half of its 17,124 high-impact packages</strong>, the ones with a million downloads a week or 500 dependents
            {" "}(<a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/small-world.md" target="_blank" rel="noreferrer">measured 3 Dec 2026</a>).
          </p>
  );
  // A package by name, with its version when the project installs more than one.
  const pkgLabel = (key: string) => {
    const name = bare(key);
    const versions = graph ? graph.packages.filter((p) => p.name === name).length : 1;
    return versions > 1 ? `${name} ${key.slice(name.length + 1)}` : name;
  };
  // Every view the reader opens from the first screen has a way back to it, at the top of the graph.
  const backToTop = top && focus && !(focus.kind === "person" && focus.person === top.person)
    ? <button type="button" className="link back-link" onClick={() => { setTab("accounts"); void showPerson(top.person); }}>← Back to {top.person}, the account that reaches furthest</button>
    : null;
  // The graph in the hero: whatever the reader opened last, or the account the headline names.
  const heroGraph: { title: string; spread: Spread } | null =
    focus?.kind === "person" && focus.publishes > 0 ? { title: `If the npm account ${focus.person} were taken over`, spread: focus.spread }
    : focus?.kind === "package" ? { title: `If ${pkgLabel(focus.key)} were compromised`, spread: focus.spread }
    : focus?.kind === "incident" && focus.replay.fresh.edges.length > 0 ? { title: focus.incident.title, spread: focus.spread }
    : null;
  // The replay in four plain steps, so the picture below needs no guessing.
  const story = ((): ReactNode[] | null => {
    if (focus?.kind !== "incident" || !graph || !focus.replay.fresh.edges.length || !focus.replay.fresh.affected.includes(ROOT_KEY)) return null;
    const whatIf = focus.incident.id === "what-if";
    const hit = [...new Set(focus.spread.targets.map(bare))];
    const names = hit.length > 3 ? `${hit.slice(0, 3).join(", ")} and ${hit.length - 3} more` : list(hit);
    const total = focus.incident.packages.length;
    // A package that turns red without asking for a poisoned package itself.
    const far = focus.spread.paths.find((p) => p.length >= 4);
    const via = far ? { who: bare(far[far.length - 3]), through: bare(far[far.length - 2]), end: bare(far[far.length - 1]) } : null;
    return [
      whatIf ? <>Suppose an attacker can publish for {names}, for example from a hijacked npm account.</> : focus.incident.how ?? <>An attacker gets malicious releases onto npm.</>,
      total > 1
        ? <>{total} packages get a poisoned version on npm. {graph.projectName} uses {hit.length === 1 ? "one of them" : `${hit.length} of them`}: <strong className="amber">{names}</strong>, the orange dot{hit.length === 1 ? "" : "s"}.</>
        : <>A poisoned version of <strong className="amber">{names}</strong>, the orange dot, goes onto npm. {graph.projectName} uses it.</>,
      <>On a fresh install, every package that uses {hit.length === 1 ? names : "one of them"} downloads the poisoned version and runs its code as part of its own. {packagesIn(focus.replay.fresh.affected) === 1 ? <>That dot turns <strong className="redtext">red</strong>.</> : <>Those dots turn <strong className="redtext">red</strong>, one step at a time: {count(packagesIn(focus.replay.fresh.affected), "package")} in all. The picture draws the ones on the shortest chains.</>}{via && via.who !== graph.projectName ? <> A package does not have to use {via.end} itself: {via.who}, for example, only uses {via.through}, which uses {via.end}.</> : null}</>,
      <>{graph.projectName}, the ringed dot marked "your project", installs {packagesIn(focus.replay.fresh.affected) === 1 ? "it" : "all of them"}, so the attacker's code {whatIf ? "runs" : "would have run"} in {graph.projectName}.</>,
    ];
  })();
  useEffect(() => {
    if (!top || !graph || noAccounts || focus) return;
    autoFocus.current = true;
    void showPerson(top.person);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [top?.person, graph, scope, noAccounts]);
  // The direct dependency that alone brings in the most accounts.
  const loner = trust.reduce<TrustRow | undefined>((best, r) => (r.only.length > (best?.only.length ?? 0) ? r : best), undefined);

  return (
    <main>
      <a className="skip" href="#graph">Skip to the graph</a>
      <header className="brand">
        <a className="mark" href="./" aria-label="Keyholders, start page">
          <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="11" cy="16" r="6.5" fill="none" stroke="#e3b04b" strokeWidth="3.2" /><path d="M17.5 16h11M24.5 16v5.5M28.5 16v4" stroke="#e3b04b" strokeWidth="3.2" strokeLinecap="round" fill="none" /></svg>
          Keyholders
        </a>
        <a className="brand-engine" href="https://relatedb.ai" target="_blank" rel="noreferrer" aria-label="runs on Relate by Neo4j"><span className="be-long">runs on </span>Relate<span className="be-long"> by Neo4j</span></a>
        <nav aria-label="Project links">
          <a className="nav-wide" href="#keyring">Accounts</a>
          <a className="nav-wide" href="#attacks">Attacks</a>
          <a href="#ask-part">Ask<span className="nav-long"> the graph</span></a>
          <a href="https://github.com/WenjaDebug/blast-radius" target="_blank" rel="noreferrer">GitHub</a>
        </nav>
      </header>
      <div className="loader scope-bar">
        <form className="repo" onSubmit={(e) => { e.preventDefault(); if (typed.current.trim()) void loadRepo(typed.current); else void loadRepo(PLACEHOLDER_REPO); /* an empty box loads the example its placeholder names */ }}>
          <label htmlFor="repo">Check your own project</label>
          <div className="repo-row">
            <RepoBox value={repoInput} onType={(v) => { typed.current = v; }} />
            <button type="submit" className="check">Check</button>
          </div>
          <div className={moreProjects ? "try open" : "try"}>
            <span className="hint">Or open one:</span>
            {REPOS.filter((r) => r.chip !== false && r.repo !== DEFAULT_REPO).slice(0, moreProjects ? 99 : 3).map((r) => (
              <button key={r.repo} type="button" className="chip" title={r.repo} onClick={() => void loadRepo(r.repo)}>{r.title}</button>
            ))}
            {moreProjects && <button type="button" className="chip" title={DEFAULT_REPO} onClick={() => void loadRepo(DEFAULT_REPO)}>Node-RED</button>}
            {moreProjects && <button type="button" className="chip" onClick={() => void loadExample(EXAMPLE.id)}>Example web shop</button>}
            {!moreProjects && <button type="button" className="link more-projects" onClick={() => setMoreProjects(true)}>More examples, or upload a lockfile</button>}
          </div>
          <p className="hint drop" hidden={!moreProjects}>
            Or drop a <code>package-lock.json</code>, <code>pnpm-lock.yaml</code>, <code>bun.lock</code> or <code>yarn.lock</code> (with its <code>package.json</code>) anywhere on this page, or{" "}
            <label className="file">choose one<input type="file" multiple accept=".json,.yaml,.yml,.lock,application/json" onChange={(e) => e.target.files?.length && void loadFile([...e.target.files])} /></label>.
            Your file never leaves the browser.
          </p>
        </form>
        {!engine.ready && (
          <p className={status ? "status engine" : "hint engine"}>
            {status ? "Waiting for Relate, the graph database that runs in your browser" : "Loading Relate, the graph database that runs in your browser"}{" "}
            (about 3 MB):{" "}
            <progress value={engine.loaded} max={engine.total} aria-label="Relate download" /> {Math.round((100 * engine.loaded) / engine.total)}%
          </p>
        )}
        {status && (
          <p className="status" role="status">
            {status}
            {loading && <> <button type="button" className="small cancel" onClick={() => loading.abort()}>Cancel</button></>}
          </p>
        )}
        {tip && !error && <p className="tip" role="status">{tip}{tipExamples && <> For example:{" "}{["louislam/uptime-kuma", "https://github.com/jellyfin/jellyfin-web", "express"].map((x) => <button key={x} type="button" className="chip" onClick={() => { setTipExamples(false); setTip(""); void loadRepo(x); }}>{x}</button>)}</>}{repoHits.length > 0 && <> On GitHub with that name:{" "}{repoHits.map((h) => <button key={h} type="button" className="chip" onClick={() => void loadRepo(h)}>{h}</button>)}</>} <button type="button" className="link" onClick={() => setTip("")}>Dismiss</button></p>}
        {error && <p className="error" role="alert">{error}{repoHits.length > 0 && <> On GitHub with that name:{" "}{repoHits.map((h) => <button key={h} type="button" className="chip" onClick={() => void loadRepo(h)}>{h}</button>)}</>}{!graph && <> <button type="button" className="link inline" onClick={() => { setError(""); void loadRepo(DEFAULT_REPO); }}>Open the Node-RED example instead</button></>}</p>}
        {warning && <p className="error">{warning}</p>}
      </div>
      <section className="stage" aria-live="polite">
        <div className="stage-info">
          <h1>Who can ship code into your app?</h1>
          {stats && graph && top && !noAccounts ? (
            <>
              <p className="lede short">Every package your app installs can be changed by the people who publish it. Keyholders counts those accounts for your project and shows what one stolen login could reach.</p>
              <p className="count">
                <span className="big"><CountUp value={stats.people} /></span>
                <span className="count-text">
                  {stats.people === 1 ? "npm account can" : "npm accounts can"} publish code that <strong>{graph.projectName}</strong> runs{prod ? " in production" : allStats?.prod.packages ? ", dev tools included" : " as dev tools"}.
                </span>
              </p>
              {beyond !== null && beyond > 0 && directCount > 0
                ? <p className="stage-note stage-proof"><strong>{beyond.toLocaleString("en")}</strong> of them {beyond === 1 ? "publishes" : "publish"} nothing you chose yourself. {beyond === 1 ? "It comes" : "They come"} in through the packages your packages depend on.</p>
                : <p className="stage-note"><code>npm audit</code> lists none of them: it reports known vulnerabilities, not who can publish.</p>}
              {!ka && keySum?.pending && <p className="stage-note stage-keys pending">Reading when each account last released…</p>}
              {ka && ka.accounts > 0 && (
                <p className="stage-note stage-keys">
                  <button className="link inline" onClick={() => setTab("keys")}><strong>{ka.asleep + ka.never}</strong></button> {ka.asleep + ka.never === 1 ? "has" : "have"} not released any of that code in two years, or ever.
                </p>
              )}
              {source && (
                <p className="showing">
                  <span className="showing-tag">{source.kind === "file" ? "Your file" : source.kind === "repo" && !source.snapshot ? "Live from npm" : "Example"}</span>{" "}
                  {source.kind === "example" ? <>a made-up web shop</>
                    : source.snapshot ? <><a href={source.home} target="_blank" rel="noreferrer">{REPOS.find((r) => r.repo === source.snapshot!.repo)?.title.replace(/ \(.*\)$/, "") ?? source.label}</a>, a real open-source project</>
                    : <>{source.label}</>}
                </p>
              )}
              {source?.kind === "file" && (
                <p className="stage-note live-note">Counted live: the browser reads the maintainers listed on each package's latest release, and that list can include accounts npm's exact publish lists leave out, so the number can be higher than the command-line tool gives for the same lockfile. The examples above use npm's exact lists: Node-RED's own lockfile, uploaded, shows more accounts than the 169 of its example.</p>
              )}
              {source?.kind === "repo" && !source.snapshot && !source.label.startsWith("npm install ") && REPOS.some((r) => source.home?.includes(r.repo)) && (
                <p className="stage-note live-note">Counted live, so the number is higher than in the stored example: the browser can only read the maintainers listed on each package's latest release, and that list can include accounts npm's exact publish lists leave out.</p>
              )}
              <p className="hero-actions">
                <button onClick={() => { setTab("attacks"); void replay(strongest?.inc ?? PHISHING); }}>Replay a real attack</button>
                {focus && !(focus.kind === "person" && focus.person === top.person) && <button className="ghost" onClick={() => { setTab("accounts"); void showPerson(top.person); }}>Back to the start</button>}
              </p>
            </>
          ) : (
            <>
              <p className="lede">
                Every package your app installs can be changed by the people who publish it. Keyholders counts those accounts for your project and shows what one stolen login could reach.
              </p>
              {stats && graph && allStats && people.length === 0 && !noAccounts && !status && (
                <p className="count">
                  <span className="big">0</span>
                  <span className="count-text">
                    npm accounts can publish code that <strong>{graph.projectName}</strong> runs{prod ? " in production" : ""}: nothing it installs{prod ? " for production" : ""} comes from npm.
                    {prod && allStats.all.packages > allStats.prod.packages && <> Its dev tools do: <button className="link inline" onClick={() => void switchScope("all")}>count them too</button>.</>}
                  </span>
                </p>
              )}
            </>
          )}
        </div>
        <div className="stage-graph" id="graph" tabIndex={-1}>
          {heroGraph && graph ? (
            <>
              {backToTop}
              <h2 className="hero-graph-title">{heroGraph.title}</h2>
              {focus?.kind === "package" && stats && (
                <p className="hero-graph-sub">
                  <strong>{(focus.blast.dependents + 1).toLocaleString("en")} of {count(stats.packages, "package")}</strong> would run the attacker's code: {bare(focus.key)} itself and {count(focus.blast.dependents, "package")} that {focus.blast.dependents === 1 ? "depends" : "depend"} on it{focus.blast.projectAffected ? <>, and with them {graph.projectName}</> : null}.
                </p>
              )}
              {focus?.kind === "person" && stats && (
                <p className="hero-graph-sub">
                  <strong>{packagesIn(focus.affected).toLocaleString("en")} of {count(stats.packages, "package")}</strong> would run the attacker's code{top && focus.person === top.person && stats.people > 1 && stats.packages > 1 ? ". No other account here reaches further." : "."}
                </p>
              )}
              {focus?.kind === "incident" && focus.replay.fresh.edges.length > 0 && (
                <p className="hero-graph-sub">
                  {focus.replay.fresh.affected.includes(ROOT_KEY)
                    ? <><strong>{count(packagesIn(focus.replay.fresh.affected), "package")}</strong> would {focus.incident.id === "what-if" ? "load" : "have loaded"} the poisoned {focus.spread.targets.length === 1 ? bare(focus.spread.targets[0]) : "releases"} and run {focus.spread.targets.length === 1 ? "its" : "their"} code after a fresh install, through {focus.directFresh.length > 4 ? `${focus.directFresh.slice(0, 3).map(bare).join(", ")} and ${focus.directFresh.length - 3} more of your direct dependencies` : list(focus.directFresh.map(bare))}. With the lockfile and <code>npm ci</code>: none.</>
                    : <>A fresh install would have pulled the malware into {count(focus.replay.fresh.affected.length, "package")}, {focus.replay.fresh.affected.length === 1 ? "not one" : "none of them"} used by the project.</>}
                </p>
              )}
              {focus?.kind === "incident" && focus.incident.id !== "what-if" && (() => {
                const reach = focus.replay.fresh.affected.includes(ROOT_KEY) ? packagesIn(focus.replay.fresh.affected) : 0;
                const other = reach > 0 && reach <= 3 ? strongerAttack(focus.incident.id, reach) : null;
                return other ? <p className="hint attack-small">Only {reach === 1 ? "one package" : `${reach} packages`} here would have run it, so the picture is small. {other}</p> : null;
              })()}
              <Suspense fallback={<p className="hint">Drawing the graph…</p>}><OrbitGraph view={graphView} own={own} total={stats?.packages ?? 0} spread={heroGraph.spread} projectName={graph.projectName} onSelect={showPackage} maxHeight={Math.max(340, Math.min(560, window.innerHeight - 380))} /></Suspense>
              {story && (
                <><p className="story-title">What the picture shows, step by step</p>
                <ol className="steps story">
                  {story.map((line, i) => <li key={i}>{line}</li>)}
                </ol></>
              )}
              <p className="stage-foot">
                <a href={focus?.kind === "incident" ? "#attack-detail" : "#focus"}>{focus?.kind === "incident" ? (focus.incident.id === "what-if" ? "What would stop it" : "What happened, and what would have stopped it") : "The details behind this graph"} ↓</a>
                {allStats && loadMs !== null && <span className="stage-engine">Relate {__RELATE_VERSION__} (WebAssembly) in this tab · {count(allStats.all.packages, "package")} · {Math.round(loadMs).toLocaleString("en")}&nbsp;ms</span>}
              </p>
            </>
          ) : focus && graph ? (
            // Something is open that has no graph to draw: say so, instead of a placeholder that looks like loading.
            <div className="stage-empty">
              {backToTop}
              {focus.kind === "incident" && <div className="stage-empty-mark" aria-hidden="true">0</div>}
              {focus.kind === "trust" && focus.row.only.length > 0 && <div className="stage-empty-mark trust-mark" aria-hidden="true">−{focus.row.only.length}</div>}
              <h2 className="hero-graph-title">{focus.kind === "incident" ? focus.incident.title : focus.kind === "trust" ? `What you trust through ${focus.row.name}` : focus.kind === "person" ? `The npm account ${focus.person}` : "Nothing to draw"}</h2>
              <p className="hero-graph-sub">
                {focus.kind === "incident"
                  ? <>Good news: {graph.projectName} {focus.incident.id === "what-if" ? "would be" : "would have been"} safe. No package in it accepts {focus.incident.packages.length === 1 ? "this version" : "these versions"}{prod ? " in production" : ""}, so a fresh install pulls nothing in and there is no chain to draw.{focus.incident.id !== "what-if" && strongerAttack(focus.incident.id, 0) ? <> {strongerAttack(focus.incident.id, 0)}</> : focus.incident.id !== "what-if" && attacks.every((a) => a.reach === 0) ? <> None of the {attacks.length} replayed attacks reaches {graph.projectName}; <a href="#attacks">test your own what-if</a> with any package it uses.</> : null}{focus.incident.id === "what-if" && (() => {
                      // Say which versions would be picked up, so the reader can try one that is.
                      const name = focus.incident.packages[0].name;
                      const names = new Map(graph.packages.map((p) => [p.key, p.name]));
                      const ranges = [...new Set(graph.edges.filter(([, b, , kind]) => names.get(b) === name && (!prod || kind !== "dev")).map(([, , r]) => r).filter((r): r is string => !!r && !!semver.validRange(r)))];
                      const tried = focus.incident.packages[0].badVersion;
                      const sv = suggestVersion(graph.packages, name);
                      const next = sv && sv !== tried && ranges.some((r) => semver.satisfies(sv, r)) ? sv : null;
                      if (!ranges.length) return null;
                      return <> The packages that use {name} ask for {ranges.length > 3 ? `${ranges.slice(0, 3).join(", ")} and ${ranges.length - 3} other ${ranges.length - 3 === 1 ? "range" : "ranges"}` : list(ranges)}{next ? <>; a release such as <button className="link inline" onClick={() => { setWiName(name); setWiVersion(next); void replay(whatIfIncident(name, next)); }}>{name} {next}</button> would be pulled in</> : null}.</>;
                    })()}</>
                  : focus.kind === "person" ? <>This account can publish none of the packages counted here.</>
                  : focus.kind === "trust" ? <>{focus.row.name} brings in <strong>{count(focus.row.accounts, "account")}</strong> through {count(focus.row.packages, "package")}{focus.row.only.length > 0 ? <>. {focus.row.only.length === focus.row.accounts ? "All of them" : `${focus.row.only.length} of them`} would be gone if you dropped it, because no other dependency brings {focus.row.only.length === 1 ? "that account" : "them"} in</> : <>, and every one of them also comes in through another dependency, so dropping it alone would not lower the count</>}.</>
                  : <>Nothing to draw here.</>}
              </p>
              {focus.kind === "trust" && focus.row.only.length > 0 && (
                <ul className="trust-only">
                  {focus.row.only.slice(0, 12).map((p) => <li key={p}><button className="link inline" onClick={() => void showPerson(p)}>{p}</button></li>)}
                  {focus.row.only.length > 12 && <li>and {focus.row.only.length - 12} more</li>}
                </ul>
              )}
              <p className="stage-foot">{focus.kind === "trust" && fix?.steps.some((st) => st.name === focus.row.name) ? <a href="#fix-plan">Try it without {focus.row.name} ↓</a> : null}<a href={focus.kind === "incident" ? "#attack-detail" : "#focus"}>The details ↓</a></p>
            </div>
          ) : stats && graph && !status && engine.ready && !noAccounts && people.length === 0 ? (
            <div className="stage-empty">
              <div className="stage-empty-mark" aria-hidden="true">0</div>
              <h2 className="hero-graph-title">No npm account to draw</h2>
              <p className="hero-graph-sub">Nothing {graph.projectName} installs{prod ? " for production" : ""} is published on npm, so no account there can ship code into it.</p>
            </div>
          ) : (status || !engine.ready || (stats && !noAccounts)) ? <KeyRing people={[]} total={0} project="" onPick={() => {}} /> : null}
        </div>
        {stats && graph && top && !noAccounts && (
          <aside className="stage-panel">
            <div className="tabs" role="tablist">
              {(["accounts", "attacks", "keys", "fix", "cypher"] as const).map((t) => (
                <button key={t} id={`tab-${t}`} role="tab" aria-selected={tab === t} aria-controls="stage-tabpanel" className={tab === t ? "tab on" : "tab"} onClick={() => setTab(t)}>{t === "accounts" ? "Accounts" : t === "attacks" ? "Attacks" : t === "keys" ? "Keys" : t === "fix" ? "Fix" : "Cypher"}</button>
              ))}
            </div>
            {tab === "accounts" && (
              <div className="tab-body" role="tabpanel" id="stage-tabpanel" aria-labelledby={`tab-${tab}`}>
                <p className="hint">The accounts that reach furthest into {graph.projectName}. Pick one to draw what a takeover would reach.</p>
                <ol className="pick-list">
                  {people.slice(0, typeof window !== "undefined" && window.innerWidth >= 1000 && window.innerHeight >= 860 ? 9 : 7).map((r, i) => (
                    <li key={r.person}>
                      <button className={focus?.kind === "person" && focus.person === r.person ? "pick on" : "pick"} style={barStyle(r.reach, people[0].reach)} onClick={() => void showPerson(r.person)}>
                        <span className="pick-rank">#{i + 1}</span><span className="pick-name">{r.person}</span><span className="pick-num">{count(r.reach, "package")}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                <p className="hint"><a href="#keyring">{stats.people === 1 ? "The one account" : `All ${count(stats.people, "account")}`} ↓</a></p>
              </div>
            )}
            {tab === "attacks" && (
              <div className="tab-body" role="tabpanel" id="stage-tabpanel" aria-labelledby={`tab-${tab}`}>
                <p className="hint">Three real npm takeovers, replayed on this project's graph, the one that reaches furthest here first.</p>
                <ol className="pick-list">
                  {attacks.map(({ inc, reach }) => (
                    <li key={inc.id}>
                      <button className={focus?.kind === "incident" && focus.incident.id === inc.id ? "pick tall on" : "pick tall"} onClick={() => void replay(inc)}>
                        <span className="pick-name">{inc.title}</span>
                        <span className="pick-sub">{inc.packages.length === 1 ? inc.packages[0].name : `${inc.packages.length} packages poisoned on npm`}, online for {inc.window}</span>
                        {reach !== null && <span className={reach ? "pick-reach" : "pick-reach safe"}>{reach ? `Here: ${count(reach, "package")} would have run it` : `Would not have reached ${graph.projectName}`}</span>}
                      </button>
                    </li>
                  ))}
                </ol>
                <p className="hint"><a href="#attacks">Or test your own what-if ↓</a></p>
              </div>
            )}
            {tab === "keys" && !(ka && keySum?.keys) && (
              <div className="tab-body" role="tabpanel" id="stage-tabpanel" aria-labelledby={`tab-${tab}`}>
                {keySum?.pending ? <p className="hint">Reading when each account last released…</p> : (
                  <p className="hint">
                    Which keys are still in use needs the release history of every package, one large npm request each, so the page carries it only for the example projects.
                    For this project, the command-line tool prints the sleeping keys: <code>keyholders package-lock.json</code>. <a href="#keys">Sleeping keys ↓</a>
                  </p>
                )}
              </div>
            )}
            {tab === "keys" && ka && keySum?.keys && (
              <div className="tab-body" role="tabpanel" id="stage-tabpanel" aria-labelledby={`tab-${tab}`}>
                <p className="hint">A key is an account's right to publish a package. {ka.active} of the {count(ka.accounts, "account")} that hold one here {ka.active === 1 ? "has" : "have"} used it in the last two years. An unused key is an unwatched one. The unused ones with the widest reach:</p>
                <div className="kh-split" role="img" aria-label={`${ka.active} in use, ${ka.asleep} asleep, ${ka.never} never used`}>
                  <span className="kh-active" style={{ flexGrow: ka.active }}>{ka.active} in use</span>
                  <span className="kh-asleep" style={{ flexGrow: ka.asleep }}>{ka.asleep} asleep</span>
                  <span className="kh-never" style={{ flexGrow: ka.never }}>{ka.never} never used</span>
                </div>
                <ol className="pick-list">
                  {keySum.keys.sleeping.slice(0, 4).map((k) => (
                    <li key={k.person}>
                      <button className={focus?.kind === "person" && focus.person === k.person ? "pick tall on key" : "pick tall key"} onClick={() => void showPerson(k.person)}>
                        <span className="pick-name">{k.person}</span><span className="pick-sub">{k.state === "never" ? "never released here" : `last release here: ${k.last?.slice(0, 4)}`} · its code runs in {count(k.reach, "package")}</span>
                      </button>
                    </li>
                  ))}
                </ol>
                {keySum.takeovers > 0 && <p className="hint">The release guard checks every new release against this history (who released it before, with which build record): on the day of the attack it flags <strong>{keySum.hit} of {keySum.takeovers}</strong> real takeovers it had never seen. <a href="#keys">Sleeping keys and the guard ↓</a></p>}
              </div>
            )}
            {tab === "fix" && (
              <div className="tab-body" role="tabpanel" id="stage-tabpanel" aria-labelledby={`tab-${tab}`}>
                {fix && fix.steps.length > 0 && directCount > 1 ? (
                  <>
                    <p className="hint">The changes that cut the most accounts, recounted by Relate after each step. <a href="#fix-plan">Try them on the graph ↓</a></p>
                    <ol className="fix-mini">
                      {fix.steps.map((st, i) => (
                        <li key={st.key}><span>Replace or drop {(() => { const row = trust.find((r) => r.name === st.name); return row ? <button className="link inline" onClick={() => setFocus({ kind: "trust", row })}><code>{st.name}</code></button> : <code>{st.name}</code>; })()}</span><strong>{i === 0 ? fix.accountsBefore : fix.steps[i - 1].accountsAfter} → {st.accountsAfter}</strong></li>
                      ))}
                    </ol>
                  </>
                ) : <p className="hint">No single dependency stands out here.</p>}
                {loner && directCount > 1 && <p className="hint"><button className="link inline" onClick={() => setFocus({ kind: "trust", row: loner })}>{loner.name}</button> alone brings in {count(loner.only.length, "account")} that no other dependency does.</p>}
                <p className="hint">Against any account: let new releases wait a few days, and {noLock ? "commit a lockfile and install from it" : "install from the lockfile"}. <a href="#defences">All defences ↓</a></p>
              </div>
            )}
            {tab === "cypher" && (
              <div className="tab-body cypher-tab" role="tabpanel" id="stage-tabpanel" aria-labelledby={`tab-${tab}`}>
                <p className="hint">The statements behind this graph, as sent to Relate. <a href="#ask">Write your own ↓</a></p>
                <QueryPanel open title="Queries" names={focus?.kind === "incident" ? ["requestsFor", "upstreamOf"] : focus?.kind === "package" ? ["blastCount", "spreadPaths"] : ["personBlast", "spreadPaths"]} />
              </div>
            )}
          </aside>
        )}
      </section>
      {stats && graph && top && !noAccounts && (
        <>
        <ol className="how-line">
          <li>Keyholders reads the list of packages your project installs.</li>
          <li>It asks npm who can publish each one.</li>
          <li>It follows the chains to show what each account could reach.</li>
        </ol>
        <details className="more glossary" id="words">
          <summary>Words used on this page</summary>
          <dl>
            <dt>npm account</dt><dd>A login on npm, the registry JavaScript packages are downloaded from. Whoever holds it can publish new versions of its packages.</dd>
            <dt>Key</dt><dd>An account's right to publish one package.</dd>
            <dt>Package, dependency</dt><dd>A piece of code your project downloads. A direct dependency is one you chose; the rest are pulled in by those.</dd>
            <dt>Chain</dt><dd>The path from your project to a package, through the packages in between.</dd>
            <dt>Lockfile</dt><dd>The file that records the exact version of every package, for example <code>package-lock.json</code>. Installing from it (<code>npm ci</code>) gives you those versions and nothing newer.</dd>
            <dt>Fresh install</dt><dd>Installing without a lockfile, which takes the newest version that fits.</dd>
            <dt>CI, pull request</dt><dd>A pull request is a proposed change; CI is the set of automatic checks that run on it before it is merged.</dd>
            <dt>Provenance</dt><dd>A signed note on a release that says which repository and build produced it.</dd>
            <dt>Version range</dt><dd>The versions of a dependency a package accepts, for example "4.x". A new release inside the range is picked up by a fresh install.</dd>
            <dt>Release age</dt><dd>A setting that makes your package manager ignore versions younger than a few days.</dd>
            <dt>Install script</dt><dd>Code a package runs on your machine while it is being installed.</dd>
            <dt>Trusted publishing</dt><dd>A release uploaded by the project's build pipeline instead of from a person's login.</dd>
            <dt>Takeover</dt><dd>Someone else gets into an account and publishes in its name.</dd>
            <dt>Relate, Cypher</dt><dd>Relate is the graph database running in this tab; Cypher is its query language.</dd>
          </dl>
        </details>
        <div className="part" id="keyring"><h2 className="part-kicker">The accounts</h2><span className="part-sub">Every account that can publish into this project, and what one of them could reach</span></div>
        <section className="ring-band">
          <KeyRing people={people} total={stats.packages} project={graph.projectName || "your project"} highlight={focus?.kind === "person" ? focus.person : top.person} onPick={(p) => void showPerson(p)} />
          <div className="ring-text">
            <h2>{stats.people === 1 ? "The one account" : `All ${count(stats.people, "account")}, one dot each`}</h2>
            <p className="hint">Pick one to draw its graph above.</p>
            {worldLine}
          </div>
        </section>
        </>
      )}

      <div ref={focusBox} id="focus" />
      {focus?.kind === "package" && graph && (
        <section className="focus">
          <h2>If <code>{focus.key}</code> is compromised</h2>
          {focus.blast.projectAffected ? (
            <p>
              Your project runs its code{focus.blast.dependents === 0 ? ", and no other package does" : <>, and so {focus.blast.dependents === 1 ? "does" : "do"} {count(focus.blast.dependents, "other package")}</>}.{" "}
              {focus.blast.affectedDirect.length === 1 && focus.blast.affectedDirect[0] === focus.key
                ? "It is one of your direct dependencies."
                : <>It comes in through {focus.blast.affectedDirect.length} of your direct {noun(focus.blast.affectedDirect.length, "dependency", "dependencies")}: {focus.blast.affectedDirect.map(name).join(", ")}.</>}
            </p>
          ) : (
            <p>It is in the lockfile, but nothing your project depends on uses it, so a compromise would not reach your code.</p>
          )}
          {focus.why.length > 0 && (
            <>
              <h3>Why is it installed?</h3>
              <ul>{focus.why.map((p, i) => <li key={i}>{p.map(name).join(" → ")}</li>)}</ul>
            </>
          )}
          {focus.blast.projectAffected && <WithoutPanel pkg={focus.key} load={loadWithout} stamp={scope} onPerson={(a) => void showPerson(a)} />}
          <QueryPanel names={["blastCount", "blastDirect", "whyPaths", "spreadPaths", "spreadEdges"]} />
        </section>
      )}

      {focus?.kind === "trust" && stats && (
        <section className="focus">
          <h2>What you trust through <code>{focus.row.name}</code></h2>
          <p>
            Installing {focus.row.name} brings {focus.row.packages === 1 ? "only itself" : `${focus.row.packages} packages, itself included`}.{" "}
            {count(focus.row.accounts, "npm account")} can publish {focus.row.packages === 1 ? "it" : "one of them"}.
          </p>
          {focus.row.only.length > 0 ? (
            <>
              <p className="headline">
                <strong>{focus.row.only.length} of them</strong> come in only through {focus.row.name}: none of your other dependencies brings
                them in. They are {Math.round((100 * focus.row.only.length) / stats.people)}% of the {count(stats.people, "account")} your project trusts.
              </p>
              <p className="accounts">
                {focus.row.only.map((a) => (
                  <button key={a} className="link" onClick={() => void showPerson(a)}>{a}</button>
                ))}
              </p>
              <p className="hint">Tap an account to see everything it could reach. This says nothing about the people themselves.</p>
            </>
          ) : (
            <p>Each of them also comes in through another of your dependencies.</p>
          )}
          <QueryPanel names={["trustByDirect"]} note="One query for all direct dependencies: collect each one's accounts, then keep the accounts that appear in only one list." />
        </section>
      )}

      {focus?.kind === "person" && graph && (
        <section className="focus">
          <h2>If the npm account <code>{focus.person}</code> were taken over</h2>
          {focus.publishes > 0 ? (
            <p>
              <code>{focus.person}</code> can publish {focus.publishes === 1 ? "one of the package versions" : `${focus.publishes} of the package versions`} you install. Counting everything that depends on {noun(focus.publishes, "it", "them")},{" "}
              {count(packagesIn(focus.affected), "package")}{focus.affected.includes(ROOT_KEY) ? ", and your project," : ""} would run whatever it publishes.
            </p>
          ) : (
            <p>It is not on the publish list of any of your packages today, so a takeover now would not reach them.</p>
          )}
          {world && (() => {
            const r = world.accounts[focus.person];
            return (
              <p className="world-line">
                {r ? <>Across npm, this account can publish into <strong>{r[0].toLocaleString("en")} of the {world.highImpact.toLocaleString("en")}</strong> packages npm calls high-impact (they install something it publishes), rank {r[1]} of all accounts{world.half.includes(focus.person) ? <>, and one of the {world.half.length} accounts that together reach half of them</> : null}.</> : <>Across npm, this account reaches fewer than 50 of the {world.highImpact.toLocaleString("en")} packages npm calls high-impact.</>}
                {" "}<a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/small-world.md" target="_blank" rel="noreferrer">How we counted ({day(world.takenAt)})</a>
              </p>
            );
          })()}
          {focus.uploaded.uploaded > 0 && (
            <p>
              It uploaded {focus.uploaded.uploaded === 1 ? "one of the versions" : `${focus.uploaded.uploaded} of the versions`} you run
              {focus.uploaded.bare === focus.uploaded.uploaded ? ", none of them with provenance" : focus.uploaded.bare > 0 ? `, ${focus.uploaded.bare} without provenance` : ", all with provenance"}.
              {focus.uploaded.uploaded !== focus.publishes ? " That counts past uploads, so it differs from what the account can publish today." : ""}
            </p>
          )}
          {focus.publishes > 0 && <RoutesPanel noLock={noLock} account={focus.person} load={loadRoutes} stamp={scope} onPackage={showPackage} />}
          {focus.publishes > 0 && <TakeoverPanel account={focus.person} run={(a) => client.takeover(a)} reach={packagesIn(focus.affected)} publishes={focus.publishes} frozen={advice(graph?.manager).frozen} noLock={noLock} />}
          <QueryPanel names={["maintained", "personBlast", "spreadPaths", "uploadedBy"]} />
        </section>
      )}



      {stats && graph && (
        <>
        <div className="part" id="defences"><h2 className="part-kicker">What you can do about it</h2><span className="part-sub">Defences worked out from this project's graph</span></div>
        <section className="answer">
          {source && (
            <p className="source">
              {source.kind === "example" ? "Showing the example: a made-up Next.js web shop with 30 direct dependencies (18 for production, 12 dev tools), resolved by npm." : source.kind === "repo" && source.snapshot ? <>Showing <a href={source.home} target="_blank" rel="noreferrer">{source.label}</a> at commit {source.snapshot.commit.slice(0, 7)}, with npm's exact publish rights as of {day(source.snapshot.takenAt)}. <button className="link" onClick={() => void loadRepo(source.snapshot!.repo, true)}>Load today's version live</button></> : source.kind === "repo" && source.label.startsWith("npm install ") ? <>Showing what <a href={source.home} target="_blank" rel="noreferrer"><code>{source.label}</code></a> brings into a project, the versions a fresh install picks today.</> : source.kind === "repo" ? <>Showing <a href={source.home} target="_blank" rel="noreferrer">{source.label}</a>, from its committed <a href={source.url} target="_blank" rel="noreferrer">{source.url?.split("/").pop()}</a>.</> : <>Showing your file <code>{source.label}</code>.</>}
              {source.note && <> {source.note}</>}
              {source.workspace && !workspaces.length && <> Counting only the workspace <code>{source.workspace}</code>, the folder in your link, from the monorepo's lockfile.</>}
              {workspaces.length > 1 && (
                <span className="workspaces">
                  {" "}{source.workspace ? `Counting one of the ${workspaces.length} workspaces of this monorepo:` : `Counting all ${workspaces.length} workspaces of this monorepo, including any docs or example packages. To count one, pick it:`}{" "}
                  <select aria-label="Workspace to count" value={workspaces.find((w) => w.name === source.workspace)?.key ?? ""} disabled={devPending} onChange={(e) => pickWorkspace(e.target.value)}>
                    <option value="">all {workspaces.length} workspaces</option>
                    {workspaces.map((w) => <option key={w.key} value={w.key}>{w.name}</option>)}
                  </select>
                </span>
              )}
            </p>
          )}
          {noAccounts && (
            <p className="headline">
              npm could not be reached from this browser, and the bundled snapshot does not know these packages, so there are no accounts to count yet. The package chains and the replay below still work. Try again in a few minutes, or pick one of the projects above.
            </p>
          )}
          {accountNote && !noAccounts && <p className="note account-note">{accountNote}</p>}
          {allStats!.all.packages !== allStats!.prod.packages && <div className="scope" role="group" aria-label="Which packages to count">
            <button className={prod ? "on" : ""} aria-pressed={prod} disabled={!!switching} onClick={() => void switchScope("prod")}>
              Production ({allStats!.prod.packages}{switching === "prod" ? ", counting…" : ""})
            </button>
            <button className={!prod ? "on" : ""} aria-pressed={!prod} disabled={devPending || !!switching} onClick={() => void switchScope("all")}>
              Everything, with dev tools ({allStats!.all.packages}{devPending ? ", looking up accounts…" : switching === "all" ? ", counting…" : ""})
            </button>
          </div>}
          {top && !noAccounts && (
            <div className={todoOpen ? "todo open" : "todo"}>
              {policy && directCount > 1 && <PolicyPanel policy={policy} scopeLabel={prod ? "production" : "direct"} />}
              {policy && directCount > 1 && moreToggle}
              {fix && directCount > 1 && <FixPanel onPerson={(p) => void showPerson(p)} key={`${scope}:${fix.accountsBefore}:${fix.steps.map((s) => s.key).join(",")}`} plan={fix} scopeLabel={prod ? "in production" : "in the project"} measured={prod ? measured : null} recount={(removed) => client.recount(removed)} />}
              {fix && directCount > 1 && <NarrowPoints load={loadNarrow} stamp={fix} onPackage={showPackage} pin={advice(graph?.manager).pin} />}
              {scripts && <InstallPanel scripts={scripts} scopeLabel={prod ? "in production" : "in the project"} manager={graph?.manager} />}
              <h3 className="tips-title">Defences that work against any account</h3>
              <ul>
                <li>
                  <details className="defence-tip"><summary><strong>See new accounts before they land.</strong></summary><span className="defence-tip-body"> The Keyholders GitHub Action fails a pull request that adds an account that can publish code you run
                  (steps among the policy files above; the command line in <a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/cli.md" target="_blank" rel="noreferrer">docs/cli.md</a>). {source?.kind === "example" ? <button className="link inline" onClick={() => { compareExample(); document.getElementById("diff")?.scrollIntoView({ behavior: "smooth" }); }}>Try it on the example</button> : <a href="#diff">Try the diff here</a>}.</span></details>
                </li>
                <li>
                  <details className="defence-tip"><summary><strong>Install only what you reviewed.</strong></summary><span className="defence-tip-body"> Commit <code>{advice(graph?.manager).lockfile}</code> and use <code>{advice(graph?.manager).frozen}</code> in CI and deploys, so
                  a new release reaches you only through an update you can see.</span></details>
                </li>
                <li>
                  <details className="defence-tip"><summary><strong>Let new releases wait a few days.</strong></summary><span className="defence-tip-body"> {(() => { const a = advice(graph?.manager).age; return a ? <><code>{a.text(3).split("\n").pop()}</code> in <code>{a.file}</code> ({a.since}) skips versions younger than 3 days.</> : <>{advice(graph?.manager).name} has no setting for it; Renovate's <code>minimumReleaseAge</code> holds back update pull requests.</>; })()} The September 2025 releases were gone within hours:{" "}
                  <button className="link inline" onClick={() => void replay(PHISHING)}>replay it on this project</button>.</span></details>
                </li>
                <li>
                  <details className="defence-tip"><summary><strong>Check how the versions you run were published.</strong></summary><span className="defence-tip-body"> <code>npm audit signatures</code>{graph?.manager && graph.manager !== "npm" ? <> (it reads a <code>package-lock.json</code>, so run it in a copy resolved by npm)</> : null} verifies npm's signatures
                  {publishing && publishing.checked > 0 ? <> and the provenance of the {publishing.provenance === 1 ? "one version" : `${publishing.provenance} versions`} that {noun(publishing.provenance, "has", "have")} it</> : " and any provenance"}.</span></details>
                </li>
              </ul>
              {!(policy && directCount > 1) && moreToggle}
            </div>
          )}
        </section>
        </>
      )}


      {stats && graph && (
        <>
          <p className="stats">
            <strong>{graph.projectName}</strong>: {count(stats.packages, "package")}{prod ? " in production" : ", dev tools included"},{" "}
            {count(stats.dependencies, "dependency link")}, {count(stats.people, "npm account")}. The counts and rankings on this page are Cypher queries on Relate in your
            browser; <a href="#ask">ask your own</a>.
          </p>
          <details className="counting">
            <summary>How we count</summary>
            <ul className="points">
              <li>npm accounts are people and bots that can publish a package.</li>
              <li>{prod ? "Production leaves out dev tools (test runners, linters, build tools), which run on developer machines and in CI. Switch above to include them." : "Dev tools run on developer machines and in CI, not in production."}</li>
              {otherPlatforms > 0 ? <li>The lockfile is resolved for Linux x64, like a typical server or CI machine: {otherPlatforms} {otherPlatforms === 1 ? "build" : "builds"} for other operating systems and processors {otherPlatforms === 1 ? "is" : "are"} left out.</li> : null}
              {stats.bundled > 0 ? <li>{stats.bundled} of the packages ship inside another package (bundled dependencies). A new release of them changes nothing here until that package publishes again, so only its accounts count for them.</li> : null}
            </ul>
          </details>
          <div className="find">
            <label htmlFor="find">Find a package</label>
            <input id="find" type="search" placeholder="e.g. debug" value={search} autoComplete="off" onChange={(e) => void find(e.target.value)} />
            {found.length > 0 && (
              <ul className="found">
                {found.map((f) => (
                  <li key={f.key}><button className="link" onClick={() => { setFound([]); setSearch(""); showPackage(f.key); }}>{f.name} <span className="hint">{f.version}</span></button></li>
                ))}
              </ul>
            )}
            {search.trim() && found.length === 0 && <span className="hint"> Not in {prod ? "production" : "this lockfile"}.</span>}
          </div>
          <div className="part" id="attacks"><h2 className="part-kicker">Replay attacks</h2><span className="part-sub">Real npm takeovers, run on this project's graph</span></div>
          <section className="incidents">
            <p className="chapter-lead">Pick an attack. Keyholders checks which of your packages would have installed the poisoned release, and draws them above.</p>
            {attacks.map(({ inc }) => (
              <button key={inc.id} className="secondary" onClick={() => void replay(inc)}>{inc.title}</button>
            ))}
            <form className="whatif" onSubmit={(e) => { e.preventDefault(); runWhatIf(); }}>
              <span>Or test your own: what if</span>
              <input aria-label="Package" list="package-names" placeholder="package, e.g. debug" value={wiName} autoComplete="off" onChange={(e) => typeWhatIfName(e.target.value)} />
              <input aria-label="Malicious version" placeholder="version" value={wiVersion} onChange={(e) => setWiVersion(e.target.value)} size={9} />
              <span>were malicious?</span>
              <button className="secondary" type="submit" disabled={!wiName.trim()}>Simulate</button>
              <datalist id="package-names">{packageNames.map((n) => <option key={n} value={n} />)}</datalist>
            </form>
            {wiNote && <p className="hint" role="status">{wiNote}</p>}
          </section>
          {focus?.kind === "incident" && (
            <section className="focus" id="attack-detail">
              <h2>{focus.incident.title}</h2>
              {(() => { const [lead, ...rest] = focus.incident.summary.split(/(?<=[.])\s+(?=[A-Z])/); return <><p>{lead}</p>{rest.length > 0 && <ul className="points">{rest.map((x) => <li key={x}>{x}</li>)}</ul>}</>; })()}
              {focus.replay.byName.hits.length === 0 ? (
                <p>
                  {focus.incident.packages.length === 1 ? `${focus.incident.packages[0].name} is not` : focus.incident.packages.length === 2 ? "Neither of the 2 packages is" : `None of the ${focus.incident.packages.length} packages is`} in {prod ? "production" : "this project"}.
                  {focus.incident.tryOn && graph?.projectName !== focus.incident.tryOn.repo.split("/")[1] && <> It reaches production in {focus.incident.tryOn.title}: <button className="link inline" onClick={() => void loadRepo(focus.incident.tryOn!.repo).then(() => replay(focus.incident))}>replay it there</button>.</>}
                </p>
              ) : (
                <>
                  {focus.replay.fresh.edges.length === 0 && focus.replay.fresh.unknown > 0 ? (
                    <p>
                      <strong>This lockfile cannot say whether a fresh install would have pulled the malware.</strong> It records the version
                      ranges of {prod ? "production" : "this project"}'s own requests only (pnpm writes down the resolved version below that), and
                      none of those includes a bad version. See the worst case below.
                    </p>
                  ) : focus.replay.fresh.edges.length === 0 ? (
                    <p>
                      <strong>A fresh install would not {focus.incident.id === "what-if" ? "pull" : "have pulled"} the malware into {prod ? "production" : "this project"}.</strong> No package
                      here asks for a version range that includes one of the bad versions.
                    </p>
                  ) : focus.replay.fresh.affected.includes(ROOT_KEY) ? (
                    <p className="headline">
                      {focus.incident.id === "what-if" ? <>A fresh <code>npm install</code> while it is online would put the malware</> : <>A fresh <code>npm install</code> while the bad versions were online ({focus.incident.window.split(",")[0]}) would have put the malware</>}
                      {" "}into {prod ? "production" : "your project"} through <strong>{list(focus.directFresh.map(bare))}</strong>:{" "}
                      {focus.replay.fresh.affected.some((k) => k !== ROOT_KEY)
                        ? <>{count(packagesIn(focus.replay.fresh.affected), "package")} would {focus.incident.id === "what-if" ? "run" : "have run"} it.</>
                        : <>your project asks for it directly, so your own code would {focus.incident.id === "what-if" ? "load" : "have loaded"} it.</>}
                    </p>
                  ) : (
                    <p className="headline">
                      A fresh <code>npm install</code> while the bad versions were online ({focus.incident.window.split(",")[0]}) would have pulled the malware
                      into {count(focus.replay.fresh.affected.length, "package")}, but {focus.replay.fresh.affected.length === 1 ? "it is not" : "none of them is"} used by your project.
                    </p>
                  )}
                  {focus.replay.fresh.edges.length > 0 && <p className="hint">
                    Why only {count(packagesIn(focus.replay.fresh.affected), "package")}: a package gets the poisoned version only if it asks for a version range that includes it. {focus.replay.fresh.edges.length === 1 ? "One place in this project asks for such a range" : `${focus.replay.fresh.edges.length} places in this project ask for such a range`}.
                    {focus.replay.fresh.unknown > 0 && <> This lockfile does not record the range behind {focus.replay.fresh.unknown} {focus.replay.fresh.unknown === 1 ? "request" : "requests"} for these packages (pnpm writes down only the resolved version), so {focus.replay.fresh.unknown === 1 ? "it is" : "they are"} left out here; the worst case below includes them.</>}
                  </p>}
                  {focus.replay.fresh.edges.length > 0 && <Defence incident={focus.incident} requests={focus.replay.fresh.edges.length} manager={graph?.manager} />}
                  {focus.incident.update && <UpdateDiffPanel key={`${focus.incident.id}:${scope}`} update={focus.incident.update} run={() => client.incidentDiff(focus.incident.update!)} />}
                  <details className="worst">
                    <summary>Worst case, matching by package name only</summary>
                    <p className="hint">
                      A cruder count, for comparison.{" "}
                      {focus.replay.byName.hits.length === 1 ? "1 installed copy of these packages is" : `${focus.replay.byName.hits.length} installed copies of these packages are`} in {prod ? "production" : "this project"}.{" "}
                      {focus.replay.byName.hits.length === 1 ? "If it were" : "If every one of them were"} malicious, {(() => { const o = focus.replay.byName.affected.filter((k) => k !== ROOT_KEY).length; return o === 0 ? "no other package would run it" : `${count(o, "other package")} would run ${focus.replay.byName.hits.length === 1 ? "it" : "their code"}`; })()},
                      through {focus.directByName.length} of your direct {noun(focus.directByName.length, "dependency", "dependencies")}.{" "}
                      {focus.replay.byName.hits.length === 1 ? (focus.spread.targets.length === 0 ? "It does not sit" : "It sits") : focus.spread.targets.length === 0 ? "None of those copies sits" : focus.spread.targets.length === 1 ? "Only 1 of those copies sits" : `Only ${focus.spread.targets.length} of those copies sit`}{" "}
                      behind a version range that could have received the bad release.
                    </p>
                  </details>
                  {!prod && focus.incident.devNote && <p className="hint">{focus.incident.devNote}</p>}
                </>
              )}
              <QueryPanel
                names={["requestsFor", "upstreamOf", "blastByNames", "spreadPaths"]}
                note="One step runs outside Cypher: checking each requested range against the bad version with semver. The packages behind the accepting requests go back into upstreamOf."
              />
              {focus.incident.sources.length > 0 && <p className="sources">
                Sources: {focus.incident.sources.map((s, i) => (
                  <span key={s.url}>{i > 0 && ", "}<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></span>
                ))}
              </p>}
            </section>
          )}
          <div className="part" id="accounts"><h2 className="part-kicker">Sleeping keys and the release guard</h2><span className="part-sub">Which accounts no longer publish, and what gives a stolen one away</span></div>
          {releaseStatus && <p className="hint">{releaseStatus}</p>}
          <KeyHealthPanel client={client} historyId={historyId} scope={scope} loadCount={graphLoads} onPerson={(p) => void showPerson(p)} onSummary={setKeySum} rightsAsOf={source?.snapshot?.takenAt} />
          {publishing && publishing.checked > 0 && (
            <section className="published">
              <Fold title="How many of your packages come with provenance" closed>
              <p className="headline">
                Of the {count(publishing.packages, "package")}{prod ? " in production" : ""}{stats && stats.bundled > 0 ? ` that come from npm themselves (${stats.bundled} more ${noun(stats.bundled, "ships", "ship")} inside another package)` : ""}, <strong>{publishing.direct}</strong> {noun(publishing.direct, "was", "were")} uploaded straight from an npm
                account, with no public record of where {noun(publishing.direct, "it was", "they were")} built. <strong>{publishing.provenance}</strong> {noun(publishing.provenance, "comes", "come")} with provenance, a signed record
                of the repository and workflow that built them{publishing.trusted > 0 ? <>, and {publishing.trusted} of those were published by the workflow itself, through trusted publishing</> : null}.
              </p>
              <details className="more">
              <summary>Why that matters</summary>
              <p className="hint">
                The September 2025 malware was uploaded the first way, from the phished maintainer's own account. Anyone with the login or a token of an
                account that can publish could do the same. Provenance does not prevent that, but it shows where a release came from, so a release
                without it stands out. It does not show that the code is safe: in August 2026 (ChainDrop, replay above) the malicious keyv release was built by the project's own workflow and carried valid provenance. Below: the accounts that uploaded the versions you run.{publishing.checked < publishing.packages ? ` npm had no record for ${count(publishing.packages - publishing.checked, "package")}.` : ""}
              </p>
              </details>
              {uploaders.length > 0 && (
                <table>
                  <tbody>
                    {uploaders.map((u) => (
                      <tr key={u.person} {...rowProps(() => void showPerson(u.person), `Show the account ${u.person}`)} style={barStyle(u.reach, Math.max(...uploaders.map((x) => x.reach)))}>
                        <td>{u.person}{!u.canPublish && <span className="hint"> (not on a publish list today)</span>}</td>
                        <td className="num">uploaded <strong>{u.uploaded}</strong> {u.uploaded === 1 ? "version" : "versions"} you run<span className="sub">{u.bare === u.uploaded ? (u.uploaded === 1 ? "no provenance" : "none with provenance") : u.bare > 0 ? `${u.bare} without provenance` : u.uploaded === 1 ? "with provenance" : "all with provenance"}, {u.reach} {noun(u.reach, "package runs", "packages run")} {noun(u.uploaded, "it", "them")}</span></td>
                        <td className="go" aria-hidden>›</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <QueryPanel names={["publishing", "rankUploaders"]} note="Uploaders, provenance and trusted publishing come from npm's record of each installed version (registry.npmjs.org/<name>/<version>), stored as (:Person)-[:PUBLISHED]->(:Package) and two properties on Package." />
              </Fold>
            </section>
          )}
          <div className="part" id="rankings"><h2 className="part-kicker">Rankings</h2><span className="part-sub">The packages and accounts that reach furthest, each list one Cypher query</span></div>
          <section className="columns">
            <div>
              <Fold title="Packages with the biggest blast radius">
              <p className="hint">Packages that the most other packages depend on, directly or through a chain. Tap one to see the chains.</p>
              <table>
                <tbody>
                  {packages.map((p) => (
                    <tr key={p.key} {...rowProps(() => showPackage(p.key), `Show the blast radius of ${p.name}`)} style={barStyle(p.dependents, packages[0]?.dependents)}>
                      <td>{p.name}</td><td className="num"><strong>{p.dependents}</strong> {noun(p.dependents, "package depends", "packages depend")} on it</td><td className="go" aria-hidden>›</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </Fold>
            </div>
            <div>
              <Fold title="Accounts your project trusts most">
              <p className="hint">npm accounts that can publish code your project runs, by how far a takeover would reach. Tap one to see its reach.</p>
              <details className="more">
              <summary>How to read the columns</summary>
              <ul className="points">
                <li><strong>Reach:</strong> packages that run the account's code, as a share of all {stats.packages.toLocaleString("en")}.</li>
                <li><strong>Can publish:</strong> the installed versions it could replace today, so a package installed in two versions counts twice. Where a line says "packages" (the sleeping keys), each package counts once, whatever versions you install.</li>
                <li>The list of uploaders counts something else: the versions an account actually uploaded.</li>
                <li>This says nothing about the people themselves.</li>
              </ul>
              </details>
              <p className="sources">Across all of npm, 9 accounts can publish into half of its 17,124 high-impact packages (<a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/small-world.md" target="_blank" rel="noreferrer">small world 2026</a>).</p>
              <table>
                <tbody>
                  {people.slice(0, 10).map((p) => (
                    <tr key={p.person} {...rowProps(() => void showPerson(p.person), `Show what the account ${p.person} could reach`)} style={barStyle(p.reach, people[0]?.reach)}>
                      <td>{p.person}</td>
                      <td className="num"><strong>{p.reach}</strong> {noun(p.reach, "package")} ({Math.round(p.share * 100)}%)<span className="sub">can publish {p.packages} installed {p.packages === 1 ? "version" : "versions"}</span></td>
                      <td className="go" aria-hidden>›</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </Fold>
            </div>
          </section>
          <section>
            <Fold title="Which dependency makes you trust the most accounts?" closed>
            <p className="hint">
              Each direct dependency brings its own packages, and with them every npm account that can publish one of them.
              "Only through it" counts the accounts that no other dependency brings in. Tap one to see who.
            </p>
            <table>
              <tbody>
                {trust.map((r) => (
                  <tr key={r.key} {...rowProps(() => setFocus({ kind: "trust", row: r }), `Show the accounts you trust through ${r.name}`)} style={barStyle(r.accounts, Math.max(...trust.map((t) => t.accounts)))}>
                    <td>{r.name}</td>
                    <td className="num"><strong>{r.accounts}</strong> {noun(r.accounts, "account")}, {r.only.length} only through it<span className="sub">{count(r.packages, "package")}</span></td>
                    <td className="go" aria-hidden>›</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </Fold>
          </section>
          <section>
            <Fold title="Packages only one account can publish" closed>
            <p className="hint">
              No second account can publish a fix or notice a bad release. Ranked by how many packages run their code. Tap one to see the chains.
            </p>
            <table>
              <tbody>
                {single.map((r) => (
                  <tr key={r.key} {...rowProps(() => showPackage(r.key), `Show the blast radius of ${r.name}`)} style={barStyle(r.dependents, single[0]?.dependents)}>
                    <td>{r.name}</td>
                    <td className="num">only <span className="acct">{r.account}</span>, <strong>{r.dependents}</strong> {noun(r.dependents, "package depends", "packages depend")} on it</td>
                    <td className="go" aria-hidden>›</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </Fold>
          </section>
          <QueryPanel title="Cypher for the four rankings" names={["rankPackages", "rankPeople", "trustByDirect", "singlePublisher"]} />
          <div className="part" id="compare"><h2 className="part-kicker">Compare two versions</h2><span className="part-sub">What an update changed in who can publish</span></div>
          <section className="diff" id="diff">
            <h2>What did an update change?</h2>
            <p className="hint">
              {noLock ? "This project commits no lockfile, so there is no earlier one to compare. Two lockfiles of any project show" : "Compare an earlier lockfile of this project with the one above:"} which accounts can now publish code you run that could not before.
            </p>
            <div className="diff-inputs">
              {source?.kind === "example" && (
                <button className="secondary" onClick={compareExample}>Compare with the shop before it added next-auth</button>
              )}
              {source?.kind === "repo" && !noLock && (
                <form onSubmit={(e) => { e.preventDefault(); compareRef(beforeRef); }}>
                  <input aria-label="Earlier branch, tag or commit" placeholder={snapProject?.earlier ? `earlier tag, e.g. ${snapProject.earlier}` : "branch, tag or commit"} value={beforeRef} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setBeforeRef(e.target.value)} />
                  <button className="secondary" type="submit" disabled={comparing}>{comparing ? "Comparing…" : "Compare"}</button>
                </form>
              )}
              {source?.kind === "repo" && snapProject?.earlier && (
                <button className="secondary" disabled={comparing} onClick={() => { setBeforeRef(snapProject.earlier!); compareRef(snapProject.earlier!); }}>Compare with release {snapProject.earlier}</button>
              )}
              <label className="file link-like">
                {source?.kind === "file" ? "Choose the earlier lockfile" : "or choose an earlier lockfile"}
                <input type="file" accept=".json,.yaml,.yml,.lock,application/json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void compare(f.name, f.text()); e.target.value = ""; }} />
              </label>
            </div>
            {source?.kind === "repo" && source.snapshot && (
              <p className="hint diff-note">
                Loaded here: {source.snapshot.repo} at commit {source.snapshot.commit.slice(0, 7)} ({source.snapshot.takenAt}). Compare it with something older{snapProject?.earlier ? <>, such as release {snapProject.earlier}</> : null}. A branch like master is usually newer, so what it added would show up as gone.
              </p>
            )}
            {comparing && status && <p className="status" role="status">{status}</p>}
            {diffError && <p className="error" role="alert">{diffError}</p>}
            {diff && (
              <div className="diff-result">
                <p className="headline">
                  Compared with {diff.label}: {diff.result.added.length === 0 && diff.result.removed.length === 0
                    ? <>no account was added or removed{prod ? " in production" : ""}. {sameAccounts(diff.result.packages)}</>
                    : <>
                        <strong>{diff.result.added.length} {diff.result.added.length === 1 ? "account" : "accounts"} added</strong>
                        {diff.result.removed.length > 0 && <>, {diff.result.removed.length} gone</>}
                        {prod ? " in production" : ""}: {diff.result.before.people} to {count(diff.result.after.people, "account")}, {diff.result.before.packages} to {count(diff.result.after.packages, "package")}.

                      </>}
                </p>
                {diff.result.added.length > 0 && (
                  <table>
                    <tbody>
                      {diff.result.added.slice(0, 12).map((a) => (
                        <tr key={a.person} {...rowProps(() => void showPerson(a.person), `Show what the account ${a.person} could reach`)}>
                          <td>+ {a.person}</td>
                          <td className="num">
                            can publish {a.packages.length > 3 ? `${a.packages.slice(0, 3).join(", ")} and ${a.packages.length - 3} more` : list(a.packages)}; reach {a.reach}
                            {a.chain.length > 1 && <span className="chain">comes in through {a.chain.join(" › ")}</span>}
                          </td>
                          <td className="go" aria-hidden>›</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {diff.result.added.length > 12 && <p className="hint">And {diff.result.added.length - 12} more.</p>}
                {diff.result.newSingle.length > 0 && (
                  <p className="hint">New packages only one account can publish: {list(diff.result.newSingle.map((x) => `${x.name} (${x.account})`))}.</p>
                )}
                {diff.result.removed.length > 0 && <p className="hint">Gone: {list(diff.result.removed)}.</p>}
                <p className="hint">The same check runs on every pull request with the Keyholders GitHub Action, or with the command line tool (<a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/cli.md" target="_blank" rel="noreferrer">docs/cli.md</a>), and fails when an update adds an account.</p>
                <QueryPanel names={["added", "removed", "newSingle"]} note="Both lockfiles are loaded into one graph: packages, DEPENDS_ON and MAINTAINS edges carry before and after flags, and the accounts are shared Person nodes. A new account is one with an after MAINTAINS edge and no before one; its chain is the shortest after path from your project to a package it can publish." />
              </div>
            )}
          </section>
        </>
      )}

      {stats && graph && <div className="part" id="ask-part"><h2 className="part-kicker">Ask the graph</h2><span className="part-sub">Your own Cypher on the same Relate graph</span></div>}
      {stats && graph && (
        <div className="why-graph">
          <p><strong>Why a graph database?</strong> Every answer on this page is one question to a graph: which accounts are connected to your project, through any number of steps.</p>
          <details className="more">
            <summary>How Relate does that</summary>
            <p>Every answer joins accounts to packages along dependency chains of any length:</p>
            <pre>(:Person)-[:MAINTAINS]-&gt;(:Package)&lt;-[:DEPENDS_ON]-+(your project)</pre>
            <p>In Relate that is one pattern in one query, and the same graph takes writes (the takeover), a second lockfile (the update diff) and your own questions below. Outside the browser the same file answers the CLI, CI, Neo4j Browser over Bolt, and coding agents over MCP.</p>
          </details>
        </div>
      )}
      {stats && graph && askFocus && <AskGraph key={graph.projectName} client={client} focus={askFocus} projectName={graph.projectName} scopeLabel={prod ? "production" : "everything, with dev tools"} />}

      <footer>
        {allStats && loadMs !== null && <p className="engine-line">Relate {__RELATE_VERSION__} running in this tab: {count(allStats.all.packages, "package")} and their accounts loaded into two graphs (everything, and production) in {Math.round(loadMs).toLocaleString("en")} ms.</p>}
<p><strong>Private by design.</strong> Everything runs in this browser tab. Your lockfile is never uploaded; only public package names are looked up on npm.</p>
        {source?.snapshot && <p><strong>Data.</strong> Publish rights for this example: npm, {day(source.snapshot.takenAt)}.{ka?.asOf ? <> Release history: {day(ka.asOf)}.</> : null}{world ? <> npm-wide figures: {day(world.takenAt)}.</> : null} For your own project the page asks npm live.</p>}
        <p><strong>Built with <a href="https://relatedb.ai" target="_blank" rel="noreferrer">Relate</a></strong>, Neo4j's embedded graph database (WebAssembly), for the Relate by Neo4j hackathon 2026.</p>
        <p className="foot-links"><a href="#words" onClick={() => { const d = document.getElementById("words") as HTMLDetailsElement | null; if (d) d.open = true; }}>Words used on this page</a> · <a href="https://github.com/WenjaDebug/blast-radius" target="_blank" rel="noreferrer">Source on GitHub</a> · <a href="https://github.com/WenjaDebug/blast-radius/blob/main/LICENSE" target="_blank" rel="noreferrer">MIT licence</a> · <a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/numbers.md" target="_blank" rel="noreferrer">How the numbers are checked</a></p>
        <details className="foot-more">
          <summary>What is sent where, and how old the data is</summary>
          <p>Your lockfile never leaves this page; only public package names are sent to the npm registry. If you type a single word, your browser also searches GitHub for repositories with that name, to suggest them. For a GitHub project, your browser fetches its public lockfile from GitHub. The example and the real projects use a dated snapshot of who had publish rights on npm; for your own lockfile the app asks npm live, using the maintainers listed on each package's latest release.</p>
        </details>
      </footer>
    </main>
  );
}
