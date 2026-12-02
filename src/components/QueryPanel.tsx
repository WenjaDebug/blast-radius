// "Show the Cypher": the exact statements behind an answer, as sent to Relate.
import { QUERIES } from "../core/graphdb";

type QueryName = keyof typeof QUERIES;

const tidy = (q: string) => {
  const lines = q.replace(/^\n/, "").split("\n");
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
  return lines.map((l) => l.slice(indent)).join("\n").trim();
};

export function QueryPanel({ names, note }: { names: QueryName[]; note?: string }) {
  return (
    <details className="cypher">
      <summary>Show the Cypher behind this</summary>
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
