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
  | { op: "personBlast"; person: string }
  | { op: "licenses" }
  | { op: "blastByNames"; names: string[] }
  | { op: "spread"; keys: string[] }
  | { op: "maintained"; person: string }
  | { op: "cypher"; query: string; params?: Record<string, unknown> };

let ready: Promise<Record<Scope, GraphDb>> | null = null;
const start = () =>
  (ready ??= init({ module_or_path: wasmUrl }).then(() => ({ prod: new GraphDb(new RelateDb()), all: new GraphDb(new RelateDb()) })));
let scope: Scope = "prod";
// Start downloading and compiling the 7 MB engine as soon as the page opens,
// so it is usually ready by the time someone clicks "Try the example".
void start();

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
