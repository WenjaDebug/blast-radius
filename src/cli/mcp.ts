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
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly, type DependencyGraph } from "../core/lockfile";
import { GraphDb, type Maintainers } from "../core/graphdb";
import { loadDiff, trustDiff } from "../core/diff";
import { writeClause } from "../core/readonly";
import { openNativeStore } from "./relate-node";
import { lockfileAfterChange } from "./whatif";
import type { GuardedQueries } from "./guarded";
import { fixPlan } from "../core/fixes";
import { simulateTakeover, type Transactional } from "../core/takeover";
import { PATH_TIPS } from "../core/routes";

export interface McpContext {
  lockfile: string;
  graph: DependencyGraph; // the whole lockfile, for Linux x64
  db: GraphDb; // the same graph in Relate; Package.dev marks dev packages
  maintainersFor: (graph: DependencyGraph) => Promise<Maintainers>;
  maintainers: Maintainers;
  queries: GuardedQueries; // read_cypher, with a time limit per query
  tx: Transactional; // the store under db, for simulate_takeover's rolled-back writes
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

async function call(ctx: McpContext, name: string, args: Record<string, unknown>): Promise<unknown> {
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
  if (name === "fix_plan") {
    const steps = Math.max(1, Math.min(10, Number(args.steps ?? 3) || 3));
    return fixPlan(ctx.db, steps, 2, !args.dev);
  }
  if (name === "simulate_takeover") {
    const accounts = (Array.isArray(args.accounts) ? args.accounts : [args.accounts]).map(String).filter(Boolean);
    if (!accounts.length) throw new Error("name at least one npm account");
    return { ...simulateTakeover(ctx.db, ctx.tx, accounts, 10), note: "A simulation of what an attacker could do with these accounts. It is not a finding about the people behind them." };
  }
  if (name === "trust_diff_install") {
    const list = (v: unknown) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String).filter(Boolean);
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
    return {
      install: specs,
      ...(remove.length ? { uninstall: remove } : {}),
      scope: args.dev ? "all" : "production",
      accounts: { before: d.before.people, after: d.after.people, added: d.added.length, gone: d.removed.length },
      packages: { before: d.before.packages, after: d.after.packages },
      added: d.added,
      newSinglePublisher: d.newSingle,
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
