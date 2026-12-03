// The graph setup of set C: a read-only MCP stdio server over a Relate .rl
// store with the two tools `relate serve --mcp stdio --read-only` has
// (get_schema, read_cypher). Queries run through the same guard as
// `keyholders --mcp`: each one is stopped after 30 s or 1 GB.
//   tsx eval/mcp-graph.ts <store.rl>
import { createInterface } from "node:readline";
import { GuardedQueries } from "../src/cli/guarded";
import { writeClause } from "../src/core/readonly";
import { PATH_TIPS } from "../src/core/routes";

const queries = new GuardedQueries(process.argv[2], 30_000, 1024);
const tools = [
  { name: "get_schema", description: "Labels, relationship types and property keys of the graph.", inputSchema: { type: "object", properties: {} } },
  {
    name: "read_cypher",
    description: `Run a read-only Cypher query and return the rows as JSON. Each query is stopped after 30 s. ${PATH_TIPS}`,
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
