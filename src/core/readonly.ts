// The console is read-only: it shares the graph with every answer on the page,
// so one DETACH DELETE would silently break the rest of the demo.
//
// First line of defence: refuse statements that contain a writing clause,
// ignoring string literals, backquoted names and comments. The worker also
// checks Relate's write counters afterwards and reloads the graph if a write
// got through (a procedure, say).
const WRITE = /\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|FOREACH|LOAD\s+CSV|ALTER|GRANT|REVOKE)\b|\bIN\s+TRANSACTIONS\b|\bCALL\s+db\.(create|checkpoint)/i;

export function stripLiterals(cypher: string): string {
  return cypher
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/`[^`]*`/g, "``");
}

export function writeClause(cypher: string): string | null {
  const m = stripLiterals(cypher).match(WRITE);
  return m ? m[0].replace(/\s+/g, " ").toUpperCase() : null;
}
