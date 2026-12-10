// keyholders --mcp: an MCP server over stdio for coding agents. It holds the
// project's graph in Relate and answers two kinds of questions:
//   - get_schema / read_cypher: read-only Cypher on the graph of the lockfile;
//   - trust_diff_install: before `npm install <package>`, which npm accounts
//     the install would add, how far each reaches, and the chain it comes in
//     through (npm resolves the lockfile only; nothing is installed or run).
// stdout carries the protocol; progress goes to stderr.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { looksLikePnpm } from "../core/pnpm";
import { looksLikeYarn } from "../core/yarn";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, onRegistry, productionOnly, type DependencyGraph } from "../core/lockfile";
import { GraphDb, type Maintainers } from "../core/graphdb";
import { loadDiff, trustDiff } from "../core/diff";
import { writeClause } from "../core/readonly";
import { openNativeStore } from "./relate-node";
import { lockfileAfterChange } from "./whatif";
import type { GuardedQueries } from "./guarded";
import { fixPlan } from "../core/fixes";
import { simulateTakeover, type Transactional } from "../core/takeover";
import { accountRoutes, chokepoints, PATH_TIPS, without } from "../core/routes";
import { fetchLogs, historyFromLogs, type VersionLog } from "../core/history";
import { GUARD_TEXT, guardUpdate, reasons } from "../core/guard";
import { addHistory, keyActivity, silentKeys, sleepingKeys, unattended, type HistorySnapshot } from "../core/keys";

export interface McpContext {
  lockfile: string;
  graph: DependencyGraph; // the whole lockfile, for Linux x64
  db: GraphDb; // the same graph in Relate; Package.dev marks dev packages
  maintainersFor: (graph: DependencyGraph) => Promise<Maintainers>;
  maintainers: Maintainers;
  queries: GuardedQueries; // read_cypher, with a time limit per query
  tx: Transactional; // the store under db, for simulate_takeover's rolled-back writes
  history?: HistorySnapshot; // --offline: the release history from the snapshot, instead of npm
}

const TOOLS = [
  {
    name: "trust_diff_install",
    description:
      "Call this before running `npm install <package>` in this project. Returns the npm accounts the install would add (accounts that could then publish code this project runs), with what each can publish, how many packages would run its code, and the dependency chain it comes in through; also new packages only one account can publish. npm resolves the lockfile only: nothing is installed and no install script runs.",
    inputSchema: {
      type: "object",
      properties: {
        packages: { type: "array", items: { type: "string" }, description: "npm package names, optionally with a version or tag, e.g. [\"mongoose\", \"zod@3\"]" },
        remove: { type: "array", items: { type: "string" }, description: "packages to uninstall first, to measure a replacement (e.g. remove [\"winston\"], packages [\"pino\"]); packages may then be empty" },
        dev: { type: "boolean", description: "count dev tools too (default: production only)" },
      },
      required: [],
    },
  },
  {
    name: "simulate_takeover",
    description:
      "What if these npm accounts were taken over today? Each new patch release the attacker could publish is written into the graph inside a transaction, with an edge from every request whose version range accepts it; the tool reports how many would reach production on a fresh install (and none through the lockfile with npm ci), the direct dependencies they come through and the shortest chains, then rolls the transaction back. The graph is unchanged afterwards (node and relationship counts before and after are returned).",
    inputSchema: {
      type: "object",
      properties: { accounts: { type: "array", items: { type: "string" }, description: "npm usernames, e.g. [\"dougwilson\"]" } },
      required: ["accounts"],
    },
  },
  {
    name: "fix_plan",
    description:
      "Which direct dependencies, if dropped or replaced by something that brings no new accounts, cut the number of npm accounts that can publish code this project runs the most. Greedy, up to `steps` changes; after each one the accounts are recounted on the graph without those dependencies. Also names the accounts that come in through the most direct dependencies, which no small change removes.",
    inputSchema: {
      type: "object",
      properties: {
        steps: { type: "number", description: "how many changes to plan (default 3, at most 10)" },
        dev: { type: "boolean", description: "count dev tools too (default: production only)" },
      },
    },
  },
  {
    name: "chokepoints",
    description:
      "The single packages, direct dependencies or deeper ones, whose removal or replacement takes the most npm accounts off the list of those who can publish code this project runs: every chain to those accounts' packages runs through the package. For each: the accounts cut off and how many packages go with it. A deeper package can be replaced or pinned with an `overrides` entry in package.json. Exact ranking; each candidate is checked with one walk from the project that avoids it.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "how many to return (default 10, at most 30)" },
        dev: { type: "boolean", description: "count dev tools too (default: production only)" },
      },
    },
  },
  {
    name: "account_routes",
    description:
      "How one npm account reaches this project: the packages it can publish, one shortest dependency chain, how many chains there are at the shortest lengths, the direct dependencies it comes in through (one chain each), and its gatekeepers: single packages without which none of its packages would be installed. No gatekeeper means no single change removes the account.",
    inputSchema: {
      type: "object",
      properties: { account: { type: "string", description: "npm username, e.g. \"qix\"" }, dev: { type: "boolean", description: "count dev tools too (default: production only)" } },
      required: ["account"],
    },
  },
  {
    name: "without_packages",
    description:
      "The project without some installed packages (keys as name@version, or a bare name for every installed version of it): which other packages are no longer installed because every chain to them ran through a removed one, which npm accounts no longer hold a key, and what is left. Nothing is changed; the graph is walked along chains that avoid the packages.",
    inputSchema: {
      type: "object",
      properties: { packages: { type: "array", items: { type: "string" }, description: "package keys or names, e.g. [\"winston@3.19.0\"] or [\"mqtt\"]" }, dev: { type: "boolean", description: "count dev tools too (default: production only)" } },
      required: ["packages"],
    },
  },
  {
    name: "check_release",
    description:
      "Call this before updating or installing a specific version. The release guard: how this version reached npm compared with the package's own history. Flags a release that came without the build record (provenance or trusted publishing) the release before it on the same line had, one uploaded by an account that never released the package before (or only in the last 90 days), one whose uploader had not released the package for two years, and the first release after two years of silence. Facts from npm's public record, not a verdict. In a backtest on real takeovers (2018-2026) it flags 8 of the 10 it was designed from and 7 of 12 it had never seen; on real update pull requests it flags about 1 in 50 (docs/backtest.md).",
    inputSchema: {
      type: "object",
      properties: { package: { type: "string", description: "npm package name, e.g. \"axios\"" }, version: { type: "string", description: "exact version, e.g. \"1.14.1\"; default: the latest release" } },
      required: ["package"],
    },
  },
  {
    name: "sleeping_keys",
    description:
      "Accounts that can publish a package this project runs but have not released any of the project's packages in two years, or never: their reach, and the packages with no release in two years whose every account is asleep too (the pattern of the coa and rc takeovers of 2021). Reads npm's release history of every package on the first call (slow, about a minute for 500 packages).",
    inputSchema: { type: "object", properties: { dev: { type: "boolean", description: "count dev tools too (default: production only)" }, limit: { type: "number" } } },
  },
  {
    name: "get_schema",
    description: "Node labels, relationship types and property keys of the project's dependency graph.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "read_cypher",
    description:
      "Run a read-only Cypher query on the project's dependency graph. (:Package {key, name, version, dev, license, workspace, bundled})-[:DEPENDS_ON {range, kind}]->(:Package); (:Person {name})-[:MAINTAINS]->(:Package) means the npm account can publish it; (:Package)-[:BUNDLES]->(:Package {bundled: true}) ships it inside its own tarball, so a bundled package has no MAINTAINS edges. The project is the Package with key '<root>'. This graph has no publish facts (no PUBLISHED edges, provenance or trusted); the .rl store the CLI writes has them. Each query is stopped after 30 s. " + PATH_TIPS,
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
];

// One in-memory graph per scope for the path tools, built on first use.
// The three path tools, for the evaluation's stand-in server (eval/mcp-graph.ts).
export const ROUTE_TOOLS = TOOLS.filter((t) => ["chokepoints", "account_routes", "without_packages"].includes(t.name));

const scopedDbs = new WeakMap<McpContext, Map<boolean, GraphDb>>();
function scopedDb(ctx: McpContext, dev: boolean): GraphDb {
  const byScope = scopedDbs.get(ctx) ?? new Map<boolean, GraphDb>();
  scopedDbs.set(ctx, byScope);
  if (!byScope.has(dev)) {
    const g = new GraphDb(openNativeStore(":memory:"));
    g.load(dev ? ctx.graph : productionOnly(ctx.graph), ctx.maintainers);
    byScope.set(dev, g);
  }
  return byScope.get(dev)!;
}

// The release history of every package, read from npm once per server.
const logsOf = new WeakMap<McpContext, Promise<Record<string, VersionLog>>>();
function allLogs(ctx: McpContext): Promise<Record<string, VersionLog>> {
  if (!logsOf.has(ctx)) logsOf.set(ctx, fetchLogs([...new Set(ctx.graph.packages.filter((p) => onRegistry(p) && p.version).map((p) => p.name))]));
  return logsOf.get(ctx)!;
}
const withHistory = new WeakSet<GraphDb>();

// A misspelt argument must not read as an empty answer ("qix reaches nothing").
function checkArgs(name: string, args: Record<string, unknown>): void {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return;
  const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
  const known = Object.keys(schema.properties ?? {});
  const unknown = Object.keys(args).filter((k) => !known.includes(k));
  const missing = (schema.required ?? []).filter((k) => args[k] === undefined || args[k] === null || args[k] === "");
  if (unknown.length || missing.length) {
    throw new Error(`${name}: ${[unknown.length ? `unknown argument ${unknown.join(", ")}` : "", missing.length ? `missing ${missing.join(", ")}` : ""].filter(Boolean).join("; ")}. It takes ${known.length ? known.join(", ") : "no arguments"}${schema.required?.length ? ` (required: ${schema.required.join(", ")})` : ""}.`);
  }
}

async function call(ctx: McpContext, name: string, args: Record<string, unknown>): Promise<unknown> {
  checkArgs(name, args);
  if (name === "check_release") {
    const pkg = String(args.package ?? "");
    if (!pkg) throw new Error("name a package");
    const log = (await fetchLogs([pkg]))[pkg];
    if (!log?.length) throw new Error(`npm has no release history for ${pkg}`);
    const version = args.version ? String(args.version) : [...log].reverse().find((e) => !e.removed && !e.v.includes("-"))?.v ?? log[log.length - 1].v;
    if (!log.some((e) => e.v === version)) throw new Error(`npm has no record of ${pkg}@${version}`);
    // In Relate (src/core/guard.ts), next to this project's graph: reach says
    // how many of its packages run the release when this version is installed.
    const r = await guardUpdate(new GraphDb(openNativeStore(":memory:")), productionOnly(ctx.graph), [{ key: `${pkg}@${version}`, name: pkg, version }], { [pkg]: log });
    const c = r.flagged[0] ?? { name: pkg, version, signals: [] };
    // npm takes malicious versions down; what is left of them is a date, not an uploader.
    if (log.find((e) => e.v === version)?.removed) return { ...c, removed: true, reasons: [], meaning: [], note: `npm has removed ${pkg}@${version}, which it does for malicious or broken releases. Its uploader and build record are no longer public, so the guard cannot read this release; treat a removed version as one not to install. The backtest (docs/backtest.md) used the records from the day of each attack.` };
    return { ...c, reasons: r.flagged[0] ? reasons(r.flagged[0]) : [], meaning: c.signals.map((x) => GUARD_TEXT[x]), note: "Facts from npm's record of this package's releases, not a verdict. A flagged release is worth a look before you take it; most flagged releases are harmless." };
  }
  if (name === "sleeping_keys") {
    const g = scopedDb(ctx, !!args.dev);
    const asOf = ctx.history?.asOf ?? new Date().toISOString();
    if (!withHistory.has(g)) {
      addHistory(g, ctx.history ?? { asOf, names: historyFromLogs(await allLogs(ctx)) });
      withHistory.add(g);
    }
    const limit = Math.max(1, Math.min(30, Number(args.limit ?? 10) || 10));
    return { ...keyActivity(g, asOf), sleeping: sleepingKeys(g, limit), unattended: unattended(g, asOf, limit), silent: silentKeys(g, asOf, limit), note: "Asleep means no release of this project's packages in two years; the account may be active elsewhere. Silent means a new release by this account would raise none of the release guard's history signals, so a stolen key there is the hardest to notice. Neither is a finding about the person." };
  }
  if (name === "get_schema") {
    return {
      labels: ctx.db.run("MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS count"),
      relationships: ctx.db.run("MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS count"),
      nodeProperties: ctx.db.run("MATCH (n) UNWIND labels(n) AS label UNWIND keys(n) AS key RETURN label, collect(DISTINCT key) AS keys"),
      relationshipProperties: ctx.db.run("MATCH ()-[r]->() UNWIND keys(r) AS key RETURN type(r) AS type, collect(DISTINCT key) AS keys"),
    };
  }
  if (name === "read_cypher") {
    const query = String(args.query ?? "");
    const write = writeClause(query);
    if (write) throw new Error(`read-only: ${write} is refused`);
    return ctx.queries.run(query);
  }
  // Path questions run on a graph of one scope (production, or everything).
  if (name === "chokepoints" || name === "account_routes" || name === "without_packages") {
    const g = scopedDb(ctx, !!args.dev);
    if (name === "chokepoints") return chokepoints(g, Math.max(1, Math.min(30, Number(args.limit ?? 10) || 10)));
    if (name === "account_routes") {
      const r = accountRoutes(g, String(args.account ?? ""));
      if (!r) throw new Error(`no package this project installs${args.dev ? "" : " in production"} can be published by ${args.account}`);
      return r;
    }
    const asked = (Array.isArray(args.packages) ? args.packages : [args.packages]).filter((v) => v != null).map(String).filter(Boolean);
    if (!asked.length) throw new Error("name at least one package (name@version or a bare name)");
    // A bare name ("mqtt", "@scope/name") stands for every installed version of it.
    const bare = (k: string) => k.lastIndexOf("@") <= 0;
    const names = asked.filter(bare);
    const byName = names.length ? g.run<{ key: string; name: string }>("MATCH (k:Package) WHERE k.name IN $names RETURN k.key AS key, k.name AS name", { names }) : [];
    const keys = [...new Set(asked.flatMap((k) => (bare(k) ? byName.filter((r) => r.name === k).map((r) => r.key) : [k])))];
    const w = without(g, keys);
    const unknown = asked.filter((k) => (bare(k) ? !byName.some((r) => r.name === k) : !w.removed.includes(k)));
    if (unknown.length === asked.length) throw new Error(`not installed${args.dev ? "" : " in production"}: ${unknown.join(", ")}`);
    return unknown.length ? { ...w, notInstalled: unknown } : w;
  }
  if (name === "fix_plan") {
    const steps = Math.max(1, Math.min(10, Number(args.steps ?? 3) || 3));
    return fixPlan(ctx.db, steps, 2, !args.dev);
  }
  if (name === "simulate_takeover") {
    const accounts = (Array.isArray(args.accounts) ? args.accounts : [args.accounts]).map(String).filter(Boolean);
    if (!accounts.length) throw new Error("name at least one npm account");
    const t = simulateTakeover(ctx.db, ctx.tx, accounts, 10);
    // Like account_routes: an account that publishes nothing here is an error, not a zero.
    if (t.unknown.length === accounts.length) throw new Error(`no package this project installs can be published by ${accounts.join(", ")}`);
    return { ...t, note: "A simulation of what an attacker could do with these accounts. It is not a finding about the people behind them." };
  }
  if (name === "trust_diff_install") {
    const list = (v: unknown) => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String).filter(Boolean);
    const specs = list(args.packages);
    const remove = list(args.remove);
    if (!specs.length && !remove.length) throw new Error("name at least one package");
    const own = readFileSync(ctx.lockfile, "utf8");
    if (looksLikePnpm(own) || looksLikeYarn(own)) throw new Error(`trust_diff_install resolves with npm and needs a package-lock.json; this project uses ${looksLikePnpm(own) ? "pnpm" : "Yarn"}.`);
    const after = forPlatform(parseLockfile(lockfileAfterChange(ctx.lockfile, { add: specs, remove })), DEFAULT_PLATFORM);
    const scope = (g: DependencyGraph) => (args.dev ? g : productionOnly(g));
    const both = new GraphDb(openNativeStore(":memory:"));
    loadDiff(both, scope(ctx.graph), scope(after), ctx.maintainers, await ctx.maintainersFor(after));
    const d = trustDiff(both);
    const was = new Set(scope(ctx.graph).packages.map((p) => p.key));
    const fresh = scope(after).packages.filter((p) => !was.has(p.key) && onRegistry(p) && p.version && !p.workspace);
    const guard = await guardUpdate(new GraphDb(openNativeStore(":memory:")), scope(after), fresh, {});
    const flagged = guard.flagged.map((f) => ({ ...f, reasons: reasons(f) }));
    return {
      install: specs,
      ...(remove.length ? { uninstall: remove } : {}),
      scope: args.dev ? "all" : "production",
      accounts: { before: d.before.people, after: d.after.people, added: d.added.length, gone: d.removed.length },
      packages: { before: d.before.packages, after: d.after.packages },
      added: d.added,
      newSinglePublisher: d.newSingle,
      releaseGuard: { checked: fresh.length, flagged },
      note: "An added account can publish code this project would run. It is not a finding about that person.",
    };
  }
  throw new Error(`unknown tool ${name}`);
}

export function serveMcp(ctx: McpContext): void {
  const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + "\n");
  const rl = createInterface({ input: process.stdin });
  rl.on("close", () => process.exit(0)); // the agent hung up
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let m: { id?: number | string; method?: string; params?: Record<string, unknown> };
    try { m = JSON.parse(line); } catch { return; }
    if (m.id === undefined) return; // a notification
    try {
      if (m.method === "initialize") {
        send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: (m.params?.protocolVersion as string) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "keyholders", version: "0.1.0" } } });
      } else if (m.method === "tools/list") {
        send({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
      } else if (m.method === "tools/call") {
        const p = m.params as { name: string; arguments?: Record<string, unknown> };
        try {
          const out = await call(ctx, p.name, p.arguments ?? {});
          send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(out) }] } });
        } catch (e) {
          send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: (e as Error).message }], isError: true } });
        }
      } else if (m.method === "ping") {
        send({ jsonrpc: "2.0", id: m.id, result: {} });
      } else {
        send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `unknown method ${m.method}` } });
      }
    } catch (e) {
      send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: (e as Error).message } });
    }
  });
}
