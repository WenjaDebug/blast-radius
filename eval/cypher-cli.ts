// The graph setup of set F as a command: one read-only Cypher query against
// a Relate store, answered as JSON rows. Stopped after 30 s or 1 GB, like
// read_cypher in `keyholders --mcp`.
//   tsx eval/cypher-cli.ts <store.rl> "<cypher>"     (or "schema")
import { GuardedQueries } from "../src/cli/guarded";
import { writeClause } from "../src/core/readonly";

const [store, query = ""] = process.argv.slice(2);
const q = new GuardedQueries(store, 30_000, 1024);
const SCHEMA = [
  "MATCH (n) RETURN labels(n)[0] AS label, count(*) AS nodes",
  "MATCH (n) UNWIND keys(n) AS key RETURN labels(n)[0] AS label, collect(DISTINCT key) AS properties",
  "MATCH (a)-[r]->(b) RETURN labels(a)[0] AS from, type(r) AS type, labels(b)[0] AS to, count(*) AS count",
];
try {
  if (query.trim().toLowerCase() === "schema") {
    for (const s of SCHEMA) console.log(JSON.stringify(await q.run(s), null, 1));
  } else {
    const w = writeClause(query);
    if (w) throw new Error(`read-only: ${w} is refused`);
    console.log(JSON.stringify(await q.run(query), null, 1));
  }
} catch (e) {
  console.log(`error: ${(e as Error).message}`);
} finally {
  q.close();
  process.exit(0);
}
