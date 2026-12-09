// Promise wrapper around the Relate worker.
import type { ConsoleResult, EngineState, Request, Scope } from "./db.worker";
import type { BlastResult, Maintainers, Publishing, RankedPackage, RankedPerson, Replay, SinglePublisher, TrustRow, Uploader } from "../core/graphdb";
import type { Releases } from "../core/npmMeta";
import type { HistorySnapshot, KeyActivity, SleepingKey, Unattended } from "../core/keys";
import type { FixPlan } from "../core/fixes";
import type { InstallScripts } from "../core/install";
import type { Policy } from "../core/policy";
import type { Takeover } from "../core/takeover";
import type { TrustDiff } from "../core/diff";
import type { AccountRoutes, Chokepoint, Without } from "../core/routes";
import type { Incident } from "../data/incidents";
import type { DependencyGraph } from "../core/lockfile";
import type { Spread } from "../components/BlastGraph";

export type Stats = { packages: number; dependencies: number; people: number; bundled: number };
type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };

// A console query that runs longer than this is stopped: an unanchored
// variable-length pattern can run for minutes and would freeze every answer.
export const CONSOLE_LIMIT_MS = 5000;

export class RelateClient {
  private worker!: Worker;
  // What the worker holds, so a stopped worker can be replaced with the same graph.
  private loaded: { graph: DependencyGraph; maintainers: Maintainers } | null = null;
  private loadedReleases: Releases | null = null;
  private loadedHistory: HistorySnapshot | null = null;
  private currentScope: Scope = "prod";
  private seq = 0;
  private pending = new Map<number, Pending>();
  lastMs = 0;
  // Download progress of the Relate engine; the worker starts it on page load.
  engine: EngineState = { loaded: 0, total: __RELATE_WASM_BYTES__, ready: false };
  private listeners = new Set<(s: EngineState) => void>();

  onEngine(fn: (s: EngineState) => void) {
    this.listeners.add(fn);
    fn(this.engine);
    return () => { this.listeners.delete(fn); };
  }

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.worker = new Worker(new URL("./db.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (ev) => {
      if (ev.data.engine) {
        this.engine = ev.data.engine;
        for (const fn of this.listeners) fn(this.engine);
        return;
      }
      const { id, ok, result, error, ms } = ev.data;
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      if (ok) { this.lastMs = ms; p.resolve(result); } else p.reject(new Error(error));
    };
  }

  // Stop the worker mid-statement, start a fresh one and load the same graph.
  private async restart() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error("Relate was restarted"));
    this.pending.clear();
    this.spawn();
    if (this.loaded) {
      await this.call({ op: "load", ...this.loaded });
      if (this.loadedReleases) await this.call({ op: "releases", releases: this.loadedReleases });
      if (this.loadedHistory) await this.call({ op: "history", snap: this.loadedHistory });
      await this.call({ op: "scope", scope: this.currentScope });
    }
  }

  private call<T>(req: Request): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker.postMessage({ id, req });
    });
  }

  load(graph: DependencyGraph, maintainers: Maintainers) {
    this.loaded = { graph, maintainers };
    this.loadedReleases = null;
    this.loadedHistory = null;
    return this.call<Record<Scope, Stats>>({ op: "load", graph, maintainers });
  }
  // Which graph the following questions go to.
  scope(scope: Scope) { this.currentScope = scope; return this.call<Stats>({ op: "scope", scope }); }
  replay(packages: Incident["packages"]) { return this.call<Replay>({ op: "replay", packages }); }
  blast(key: string) { return this.call<BlastResult>({ op: "blast", key }); }
  blastEdges(key: string) { return this.call<Array<[string, string]>>({ op: "blastEdges", key }); }
  why(key: string, limit = 5) { return this.call<string[][]>({ op: "why", key, limit }); }
  rankPackages(limit = 10) { return this.call<RankedPackage[]>({ op: "rankPackages", limit }); }
  rankPeople(limit = 10) { return this.call<RankedPerson[]>({ op: "rankPeople", limit }); }
  singlePublisher(limit = 10) { return this.call<SinglePublisher[]>({ op: "singlePublisher", limit }); }
  trustByDirect(limit = 10) { return this.call<TrustRow[]>({ op: "trustByDirect", limit }); }
  incidentDiff(update: NonNullable<Incident["update"]>) { return this.call<TrustDiff | null>({ op: "incidentDiff", update }); }
  fixPlan(steps = 3) { return this.call<FixPlan>({ op: "fixPlan", steps }); }
  // Accounts left without these direct dependencies, and how long Relate took.
  async recount(removed: string[]) { const accounts = await this.call<number>({ op: "recount", removed }); return { accounts, ms: this.lastMs }; }
  installScripts() { return this.call<InstallScripts>({ op: "installScripts" }); }
  // Path questions (src/core/routes.ts).
  chokepoints(limit = 10) { return this.call<Chokepoint[]>({ op: "chokepoints", limit }); }
  accountRoutes(person: string) { return this.call<AccountRoutes | null>({ op: "accountRoutes", person }); }
  without(keys: string[]) { return this.call<Without>({ op: "without", keys }); }
  policy(cli: string) { return this.call<Policy>({ op: "policy", cli }); }
  takeover(accounts: string[]) { return this.call<Takeover | null>({ op: "takeover", accounts }); }
  personBlast(person: string) { return this.call<string[]>({ op: "personBlast", person }); }
  licenses() { return this.call<Array<{ license: string; packages: number }>>({ op: "licenses" }); }
  blastByNames(names: string[]) { return this.call<{ hits: string[]; affected: string[] }>({ op: "blastByNames", names }); }
  spread(keys: string[]) { return this.call<Spread>({ op: "spread", keys }); }
  maintained(person: string) { return this.call<string[]>({ op: "maintained", person }); }
  // Any statement, from the console. A watchdog stops it after CONSOLE_LIMIT_MS.
  async console(query: string, profile: boolean): Promise<ConsoleResult> {
    // The worker answers in order. While the page is still loading (release
    // history, rankings) the query waits its turn, and that wait must not count
    // against it: start the watchdog once the work queued before it is done.
    await this.call<null>({ op: "idle" });
    let timer = 0;
    const stopped = new Promise<"stopped">((resolve) => { timer = window.setTimeout(() => resolve("stopped"), CONSOLE_LIMIT_MS); });
    const running = this.call<ConsoleResult>({ op: "console", query, profile });
    running.catch(() => { /* rejected by restart() when the watchdog fires */ });
    const result = await Promise.race([running, stopped]);
    window.clearTimeout(timer);
    if (result !== "stopped") {
      if (!result.wrote) return result;
      await this.restart();
      return { error: "The console is read-only. That statement changed the graph, so it was reloaded as it was.", rows: 0, ms: result.ms, wrote: true };
    }
    await this.restart();
    return {
      error: `Stopped after ${CONSOLE_LIMIT_MS / 1000} seconds, and the graph was reloaded. The query had too many combinations to go through: a variable-length pattern like -[:DEPENDS_ON*]-> between two unbound nodes enumerates every path, and several unconnected MATCH patterns multiply. Start from one node, e.g. (:Package {name: 'debug'}), or use ANY SHORTEST.`,
      rows: 0, ms: CONSOLE_LIMIT_MS, wrote: false,
    };
  }
  // The release history (sleeping keys): written into both graphs.
  history(snap: HistorySnapshot) { this.loadedHistory = snap; return this.call<null>({ op: "history", snap }); }
  keys(limit = 8) { return this.call<{ activity: KeyActivity; sleeping: SleepingKey[]; unattended: Unattended[] } | null>({ op: "keys", limit }); }
  releases(releases: Releases) { this.loadedReleases = releases; return this.call<Publishing>({ op: "releases", releases }); }
  publishing() { return this.call<Publishing>({ op: "publishing" }); }
  rankUploaders(limit = 8) { return this.call<Uploader[]>({ op: "rankUploaders", limit }); }
  uploadedBy(person: string) { return this.call<{ uploaded: number; bare: number }>({ op: "uploadedBy", person }); }
  // The trust diff against an earlier lockfile, kept for scope switches.
  loadBefore(graph: DependencyGraph, maintainers: Maintainers) { return this.call<TrustDiff>({ op: "loadBefore", graph, maintainers }); }
  diff() { return this.call<TrustDiff | null>({ op: "diff" }); }
  find(text: string) { return this.call<Array<{ key: string; name: string; version: string }>>({ op: "find", text }); }
  cypher(query: string, params?: Record<string, unknown>) { return this.call<unknown[]>({ op: "cypher", query, params }); }
}
