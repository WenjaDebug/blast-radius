// The console is read-only: it shares the graph with every answer on the page,
// so one DETACH DELETE would silently break the rest of the demo.
//
// First line of defence: refuse statements that contain a writing clause,
// ignoring string literals, backquoted names and comments. The worker also
// checks Relate's write counters afterwards and reloads the graph if a write
// got through (a procedure, say).
const WRITE = /\b(CREATE|MERGE|DELETE|DETACH|SET|REMOVE|DROP|FOREACH|LOAD\s+CSV|ALTER|GRANT|REVOKE)\b|\bIN\s+TRANSACTIONS\b|\bCALL\s+db\.(create|checkpoint)/i;

// One left-to-right pass, so a "//" inside a string is not taken for a
// comment and a quote inside a comment does not open a string.
export function stripLiterals(cypher: string): string {
  let out = "";
  for (let i = 0; i < cypher.length; ) {
    const c = cypher[i];
    const two = cypher.slice(i, i + 2);
    if (two === "//") {
      const end = cypher.indexOf("\n", i);
      i = end < 0 ? cypher.length : end;
      out += " ";
    } else if (two === "/*") {
      const end = cypher.indexOf("*/", i + 2);
      i = end < 0 ? cypher.length : end + 2;
      out += " ";
    } else if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < cypher.length && cypher[j] !== c) j += c !== "`" && cypher[j] === "\\" ? 2 : 1;
      i = j + 1;
      out += c + c;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export function writeClause(cypher: string): string | null {
  // A keyword after "." or AS is a name (p.set, RETURN x AS delete), not a clause.
  const code = stripLiterals(cypher).replace(/(\.|\bAS\s+)[A-Za-z_]\w*/gi, "$1x");
  const m = code.match(WRITE);
  return m ? m[0].replace(/\s+/g, " ").toUpperCase() : null;
}
