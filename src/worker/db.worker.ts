// Runs Relate in a dedicated worker so big lockfiles never freeze the page.
// The page talks to it through src/worker/client.ts.

import init, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import { isWasmTrap } from "@relate/relate-wasm/trap.js";
import { GraphDb, type Maintainers } from "../core/graphdb";
import { productionOnly, type DependencyGraph } from "../core/lockfile";
import type { Incident } from "../data/incidents";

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
  | { op: "personBlast"; person: string }
  | { op: "licenses" }
  | { op: "blastByNames"; names: string[] }
  | { op: "spread"; keys: string[] }
  | { op: "maintained"; person: string }
  | { op: "cypher"; query: string; params?: Record<string, unknown> };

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

function handle(dbs: Record<Scope, GraphDb>, req: Request): unknown {
  const g = dbs[scope];
  switch (req.op) {
    case "load": {
      dbs.all.load(req.graph, req.maintainers);
      dbs.prod.load(productionOnly(req.graph), req.maintainers);
      return { prod: dbs.prod.stats(), all: dbs.all.stats() };
    }
    case "scope": scope = req.scope; return dbs[scope].stats();
    case "replay": return g.replay(req.packages);
    case "stats": return g.stats();
    case "blast": return g.blast(req.key);
    case "blastEdges": return g.blastEdges(req.key);
    case "why": return g.why(req.key, req.limit);
    case "rankPackages": return g.rankPackages(req.limit);
    case "rankPeople": return g.rankPeople(req.limit);
    case "trustByDirect": return g.trustByDirect(req.limit);
    case "personBlast": return g.personBlast(req.person);
    case "licenses": return g.licenses();
    case "blastByNames": return g.blastByNames(req.names);
    case "spread": return { targets: req.keys, paths: g.spreadPaths(req.keys), edges: g.spreadEdges(req.keys) };
    case "maintained": return g.maintained(req.person);
    case "cypher": return g.run(req.query, req.params);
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
