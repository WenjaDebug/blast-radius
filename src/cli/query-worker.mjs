// Child process for read-only Cypher with a hard time limit. It opens a Relate
// store read-only and answers {id, query} messages with {id, rows} or
// {id, error}. The parent (src/cli/guarded.ts) kills it when a query runs past
// the limit: Relate's own statement timeout is set too, but an unbounded
// variable-length path query can keep running past it, and a native call that
// never returns would block the whole MCP server.
//   fork(query-worker.mjs, [store.rl, timeoutMs])
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Database } = require("@relate/relate");
const conn = Database.open(process.argv[2], { readOnly: true }).connect();
const limit = Number(process.argv[3] ?? 0);
if (limit > 0) conn.setStatementTimeout(limit);

process.on("message", ({ id, query, params }) => {
  try {
    process.send({ id, rows: conn.query(query, params ?? {}).rows });
  } catch (e) {
    process.send({ id, error: String(e?.message ?? e) });
  }
});
process.send({ ready: true });
