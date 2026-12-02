import { useCallback, useEffect, useMemo, useState } from "react";
import { parseLockfile, ROOT_KEY, type DependencyGraph } from "./core/lockfile";
import { fetchMaintainers, type FetchProgress } from "./core/npmMeta";
import type { BlastResult, Maintainers, RankedPackage, RankedPerson } from "./core/graphdb";
import { RelateClient } from "./worker/client";
import { BlastGraph } from "./components/BlastGraph";
import { INCIDENTS, type Incident } from "./data/incidents";

const EXAMPLES = [{ id: "react-express", title: "React app + Express server (1,232 packages)" }];

type Focus =
  | { kind: "package"; key: string; blast: BlastResult; edges: Array<[string, string]>; why: string[][] }
  | { kind: "person"; person: string; affected: string[] }
  | { kind: "incident"; incident: Incident; hits: string[]; affected: string[]; direct: string[] };

export default function App() {
  const client = useMemo(() => new RelateClient(), []);
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [stats, setStats] = useState<{ packages: number; dependencies: number; people: number } | null>(null);
  const [packages, setPackages] = useState<RankedPackage[]>([]);
  const [people, setPeople] = useState<RankedPerson[]>([]);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const ingest = useCallback(async (g: DependencyGraph, maintainers: Maintainers) => {
    setStatus("Building the graph in Relate…");
    setFocus(null);
    const s = await client.load(g, maintainers);
    setGraph(g);
    setStats(s);
    setPackages(await client.rankPackages(10));
    setPeople(await client.rankPeople(10));
    setStatus("");
  }, [client]);

  const loadExample = async (id: string) => {
    setError("");
    setStatus("Loading example…");
    const [lock, maint] = await Promise.all([
      fetch(`${import.meta.env.BASE_URL}examples/${id}/package-lock.json`).then((r) => r.text()),
      fetch(`${import.meta.env.BASE_URL}examples/${id}/maintainers.json`).then((r) => r.json()),
    ]);
    await ingest(parseLockfile(lock), maint);
  };

  const loadFile = async (file: File) => {
    setError("");
    try {
      const g = parseLockfile(await file.text());
      setStatus("Asking npm who maintains each package…");
      const maint = await fetchMaintainers(g.packages, {
        onProgress: (p: FetchProgress) => setStatus(`Asking npm who maintains each package… ${p.done}/${p.total}`),
      });
      await ingest(g, maint);
    } catch (e) {
      setStatus("");
      setError((e as Error).message);
    }
  };

  const showPackage = useCallback(async (key: string) => {
    if (key === ROOT_KEY) return;
    const [blast, edges, why] = await Promise.all([client.blast(key), client.blastEdges(key), client.why(key, 3)]);
    setFocus({ kind: "package", key, blast, edges, why });
  }, [client]);

  const replay = async (incident: Incident) => {
    const r = await client.blastByNames(incident.packages.map((p) => p.name));
    const directRows = (await client.cypher(
      "MATCH (:Package {key: '<root>'})-[:DEPENDS_ON]->(d:Package) WHERE d.key IN $keys RETURN collect(d.key) AS direct",
      { keys: r.affected },
    )) as Array<{ direct: string[] }>;
    setFocus({ kind: "incident", incident, ...r, direct: directRows[0]?.direct ?? [] });
  };

  const showPerson = async (person: string) => {
    setFocus({ kind: "person", person, affected: await client.personBlast(person) });
  };

  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      const f = e.dataTransfer?.files?.[0];
      if (f) void loadFile(f);
    };
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", prevent); window.removeEventListener("drop", drop); };
  });

  const name = (k: string) => (k === ROOT_KEY ? graph?.projectName ?? "your project" : k);

  return (
    <main>
      <header>
        <h1>Blast Radius</h1>
        <p className="lede">If one npm package, or one maintainer account, is compromised tomorrow: what in your project breaks, and through which chain?</p>
        <div className="actions">
          {EXAMPLES.map((ex) => (
            <button key={ex.id} onClick={() => void loadExample(ex.id)}>Try the example: {ex.title}</button>
          ))}
          <label className="file">
            …or drop your <code>package-lock.json</code>
            <input type="file" accept=".json,application/json" onChange={(e) => e.target.files?.[0] && void loadFile(e.target.files[0])} />
          </label>
        </div>
        {status && <p className="status">{status}</p>}
        {error && <p className="error">{error}</p>}
      </header>

      {stats && graph && (
        <>
          <p className="stats">
            <strong>{graph.projectName}</strong>: {stats.packages} packages, {stats.dependencies} dependency links,{" "}
            {stats.people} people who can publish them. Everything below is a Cypher query on Relate, running in your browser.
          </p>
          <section className="incidents">
            <h2>Replay a real attack on this project</h2>
            {INCIDENTS.map((inc) => (
              <button key={inc.id} className="secondary" onClick={() => void replay(inc)}>{inc.title}</button>
            ))}
          </section>
          <section className="columns">
            <div>
              <h2>Packages with the biggest blast radius</h2>
              <table>
                <tbody>
                  {packages.map((p) => (
                    <tr key={p.key} onClick={() => void showPackage(p.key)}>
                      <td>{p.name}</td><td className="num">{p.affected} depend on it</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h2>People who could break the most</h2>
              <table>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.person} onClick={() => void showPerson(p.person)}>
                      <td>{p.person}</td>
                      <td className="num">maintains {p.packages}, reaches {p.affected} ({Math.round(p.share * 100)}%)</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {focus?.kind === "package" && graph && (
        <section className="focus">
          <h2>If <code>{focus.key}</code> is compromised</h2>
          <p>
            {focus.blast.affected} packages run its code, including your project, through{" "}
            {focus.blast.affectedDirect.length} of your direct dependencies: {focus.blast.affectedDirect.map(name).join(", ") || "none"}.
          </p>
          <h3>Why is it installed?</h3>
          <ul>{focus.why.map((p, i) => <li key={i}>{p.map(name).join(" → ")}</li>)}</ul>
          <BlastGraph edges={focus.edges} target={focus.key} projectName={graph.projectName} onSelect={showPackage} />
        </section>
      )}

      {focus?.kind === "person" && (
        <section className="focus">
          <h2>If the npm account <code>{focus.person}</code> is taken over</h2>
          <p>{focus.affected.length} packages would run code they can publish{focus.affected.includes(ROOT_KEY) ? ", and your project is one of them" : ""}.</p>
        </section>
      )}

      {focus?.kind === "incident" && (
        <section className="focus">
          <h2>{focus.incident.title}</h2>
          <p>{focus.incident.summary}</p>
          {focus.hits.length === 0 ? (
            <p>None of the {focus.incident.packages.length} packages is in this project.</p>
          ) : (
            <p>
              <strong>{focus.hits.length} installed copies</strong> of the affected packages are in this project.
              Had all of them shipped the malicious release, <strong>{focus.affected.length} packages</strong> would have run it
              {focus.affected.includes(ROOT_KEY) ? ", your project included," : ""} through {focus.direct.length} of your direct
              dependencies: {focus.direct.map(name).join(", ")}.
            </p>
          )}
          <p className="sources">
            Sources: {focus.incident.sources.map((s, i) => (
              <span key={s.url}>{i > 0 && ", "}<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></span>
            ))}
          </p>
        </section>
      )}

      <footer>
        Runs entirely in your browser with <a href="https://relatedb.ai">Relate</a>, Neo4j's embedded graph database (WebAssembly). Your lockfile never leaves this page; only public package names are sent to the npm registry.
      </footer>
    </main>
  );
}
