// "Ask the graph yourself": a Cypher console on the same Relate graph the app
// queries, so anyone can check our numbers or ask their own question.
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { RelateClient } from "../worker/client";
import { count } from "../core/plural";

import type { ConsoleResult, PlanStep } from "../worker/db.worker";

const ResultGraph = lazy(() => import("./ResultGraph").then((m) => ({ default: m.ResultGraph })));

// Four examples follow one package of the loaded project: the one most other
// packages depend on, preferring one the project does not use directly, so the
// chain from the project to it has links worth drawing.
export interface Focus { key: string; name: string }
const examples = (f: Focus): Array<{ title: string; query: string }> => [
  {
    title: "The headline number",
    query: `// Accounts that can publish a package this project runs
MATCH (m:Person)
WHERE EXISTS { (m)-[:MAINTAINS]->(:Package) }
RETURN count(m) AS accounts`,
  },
  {
    title: "Packages that hang on a single account",
    query: `// Packages only one npm account can publish, by how many packages depend on them
MATCH (k:Package)<-[:MAINTAINS]-(p:Person)
WITH k, collect(p.name) AS accounts
WHERE size(accounts) = 1
CALL (k) {
  MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(k)
  WHERE x <> k AND x.key <> '<root>'
  RETURN count(DISTINCT x) AS dependents
}
RETURN k.name AS package, accounts[0] AS account, dependents
ORDER BY dependents DESC
LIMIT 10`,
  },
  {
    title: `How does the project reach ${f.name}?`,
    query: `// The five shortest chains from your project to ${f.key}, drawn
MATCH path = SHORTEST 5 (:Package {key: '<root>'})-[:DEPENDS_ON]->+(:Package {key: '${f.key}'})
RETURN path`,
  },
  {
    title: `Who can publish ${f.name}?`,
    query: `// The accounts that can publish ${f.name}, and everything else they publish here
MATCH (p:Person)-[m:MAINTAINS]->(k:Package)
WHERE EXISTS { (p)-[:MAINTAINS]->(:Package {name: '${f.name}'}) }
RETURN p, m, k`,
  },
  {
    title: "Accounts that publish together",
    query: `// Pairs of accounts that can both publish the same packages
MATCH (a:Person)-[:MAINTAINS]->(k:Package)<-[:MAINTAINS]-(b:Person)
WHERE a.name < b.name
RETURN a.name AS account, b.name AS also, count(DISTINCT k.name) AS shared, collect(DISTINCT k.name)[..4] AS examples
ORDER BY shared DESC
LIMIT 10`,
  },
  {
    title: `How many ways lead to ${f.name}?`,
    query: `// Chains from your project to ${f.key}, grouped by length, shortest first
MATCH (root:Package {key: '<root>'}), (t:Package {key: '${f.key}'})
MATCH p = SHORTEST 3 GROUPS (root)-[:DEPENDS_ON]->+(t)
RETURN length(p) AS links, count(*) AS chains, collect([n IN nodes(p)[1..] | n.name])[..2] AS examples
ORDER BY links`,
  },
  {
    title: "The deepest dependency chains",
    query: `// How many hops the furthest packages are from your project
MATCH (r:Package {key: '<root>'})
MATCH p = ANY SHORTEST (r)-[:DEPENDS_ON]->+(t:Package)
RETURN t.name AS package, length(p) AS hops, [n IN nodes(p)[1..] | n.name] AS chain
ORDER BY hops DESC
LIMIT 5`,
  },
  {
    title: "Licenses in this graph",
    query: `MATCH (p:Package) WHERE p.key <> '<root>'
RETURN coalesce(nullIf(p.license, ''), 'UNKNOWN') AS license, count(*) AS packages
ORDER BY packages DESC`,
  },
];

// Strings come back as Cypher literals ("qix"); show them without the quotes.
const cell = (c: string) => (/^".*"$/s.test(c) ? JSON.parse(c) as string : c);
// Relate's parser message, without its prefixes and the doubled position.
const plainError = (raw: string, q = "") => {
  let m = raw;
  if (/empty query/i.test(m)) return "Write a query first, or pick one of the examples above.";
  // The console's own messages (read-only, stopped) are already plain.
  if (/^(The console is read-only|Stopped after)/.test(m)) return m;
  const at = m.match(/at line (\d+), col (\d+)/);
  // Relate echoes the query line and a caret under it; the line and column say the same.
  m = m.split("\n")[0];
  const first = m.match(/unexpected token "([^"]+)"$/);
  if (first && !/at line/.test(m)) return `Relate could not read the query: it does not expect "${first[1]}" there.${q.replace(/^\s*(\/\/[^\n]*\n\s*)*/, "").startsWith(first[1]) ? " A query starts with MATCH, RETURN, WITH or CALL; the examples above are a good start." : ""}`;
  const body = m.replace(/^syntax error:\s*/i, "").replace(/parse error:\s*/i, "").replace(/\s*at line \d+, col \d+/g, "").replace(/unexpected token "" \(EOF\)/, "unexpected end of query").trim();
  return `Relate could not read the query: ${body}${at && (at[1] !== "0" || at[2] !== "0") ? ` (line ${at[1]}, column ${at[2]})` : ""}.`.replace(/\.\.$/, ".");
};
// Labels and relationship types a query names, to explain an empty answer.
const namedIn = (raw: string) => {
  const q = raw.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, " ");
  return {
    labels: [...q.matchAll(/\(\s*[A-Za-z_]?\w*\s*:\s*([A-Za-z_]\w*)/g)].map((x) => x[1]),
    types: [...q.matchAll(/\[\s*[A-Za-z_]?\w*\s*:\s*([A-Za-z_]\w*(?:\s*\|\s*[A-Za-z_]\w*)*)/g)].flatMap((x) => x[1].split("|").map((t) => t.trim())),
  };
};
const fmtMs = (ms: number) => (ms < 1 ? ms.toFixed(2) : ms < 10 ? ms.toFixed(1) : Math.round(ms).toString());

function Plan({ step }: { step: PlanStep }) {
  return (
    <li>
      <code>{step.op}</code>
      {step.details && <span className="plan-details"> {step.details}</span>}
      {/* Relate reports no numbers for some operators; three zeros would read as a bug. */}
      {(step.rows > 0 || step.hits > 0 || step.ms > 0) && <span className="plan-numbers"> · {count(step.rows, "row")} · {count(step.hits, "db hit")} · {fmtMs(step.ms)} ms</span>}
      {step.children.length > 0 && <ul>{step.children.map((c, i) => <Plan key={i} step={c} />)}</ul>}
    </li>
  );
}

export function AskGraph({ client, projectName, scopeLabel, focus }: { client: RelateClient; projectName: string; scopeLabel: string; focus: Focus }) {
  const EXAMPLES = useMemo(() => examples(focus), [focus]);
  const [query, setQuery] = useState(EXAMPLES[1].query);
  const [profile, setProfile] = useState(false);
  const [result, setResult] = useState<ConsoleResult | null>(null);
  const [running, setRunning] = useState(false);

  const run = async (q = query, p = profile) => {
    setRunning(true);
    try {
      const r = await client.console(q, p);
      if (!r.error && r.rows === 0) r.note = await unknownNames(q).catch(() => undefined);
      r.query = q;
      setResult(r);
    } catch (e) {
      setResult({ error: (e as Error).message, rows: 0, ms: 0, wrote: false });
    } finally {
      setRunning(false);
    }
  };
  // An empty answer because of a typo (:Persn) should say so. Asked each time:
  // a loaded project gains release links in the background.
  const unknownNames = async (q: string) => {
    const used = namedIn(q);
    if (!used.labels.length && !used.types.length) return undefined;
    const col = async (stmt: string) => ((await client.console(stmt, false)).table?.rows ?? []).map((r) => cell(r[0]));
    const labels = await col("CALL db.labels() YIELD label RETURN label");
    const types = await col("CALL db.relationshipTypes() YIELD relationshipType RETURN relationshipType");
    if (!labels.length) return undefined;
    const badL = [...new Set(used.labels.filter((l) => !labels.includes(l)))];
    const badT = [...new Set(used.types.filter((t) => !types.includes(t)))];
    if (!badL.length && !badT.length) return undefined;
    const names = [...badL.map((l) => `:${l}`), ...badT.map((t) => `:${t}`)].join(", ");
    return `There is no ${names} in this graph. Labels: ${labels.join(", ")}. Relationship types: ${types.join(", ")}.`;
  };
  const pick = (q: string) => { setQuery(q); void run(q); };
  // The first answer is there when the section comes into view.
  const box = useRef<HTMLElement>(null);
  const ran = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && !ran.current) { ran.current = true; io.disconnect(); void run(); }
    });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="ask" id="ask" ref={box}>
      <h2>Ask the graph yourself</h2>
      <p>
        The counts and rankings on this page are Cypher queries on Relate, running in this tab. Run your own (read-only) against the same graph ({scopeLabel}).
      </p>
      <details className="more">
      <summary>What is in the graph (schema)</summary>
      <ul className="points">
        <li><code className="long">(:Package {"{key, name, version, license, dev}"})-[:DEPENDS_ON {"{range, kind}"}]-&gt;(:Package)</code></li>
        <li><code className="long">(:Person {"{name}"})-[:MAINTAINS]-&gt;(:Package)</code>: the account can publish the next version.</li>
        <li><code className="long">(:Person)-[:PUBLISHED]-&gt;(:Package)</code>: the account uploaded the version you install.</li>
        <li><code className="long">(:Person)-[:RELEASED {"{first, last, releases, attested}"}]-&gt;(:Package)</code>: its release history for that package (example projects only).</li>
        <li><code className="long">(:Package)-[:BUNDLES]-&gt;(:Package)</code>: ships it inside its own tarball, so only the bundler's accounts can change it.</li>
        <li>Your project is the package with key <code>'&lt;root&gt;'</code>, so <code>count(:Package)</code> is one more than the packages counted on the page (and its own workspace packages add to it too).</li>
        <li>The headline counts accounts with a <code>MAINTAINS</code> link. <code>count(:Person)</code> is higher: it also holds accounts that only uploaded or once released a version.</li>
      </ul>
      </details>
      <div className="examples">
        {EXAMPLES.map((ex) => (
          <button key={ex.title} className={query === ex.query ? "secondary small on" : "secondary small"} aria-pressed={query === ex.query} onClick={() => pick(ex.query)}>{ex.title}</button>
        ))}
      </div>
      <textarea
        aria-label="Cypher query"
        spellCheck={false}
        value={query}
        rows={Math.min(18, query.split("\n").length + 1)}
        wrap="off"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void run(); } }}
      />
      <div className="run-row">
        <button onClick={() => void run()} disabled={running}>{running ? "Running…" : "Run"}</button>
        <label><input type="checkbox" checked={profile} onChange={(e) => setProfile(e.target.checked)} /> Show how Relate ran it (PROFILE)</label>
        <span className="hint">Ctrl or ⌘ + Enter runs it.</span>
      </div>
      {result && (
        <div className="result" aria-live="polite">
          {result.error ? (
            <p className="error" role="alert">{plainError(result.error, result.query)}</p>
          ) : (
            <p className="hint">
              {result.rows} {result.rows === 1 ? "row" : "rows"} in {fmtMs(result.ms)} ms.
            </p>
          )}
          {!result.error && result.note && (
            <p className="hint" role="status">{result.note}</p>
          )}
          {result.graph && (
            <>
              <Suspense fallback={<p className="hint">Drawing the graph…</p>}>
                <ResultGraph nodes={result.graph.nodes} rels={result.graph.rels} projectName={projectName} />
              </Suspense>
              {result.text && (
                <details className="cypher">
                  <summary>As text</summary>
                  <pre>{result.text}</pre>
                </details>
              )}
            </>
          )}
          {result.table && (
            <div className="table-scroll">
              <table className="result-table">
                <thead><tr>{result.table.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>
                  {result.table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{cell(c)}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          )}
          {result.plan && (
            <details className="plan" open>
              <summary>How Relate ran it</summary>
              <ul><Plan step={result.plan} /></ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
