import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseLockfile, ROOT_KEY, type DependencyGraph } from "./core/lockfile";
import { fetchMaintainers, type FetchProgress } from "./core/npmMeta";
import type { BlastResult, Maintainers, RankedPackage, RankedPerson } from "./core/graphdb";
import { RelateClient } from "./worker/client";
import { BlastGraph, type Spread } from "./components/BlastGraph";
import { INCIDENTS, type Incident } from "./data/incidents";

const EXAMPLES = [{ id: "acme-webshop", title: "a Next.js web shop (766 packages, 30 direct dependencies)" }];

type Focus =
  | { kind: "package"; key: string; blast: BlastResult; spread: Spread; why: string[][] }
  | { kind: "person"; person: string; affected: string[]; publishes: number; spread: Spread }
  | { kind: "incident"; incident: Incident; hits: string[]; affected: string[]; direct: string[]; spread: Spread };

export default function App() {
  const client = useMemo(() => new RelateClient(), []);
  const [graph, setGraph] = useState<DependencyGraph | null>(null);
  const [stats, setStats] = useState<{ packages: number; dependencies: number; people: number } | null>(null);
  const [packages, setPackages] = useState<RankedPackage[]>([]);
  const [people, setPeople] = useState<RankedPerson[]>([]);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const focusBox = useRef<HTMLDivElement>(null);
  // On a phone or tablet the answer appears below the fold; bring it into view.
  useEffect(() => { if (focus) focusBox.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [focus]);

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

  // Every user action goes through this, so a failed fetch or query shows a
  // message instead of a stuck status line.
  const guard = (action: () => Promise<void>) => async () => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError(`Something went wrong: ${(e as Error).message}`);
    } finally {
      setStatus("");
    }
  };

  const loadExample = (id: string) => guard(async () => {
    setStatus("Loading example…");
    const get = async (file: string) => {
      const res = await fetch(`${import.meta.env.BASE_URL}examples/${id}/${file}`);
      if (!res.ok) throw new Error(`could not load ${file} (HTTP ${res.status})`);
      return res.text();
    };
    const [lock, maint] = await Promise.all([get("package-lock.json"), get("maintainers.json")]);
    await ingest(parseLockfile(lock), JSON.parse(maint));
  })();

  const loadFile = (file: File) => guard(async () => {
    const g = parseLockfile(await file.text());
    setStatus("Asking npm who can publish each package…");
    const maint = await fetchMaintainers(g.packages, {
      source: "latest",
      onProgress: (p: FetchProgress) => setStatus(`Asking npm who can publish each package… ${p.done}/${p.total}`),
    });
    await ingest(g, maint);
  })();

  const showPackage = useCallback((key: string) => {
    if (key === ROOT_KEY) return;
    void guard(async () => {
      const [blast, spread, why] = await Promise.all([client.blast(key), client.spread([key]), client.why(key, 3)]);
      setFocus({ kind: "package", key, blast, spread, why });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const replay = (incident: Incident) => guard(async () => {
    const r = await client.blastByNames(incident.packages.map((p) => p.name));
    const directRows = (await client.cypher(
      "MATCH (:Package {key: '<root>'})-[:DEPENDS_ON]->(d:Package) WHERE d.key IN $keys RETURN collect(d.key) AS direct",
      { keys: [...r.affected, ...r.hits] },
    )) as Array<{ direct: string[] }>;
    const spread = await client.spread(r.hits);
    setFocus({ kind: "incident", incident, ...r, direct: directRows[0]?.direct ?? [], spread });
  })();

  const showPerson = (person: string) => guard(async () => {
    const keys = await client.maintained(person);
    const [affected, spread] = await Promise.all([client.personBlast(person), client.spread(keys)]);
    setFocus({ kind: "person", person, affected, publishes: keys.length, spread });
  })();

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
  const directCount = useMemo(() => graph?.edges.filter(([a]) => a === ROOT_KEY).length ?? 0, [graph]);
  const top = people[0];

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
            {stats.people} npm accounts (people and bots) that can publish them. Everything below is a Cypher query on Relate, running in your browser.
          </p>
          {top && (
            <p className="headline">
              Your project trusts <strong>{stats.people} npm accounts</strong>. If just one of them,{" "}
              <button className="link inline" onClick={() => void showPerson(top.person)}>{top.person}</button>, were taken over,{" "}
              <strong>{top.reach} of your {stats.packages} packages ({Math.round(top.share * 100)}%)</strong> would run the attacker's code,
              reaching your app through {top.direct} of your {directCount} direct dependencies.
            </p>
          )}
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
                      <td>{p.name}</td><td className="num">{p.dependents} packages depend on it</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h2>Accounts your project trusts most</h2>
              <p className="hint">npm accounts that can publish code your project runs. If one of them is taken over, this is how far it reaches. Reach: packages that run their code, as a share of all {stats.packages}. This says nothing about the people themselves.</p>
              <table>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.person} onClick={() => void showPerson(p.person)}>
                      <td>{p.person}</td>
                      <td className="num">publishes {p.packages}, reach {p.reach} ({Math.round(p.share * 100)}%), {p.direct} of your direct deps</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <div ref={focusBox} />
      {focus?.kind === "package" && graph && (
        <section className="focus">
          <h2>If <code>{focus.key}</code> is compromised</h2>
          {focus.blast.projectAffected ? (
            <p>
              Your project runs its code, and so do {focus.blast.dependents} other packages. It comes in through{" "}
              {focus.blast.affectedDirect.length} of your direct dependencies: {focus.blast.affectedDirect.map(name).join(", ")}.
            </p>
          ) : (
            <p>It is in the lockfile, but nothing your project depends on uses it, so a compromise would not reach your code.</p>
          )}
          {focus.why.length > 0 && (
            <>
              <h3>Why is it installed?</h3>
              <ul>{focus.why.map((p, i) => <li key={i}>{p.map(name).join(" → ")}</li>)}</ul>
            </>
          )}
          <BlastGraph spread={focus.spread} projectName={graph.projectName} onSelect={showPackage} />
        </section>
      )}

      {focus?.kind === "person" && graph && (
        <section className="focus">
          <h2>If the npm account <code>{focus.person}</code> is taken over</h2>
          <p>
            It can publish {focus.publishes} of your packages. {focus.affected.filter((k) => k !== ROOT_KEY).length} packages
            would run code it can publish{focus.affected.includes(ROOT_KEY) ? ", and so would your project" : ""}.
          </p>
          <BlastGraph spread={focus.spread} projectName={graph.projectName} onSelect={showPackage} />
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
              Had all of them shipped the malicious release,{" "}
              <strong>{focus.affected.filter((k) => k !== ROOT_KEY).length} other packages</strong> would have run it
              {focus.affected.includes(ROOT_KEY) ? ", and so would your project," : ""} through {focus.direct.length} of your direct
              dependencies: {focus.direct.map(name).join(", ")}.
            </p>
          )}
          {graph && focus.hits.length > 0 && <BlastGraph spread={focus.spread} projectName={graph.projectName} onSelect={showPackage} />}
          <p className="sources">
            Sources: {focus.incident.sources.map((s, i) => (
              <span key={s.url}>{i > 0 && ", "}<a href={s.url} target="_blank" rel="noreferrer">{s.title}</a></span>
            ))}
          </p>
        </section>
      )}

      <footer>
        Runs entirely in your browser with <a href="https://relatedb.ai">Relate</a>, Neo4j's embedded graph database (WebAssembly). Your lockfile never leaves this page; only public package names are sent to the npm registry. The bundled example uses a snapshot of who had publish rights on npm; for your own lockfile the app asks npm live, using the maintainers listed on each package's latest release.
      </footer>
    </main>
  );
}
