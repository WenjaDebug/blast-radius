// A read-only MCP stdio server over a Relate .rl store with the same two tools
// as `relate serve --mcp stdio --read-only` (get_schema, read_cypher), built on
// the native Node.js client. The evaluation uses it where the relate binary is
// not installed; with relate installed, `relate serve` can take its place.
//   node eval/mcp-server.cjs <store.rl>
const { createRequire } = require("node:module");
const req = createRequire(__dirname + "/../package.json");
const { Database } = req("@relate/relate");
const conn = Database.open(process.argv[2], { readOnly: true }).connect();
const q = (s) => { const r = conn.query(s, {}); return r.rows; };
function schema() {
  return {
    labels: q("MATCH (n) UNWIND labels(n) AS l RETURN l AS label, count(*) AS count"),
    relationships: q("MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS count"),
    nodeProperties: q("MATCH (n) UNWIND labels(n) AS l UNWIND keys(n) AS k RETURN l AS label, collect(DISTINCT k) AS keys"),
    relationshipProperties: q("MATCH ()-[r]->() UNWIND keys(r) AS k RETURN type(r) AS type, collect(DISTINCT k) AS keys"),
  };
}
const tools = [
  { name: "get_schema", description: "Labels, relationship types and property keys of the graph.", inputSchema: { type: "object", properties: {} } },
  { name: "read_cypher", description: "Run a read-only Cypher query and return the rows as JSON.", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
];
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    const m = JSON.parse(line);
    if (m.id === undefined) continue;
    let result;
    try {
      if (m.method === "initialize") result = { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "graph", version: "0.1.0" } };
      else if (m.method === "tools/list") result = { tools };
      else if (m.method === "tools/call") {
        const { name, arguments: a } = m.params;
        let out;
        if (name === "get_schema") out = schema();
        else if (/\b(CREATE|MERGE|DELETE|SET|REMOVE|DROP|LOAD)\b/i.test(a.query)) throw new Error("read-only: write clauses are refused");
        else out = q(a.query);
        result = { content: [{ type: "text", text: JSON.stringify(out) }] };
      } else if (m.method === "ping") result = {};
      else { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unknown method" } }) + "\n"); continue; }
    } catch (e) {
      result = { content: [{ type: "text", text: String(e.message) }], isError: true };
    }
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
  }
});
