// Runs Relate in a dedicated worker so big lockfiles never freeze the page.
// The page talks to it through src/worker/client.ts.

import init, { RelateDb, renderResult } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import { GraphDb, type Maintainers } from "../core/graphdb";
import { addHistory, keyActivity, silentKeys, sleepingKeys, unattended, type HistorySnapshot } from "../core/keys";
import type { Releases } from "../core/npmMeta";
import { loadDiff, trustDiff } from "../core/diff";
import { productionOnly, type DependencyGraph } from "../core/lockfile";
import type { Incident } from "../data/incidents";
import { writeClause } from "../core/readonly";
import { fixPlan, remainingAccounts } from "../core/fixes";
import { installScripts } from "../core/install";
import { accountRoutes, chokepoints, without } from "../core/routes";
import { policy } from "../core/policy";
import { simulateTakeover } from "../core/takeover";
import { incidentUpdate } from "../core/incidentDiff";

// Two graphs: everything in the lockfile, and only what runs in production.
export type Scope = "prod" | "all";

export type Request =
  | { op: "load"; graph: DependencyGraph; maintainers: Maintainers }
  | { op: "scope"; scope: Scope }
  | { op: "replay"; packages: Incident["packages"] }
  | { op: "stats" }
  | { op: "blast"; key: string }
  | { op: "blastEdges"; key: string }
  | { op: "why"; key: string; limit?: number }
  | { op: "rankPackages"; limit?: number }
  | { op: "rankPeople"; limit?: number }
  | { op: "trustByDirect"; limit?: number }
  | { op: "fixPlan"; steps?: number }
  | { op: "recount"; removed: string[] }
  | { op: "incidentDiff"; update: NonNullable<Incident["update"]> }
  | { op: "chokepoints"; limit?: number }
  | { op: "accountRoutes"; person: string }
  | { op: "without"; keys: string[] }
  | { op: "takeover"; accounts: string[] }
  | { op: "installScripts" }
  | { op: "policy"; cli: string }
  | { op: "singlePublisher"; limit?: number }
  | { op: "personBlast"; person: string }
  | { op: "licenses" }
  | { op: "blastByNames"; names: string[] }
  | { op: "spread"; keys: string[] }
  | { op: "maintained"; person: string }
  | { op: "cypher"; query: string; params?: Record<string, unknown> }
  | { op: "console"; query: string; profile: boolean }
  | { op: "find"; text: string }
  | { op: "releases"; releases: Releases }
  | { op: "publishing" }
  | { op: "rankUploaders"; limit?: number }
  | { op: "uploadedBy"; person: string }
  | { op: "loadBefore"; graph: DependencyGraph; maintainers: Maintainers }
  | { op: "diff" }
  | { op: "history"; snap: HistorySnapshot }
  | { op: "keys"; limit?: number }
  | { op: "idle" };

// "Ask the graph yourself": any statement, as Relate returns it, ready to draw.
export interface PlanStep { op: string; details: string; rows: number; hits: number; ms: number; children: PlanStep[] }
export interface GraphNode { id: number; labels: string[]; properties: Record<string, unknown> }
export interface GraphRel { id: number; type: string; start_node: number; end_node: number }
export interface ConsoleResult {
  error?: string;
  rows: number;
  ms: number;
  wrote: boolean; // the statement changed the graph; the client reloads it
  table?: { columns: string[]; rows: string[][] }; // cells as Cypher literals
  graph?: { nodes: GraphNode[]; rels: GraphRel[] };
  text?: string;
  plan?: PlanStep;
  note?: string; // the console's own hint, e.g. a label the graph does not have
  query?: string; // the statement this answers
}
const MAX_ROWS = 200;
const MAX_NODES = 300;

type RawPlan = { operator: string; details?: string; actual?: { rows?: number; db_hits?: number; time_ms?: number }; children?: RawPlan[] };
const planStep = (n: RawPlan): PlanStep => ({
  op: n.operator,
  details: n.details ?? "",
  rows: n.actual?.rows ?? 0,
  hits: n.actual?.db_hits ?? 0,
  ms: n.actual?.time_ms ?? 0,
  children: (n.children ?? []).map(planStep),
});

function runConsole(g: GraphDb, query: string, profile: boolean): ConsoleResult {
  const clause = writeClause(query);
  if (clause) {
    return { error: `The console is read-only, because every answer on this page uses the same graph (${clause} is a write). Try MATCH ... RETURN.`, rows: 0, ms: 0, wrote: false };
  }
  const q = profile && !/^\s*(PROFILE|EXPLAIN)\b/i.test(query) ? `PROFILE ${query}` : query;
  const text = g.raw(q);
  const env = JSON.parse(text);
  if (env.error) return { error: String(env.error), rows: 0, ms: env.elapsed_ms ?? 0, wrote: false };
  // Anything the guard missed: the client reloads the graph when this is set.
  const wrote = Object.values(env.stats ?? {}).some((v) => typeof v === "number" && v > 0);
  const out: ConsoleResult = { rows: env.rows.length, ms: env.elapsed_ms ?? 0, wrote, plan: env.plan?.root ? planStep(env.plan.root) : undefined };
  if (!env.rows.length) return out;
  const rec = JSON.parse(renderResult([text]));
  if (rec.kind === "gram" && rec.graph) {
    out.graph = { nodes: rec.graph.nodes.slice(0, MAX_NODES), rels: rec.graph.rels };
    out.text = rec.text.length > 20000 ? rec.text.slice(0, 20000) + "\n…" : rec.text;
  } else if (rec.table) {
    out.table = { columns: rec.table.columns, rows: rec.table.rows.slice(0, MAX_ROWS) };
  }
  return out;
}

// Progress of the engine download, sent to the page without a request id.
export type EngineState = { loaded: number; total: number; ready: boolean };
const report = (state: EngineState) => self.postMessage({ engine: state });

// Fetch the engine ourselves so the page can show how far the download is.
// The bytes are counted on their way into streaming compilation.
async function fetchEngine(): Promise<Response | string> {
  const res = await fetch(wasmUrl);
  if (!res.ok) throw new Error(`could not download the Relate engine (HTTP ${res.status})`);
  if (!res.body) return wasmUrl;
  const total = __RELATE_WASM_BYTES__;
  let loaded = 0;
  let last = 0;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      loaded += chunk.byteLength;
      if (loaded - last > total / 50) { last = loaded; report({ loaded, total, ready: false }); }
      out.enqueue(chunk);
    },
  });
  return new Response(res.body.pipeThrough(counter), { headers: { "Content-Type": "application/wasm" } });
}

let ready: Promise<Record<Scope, GraphDb>> | null = null;
const start = () =>
  (ready ??= fetchEngine()
    .then((module_or_path) => init({ module_or_path }))
    .then(() => {
      report({ loaded: __RELATE_WASM_BYTES__, total: __RELATE_WASM_BYTES__, ready: true });
      return { prod: new GraphDb(new RelateDb()), all: new GraphDb(new RelateDb()) };
    })
    .catch((e) => { ready = null; throw e; }));
let scope: Scope = "prod";
// Start downloading and compiling the 7 MB engine as soon as the page opens,
// so it is usually ready by the time someone clicks "Try the example".
start().catch(() => { /* reported on the first request */ });

// The current project, an earlier lockfile of it, and one graph per scope
// holding both, for the trust diff.
type Lockfile = { graph: DependencyGraph; maintainers: Maintainers };
let current: Lockfile | null = null;
let earlier: Lockfile | null = null;
let diffDbs: Record<Scope, GraphDb> | null = null;
// The date the loaded release history was taken (sleeping keys are as of then).
let historyAsOf: string | null = null;

function buildDiff(): void {
  if (!current || !earlier) return;
  diffDbs ??= { prod: new GraphDb(new RelateDb()), all: new GraphDb(new RelateDb()) };
  loadDiff(diffDbs.all, earlier.graph, current.graph, earlier.maintainers, current.maintainers);
  loadDiff(diffDbs.prod, productionOnly(earlier.graph), productionOnly(current.graph), earlier.maintainers, current.maintainers);
}

function handle(dbs: Record<Scope, GraphDb>, req: Request): unknown {
  const g = dbs[scope];
  switch (req.op) {
    case "loadBefore":
      earlier = { graph: req.graph, maintainers: req.maintainers };
      buildDiff();
      return diffDbs && current ? trustDiff(diffDbs[scope]) : null;
    case "diff": return diffDbs && earlier ? trustDiff(diffDbs[scope]) : null;
    case "load": {
      // A reload of the same project (more accounts looked up) rebuilds the
      // diff with the new answers; another project drops the earlier lockfile.
      const same = current?.graph.projectName === req.graph.projectName;
      current = { graph: req.graph, maintainers: req.maintainers };
      historyAsOf = null;
      if (same) buildDiff();
      else earlier = null;
      dbs.all.load(req.graph, req.maintainers);
      dbs.prod.load(productionOnly(req.graph), req.maintainers);
      return { prod: dbs.prod.stats(), all: dbs.all.stats() };
    }
    case "scope": scope = req.scope; return dbs[scope].stats();
    case "idle": return null; // answered once every earlier request is done
    case "replay": return g.replay(req.packages);
    case "stats": return g.stats();
    case "blast": return g.blast(req.key);
    case "blastEdges": return g.blastEdges(req.key);
    case "why": return g.why(req.key, req.limit);
    case "rankPackages": return g.rankPackages(req.limit);
    case "rankPeople": return g.rankPeople(req.limit);
    case "trustByDirect": return g.trustByDirect(req.limit);
    case "fixPlan": return fixPlan(g, req.steps);
    case "recount": return remainingAccounts(g, req.removed);
    case "installScripts": return installScripts(g);
    case "policy": return policy(g, { cli: req.cli, manager: current?.graph.manager });
    case "incidentDiff": {
      // The bad release as an update, diffed in a scratch graph and thrown away.
      if (!current) return null;
      const after = incidentUpdate(current.graph, current.maintainers, req.update);
      if (!after) return null;
      const scoped = (gr: DependencyGraph) => (scope === "prod" ? productionOnly(gr) : gr);
      const raw = new RelateDb();
      try {
        const scratch = new GraphDb(raw);
        loadDiff(scratch, scoped(current.graph), scoped(after.graph), current.maintainers, after.maintainers);
        return trustDiff(scratch);
      } finally {
        raw.free();
      }
    }
    case "chokepoints": return chokepoints(g, req.limit);
    case "accountRoutes": return accountRoutes(g, req.person);
    case "without": return without(g, req.keys);
    case "takeover": {
      // The WASM build has no explicit transactions, so the attack is written
      // into a scratch copy of the graph, answered, and the copy is thrown away.
      // (The CLI does the same in a transaction on its store and rolls back.)
      if (!current) return null;
      const raw = new RelateDb();
      try {
        const scratch = new GraphDb(raw);
        scratch.load(current.graph, current.maintainers);
        return simulateTakeover(scratch, { begin() {}, rollback() {} }, req.accounts, 5);
      } finally {
        raw.free();
      }
    }
    case "singlePublisher": return g.singlePublisher(req.limit);
    case "personBlast": return g.personBlast(req.person);
    case "licenses": return g.licenses();
    case "blastByNames": return g.blastByNames(req.names);
    case "spread": return { targets: req.keys, paths: g.spreadPaths(req.keys), edges: g.spreadEdges(req.keys) };
    case "maintained": return g.maintained(req.person);
    case "cypher": return g.run(req.query, req.params);
    case "console": return runConsole(g, req.query, req.profile);
    case "find": return g.findPackages(req.text);
    case "history": addHistory(dbs.all, req.snap); addHistory(dbs.prod, req.snap); historyAsOf = req.snap.asOf; return null;
    case "keys": return historyAsOf ? { activity: keyActivity(g, historyAsOf), sleeping: sleepingKeys(g, req.limit ?? 8), unattended: unattended(g, historyAsOf, 6), silent: silentKeys(g, historyAsOf, 5) } : null;
    case "releases": dbs.all.addReleases(req.releases); dbs.prod.addReleases(req.releases); return g.publishing();
    case "publishing": return g.publishing();
    case "rankUploaders": return g.rankUploaders(req.limit);
    case "uploadedBy": return g.uploadedBy(req.person);
  }
}

self.onmessage = async (ev: MessageEvent<{ id: number; req: Request }>) => {
  const { id, req } = ev.data;
  try {
    const dbs = await start();
    const t = performance.now();
    const result = handle(dbs, req);
    self.postMessage({ id, ok: true, result, ms: performance.now() - t });
  } catch (e) {
    if (isWasmTrap(e)) ready = null; // the instance is dead; the next call starts a fresh one
    self.postMessage({ id, ok: false, error: (e as Error).message ?? String(e), trapped: isWasmTrap(e) });
  }
};
