// "Show the Cypher": the exact statements behind an answer, as sent to Relate.
import { QUERIES as GRAPH } from "../core/graphdb";
import { DIFF_QUERIES } from "../core/diff";
import { KEY_QUERIES } from "../core/keys";

const QUERIES = { ...GRAPH, ...DIFF_QUERIES, ...KEY_QUERIES };
type QueryName = keyof typeof QUERIES;

const tidy = (q: string) => {
  const lines = q.replace(/^\n/, "").split("\n");
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
  return lines.map((l) => l.slice(indent)).join("\n").trim();
};

export function QueryPanel({ names, note, title = "Show the Cypher behind this", open }: { names: QueryName[]; note?: string; title?: string; open?: boolean }) {
  return (
    <details className="cypher" open={open}>
      <summary>{title}</summary>
      {note && <p className="hint">{note}</p>}
      {names.map((n) => (
        <div key={n}>
          <p className="hint"><code>{n}</code></p>
          <pre>{tidy(QUERIES[n])}</pre>
        </div>
      ))}
    </details>
  );
}
