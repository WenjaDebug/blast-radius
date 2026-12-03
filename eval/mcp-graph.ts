// The graph setup of set C: a read-only MCP stdio server over a Relate .rl
// store with the two tools `relate serve --mcp stdio --read-only` has
// (get_schema, read_cypher). Queries run through the same guard as
// `keyholders --mcp`: each one is stopped after 30 s or 1 GB.
//   tsx eval/mcp-graph.ts <store.rl>
import { createInterface } from "node:readline";
import { GuardedQueries } from "../src/cli/guarded";
import { writeClause } from "../src/core/readonly";
import { copyFileSync } from "node:fs";
import { accountRoutes, chokepoints, without } from "../src/core/routes";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { ROUTE_TOOLS } from "../src/cli/mcp";

// The path tips as sets C, D and E ran with them. The product's tips
// (PATH_TIPS in src/core/routes.ts) were corrected afterwards; these stay.
const EVAL_PATH_TIPS =
  "Path tips for this engine. One chain per package: MATCH p = ANY SHORTEST (root)-[:DEPENDS_ON]->+(k). Every equally short chain: ALL SHORTEST; chains by length: SHORTEST 3 GROUPS. " +
  "To walk without some packages, put the condition inside the repeated part: MATCH (root) ((a)-[:DEPENDS_ON]->(b) WHERE NOT b.key IN ['x@1.0.0'])+ (k) RETURN DISTINCT k.key. " +
  "Avoid shortestPath(...) WHERE none(n IN nodes(p) ...) and -[:DEPENDS_ON*]-> without a selector: both try every chain. Do per-package work in CALL (x) { ... }.";

const queries = new GuardedQueries(process.argv[2], 30_000, 1024);
// --tools (set D): the three path tools of `keyholders --mcp`, with the same
// descriptions, without their `dev` switch (the store holds one scope). They
// write and roll back, so they get their own copy of the store.
const withTools = process.argv.includes("--tools");
const routeTools = withTools
  ? ROUTE_TOOLS.map((t) => ({ ...t, inputSchema: { ...t.inputSchema, properties: Object.fromEntries(Object.entries(t.inputSchema.properties).filter(([k]) => k !== "dev")) } }))
  : [];
let own: { g: GraphDb; tx: { begin(): void; rollback(): void } } | undefined;
const routes = () => {
  if (!own) {
    const copy = process.argv[2].replace(/\.rl$/, ".tools.rl");
    copyFileSync(process.argv[2], copy);
    const store = openNativeStore(copy);
    own = { g: new GraphDb(store), tx: store };
  }
  return own;
};
const tools = [
  ...routeTools,
  { name: "get_schema", description: "Labels, relationship types and property keys of the graph.", inputSchema: { type: "object", properties: {} } },
  {
    name: "read_cypher",
    description: `Run a read-only Cypher query and return the rows as JSON. Each query is stopped after 30 s. ${EVAL_PATH_TIPS}`,
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
  },
];
const schema = async () => ({
  labels: await queries.run("MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS count"),
  relationships: await queries.run("MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS count"),
  nodeProperties: await queries.run("MATCH (n) UNWIND labels(n) AS label UNWIND keys(n) AS key RETURN label, collect(DISTINCT key) AS keys"),
  relationshipProperties: await queries.run("MATCH ()-[r]->() UNWIND keys(r) AS key RETURN type(r) AS type, collect(DISTINCT key) AS keys"),
});
const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + "\n");
const rl = createInterface({ input: process.stdin });
rl.on("close", () => { queries.close(); process.exit(0); });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "graph", version: "0.1.0" } } });
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools } });
  if (m.method === "ping") return send({ jsonrpc: "2.0", id: m.id, result: {} });
  if (m.method !== "tools/call") return send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unknown method" } });
  try {
    const { name, arguments: a } = m.params;
    let out: unknown;
    if (name === "get_schema") out = await schema();
    else if (withTools && name === "chokepoints") out = chokepoints(routes().g, Math.max(1, Math.min(30, Number(a?.limit ?? 10) || 10)), routes().tx);
    else if (withTools && name === "account_routes") {
      out = accountRoutes(routes().g, String(a?.account ?? ""), routes().tx);
      if (!out) throw new Error(`no package this project installs can be published by ${a?.account}`);
    } else if (withTools && name === "without_packages") {
      const keys = (Array.isArray(a?.packages) ? a.packages : [a?.packages]).map(String).filter(Boolean);
      if (!keys.length) throw new Error("name at least one package key (name@version)");
      const w = without(routes().g, keys, routes().tx);
      const unknown = keys.filter((k: string) => !w.removed.includes(k));
      out = unknown.length ? { ...w, notInstalled: unknown } : w;
    }
    else {
      const write = writeClause(String(a.query ?? ""));
      if (write) throw new Error(`read-only: ${write} is refused`);
      out = await queries.run(String(a.query));
    }
    send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(out) }] } });
  } catch (e) {
    send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: (e as Error).message }], isError: true } });
  }
});
