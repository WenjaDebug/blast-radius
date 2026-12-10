// "Show the Cypher": the exact statements behind an answer, as sent to Relate.
import { QUERIES as GRAPH } from "../core/graphdb";
import { DIFF_QUERIES } from "../core/diff";
import { KEY_QUERIES } from "../core/keys";

const QUERIES = { ...GRAPH, ...DIFF_QUERIES, ...KEY_QUERIES };
type QueryName = keyof typeof QUERIES;

// What each statement answers, in words; the function name stays beside it for the source.
const TITLES: Partial<Record<string, string>> = {
  activity: "How many keys are in use, asleep or never used",
  sleeping: "The sleeping accounts, by reach",
  publishing: "How the installed versions were published",
  rankUploaders: "Who uploaded the versions you run",
  blastByNames: "Worst case: everything that depends on these packages by name",
  requestsFor: "Who asks for these packages, and which versions do they accept?",
  upstreamOf: "Everything that depends on them, through any chain",
  maintained: "The packages this account can publish",
  personBlast: "Every package that would run its code (the list also holds your project itself, one more than the count shown)",
  spreadPaths: "One shortest chain per direct dependency",
  uploadedBy: "Versions this account uploaded",
  rankPackages: "Packages most others depend on",
  rankPeople: "Accounts by reach",
  trustByDirect: "Accounts each direct dependency brings",
  singlePublisher: "Packages only one account can publish",
  classify: "Mark each key in use, asleep or never used",
  unattended: "Packages where every key is asleep",
  silent: "Keys in use on packages without provenance",
};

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
      {names.map((n) => names.length > 1 ? (
        <details key={n} className="one-query" open={open && names.length <= 2}>
          <summary>{TITLES[n] ?? n} {TITLES[n] && <code title="Its name in the source code">query: {n}</code>}</summary>
          <pre>{tidy(QUERIES[n])}</pre>
        </details>
      ) : (
        <div key={n}>
          <p className="hint query-title">{TITLES[n] ? <><strong>{TITLES[n]}</strong> <code title="Its name in the source code">query: {n}</code></> : <code>{n}</code>}</p>
          <pre>{tidy(QUERIES[n])}</pre>
        </div>
      ))}
    </details>
  );
}
