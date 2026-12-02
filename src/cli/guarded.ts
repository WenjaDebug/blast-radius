// Read-only Cypher for coding agents, with a hard time limit per query. The
// queries run in a child process (query-worker.mjs) over a read-only store; a
// query that takes longer than the limit is stopped by killing that process,
// and the next query starts a fresh one. Without this, one unbounded
// `-[:DEPENDS_ON*]->` query from an agent blocked the MCP server for good (see
// eval/README.md, set B).
import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, readFileSync } from "node:fs";

export const DEFAULT_QUERY_LIMIT_MS = 30_000;
export const DEFAULT_MEMORY_LIMIT_MB = 2048;
const HINT =
  "Unbounded variable-length paths such as -[:DEPENDS_ON*]-> enumerate every chain; bound them (*1..6), " +
  "use ANY SHORTEST for one chain per pair, or start from the target and walk backwards. The server is still running.";

export class GuardedQueries {
  private child?: ChildProcess;
  private ready?: Promise<void>;
  private next = 0;
  private readonly pending = new Map<number, { child: ChildProcess; resolve: (rows: unknown[]) => void; reject: (e: Error) => void }>();

  private readonly store: string;
  private readonly limitMs: number;
  private readonly memoryMb: number;

  // `store` must be checkpointed. The worker opens a copy, because a store
  // that this process still has open cannot be opened a second time.
  constructor(store: string, limitMs = DEFAULT_QUERY_LIMIT_MS, memoryMb = DEFAULT_MEMORY_LIMIT_MB) {
    this.limitMs = limitMs;
    this.memoryMb = memoryMb;
    this.store = store.replace(/(\.rl)?$/, "-query.rl"); // Relate wants the .rl extension
    copyFileSync(store, this.store);
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const child = fork(new URL("./query-worker.mjs", import.meta.url), [this.store, String(this.limitMs)], {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      execArgv: [],
    });
    this.child = child;
    this.ready = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.on("message", (m: { ready?: boolean; id?: number; rows?: unknown[]; error?: string }) => {
        if (m.ready) return resolve();
        const p = this.pending.get(m.id!);
        if (!p) return;
        this.pending.delete(m.id!);
        if (m.error !== undefined) p.reject(new Error(/timed out/i.test(m.error) ? this.tooLong() : m.error));
        else p.resolve(m.rows!);
      });
      child.once("exit", (code, signal) => {
        reject(new Error(`the query process could not start (exit ${code ?? signal})`)); // no-op once ready
        if (this.child === child) { this.child = undefined; this.ready = undefined; }
        // Killed from outside while a query ran: almost always out of memory.
        const why = `The query stopped the query process (${signal ?? `exit ${code}`}), most likely by running out of memory. ${HINT}`;
        for (const [id, p] of this.pending) if (p.child === child) { this.pending.delete(id); p.reject(new Error(why)); }
      });
    });
    return this.ready;
  }

  async run(query: string, params: Record<string, unknown> = {}): Promise<unknown[]> {
    await this.start();
    const child = this.child!;
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const stop = (message: string) => {
        this.pending.delete(id);
        clearTimeout(timer);
        clearInterval(watch);
        // Detach first, so the next query starts a fresh process.
        if (this.child === child) { this.child = undefined; this.ready = undefined; }
        child.kill("SIGKILL");
        reject(new Error(message));
      };
      const timer = setTimeout(() => stop(this.tooLong()), this.limitMs + 1000);
      // A path-enumerating query can fill the machine's memory before the
      // time limit; stop it at the memory limit instead.
      const watch = setInterval(() => {
        const mb = residentMb(child.pid);
        if (mb > this.memoryMb) stop(`The query used more than ${this.memoryMb} MB of memory and was stopped. ${HINT}`);
      }, 500);
      const done = () => { clearTimeout(timer); clearInterval(watch); };
      this.pending.set(id, {
        child,
        resolve: (rows) => { done(); resolve(rows); },
        reject: (e) => { done(); reject(e); },
      });
      child.send({ id, query, params });
    });
  }

  private tooLong(): string {
    return `The query ran longer than ${Math.round(this.limitMs / 1000)} s and was stopped. ${HINT}`;
  }

  close(): void {
    this.child?.kill("SIGKILL");
  }
}

// Resident memory of a process in MB: /proc on Linux, ps elsewhere; 0 if unknown.
function residentMb(pid?: number): number {
  if (!pid) return 0;
  try {
    if (existsSync(`/proc/${pid}/status`)) return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024;
    if (process.platform === "win32") return 0;
    return Number(execFileSync("ps", ["-o", "rss=", "-p", String(pid)], { encoding: "utf8" }).trim()) / 1024;
  } catch {
    return 0;
  }
}
