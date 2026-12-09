// "Play out the takeover": the attacker's new releases written into a scratch
// copy of the graph in the worker (src/core/takeover.ts), answered with
// Cypher, and thrown away. Plain markup; the page's CSS styles it.
import { useState } from "react";
import type { Takeover } from "../core/takeover";
import { count, noun } from "../core/plural";

const n = (x: number) => x.toLocaleString("en");
const s = (x: number, one: string, many?: string) => noun(x, one, many);

export function TakeoverPanel({ account, run, reach, publishes, frozen = "npm ci", noLock }: { noLock?: boolean /* the project commits no lockfile */; frozen?: string /* the install that keeps to the lockfile */; account: string; run: (accounts: string[]) => Promise<Takeover | null>; publishes?: number /* what the line above this box says the account can publish */; reach?: number /* the packages the graph above counts for this account */ }) {
  const [state, setState] = useState<{ for: string; t: Takeover | null; busy: boolean } | null>(null);
  const mine = state?.for === account ? state : null;
  const go = async () => {
    setState({ for: account, t: null, busy: true });
    try {
      setState({ for: account, t: await run([account]), busy: false });
    } catch {
      setState({ for: account, t: null, busy: false });
    }
  };
  if (!mine) {
    return (
      <p className="takeover-start">
        <button onClick={() => void go()}>Play out the takeover</button>{" "}
        <span className="hint">A simulation: it adds a fake malicious release of each package this account can publish to a copy of the graph and counts what an install without a lockfile would pick up. Nothing on npm or in your project changes.</span>
      </p>
    );
  }
  if (mine.busy) return <p className="hint">Writing the attacker's releases into a copy of the graph…</p>;
  const t = mine.t;
  if (!t || !t.releases.length) return <p className="hint">This account can publish none of your packages, so there is nothing to play out.</p>;
  const p = t.production;
  const packages = new Set(t.releases.map((r) => r.name)).size;
  const hit = p.replaced + p.dependents;
  const added = { nodes: t.after.nodes - t.before.nodes, relationships: t.after.relationships - t.before.relationships };
  return (
    <div className="takeover">
      <ol className="takeover-steps">
        <li><span className="step-num">{n(t.releases.length)}</span><span className="step-text">new {s(t.releases.length, "release")} the attacker could publish, in {count(packages, "package")} of this project that {account} can publish{publishes !== undefined && packages > publishes ? ", dev tools included" : ""}</span></li>
        <li><span className="step-num">{n(p.replaced)}</span><span className="step-text">of them a fresh install or an update would take into production</span></li>
        <li><span className="step-num">{n(hit)}</span><span className="step-text">production {s(hit, "package")} would then run the attacker's code{p.direct.length ? `, through ${p.direct.length === 1 ? "1 direct dependency" : `${p.direct.length} direct dependencies`}` : ""}</span></li>
        <li className="safe"><span className="step-num">{n(t.locked)}</span><span className="step-text">if you {noLock ? "commit a lockfile and install from it" : "install from the lockfile"} with <code>{frozen}</code>: it only installs the versions written down</span></li>
      </ol>
      {reach !== undefined && hit < reach && (
        <p className="hint">Why {n(hit)} and not the {n(reach)} in the graph: the graph counts every package that runs code {account} can publish. This counts where a new release would really arrive: only requests whose version range accepts it, and a package installed in two versions once.</p>
      )}
      {p.chains.length > 0 && (
        <>
          <p className="hint">Where the new releases come in:</p>
          <ul className="takeover-chains">
            {p.chains.map((c) => <li key={c.join(">")}><code>{c.join(" → ")}</code></li>)}
          </ul>
        </>
      )}
      {p.direct.length > 0 && <p className="hint">Direct dependencies they come through: {p.direct.join(", ")}.{" "}{t.installTime > p.replaced ? `Counting dev tools, ${n(t.installTime)} of the new releases would be installed on developer machines and in CI, where they could run at install time if the attacker adds an install script.` : "On developer machines and in CI, the same releases could run at install time if the attacker adds an install script."}</p>}
      <p className="hint relate-note">
        How Relate answered this: the page wrote {count(added.nodes, "new node")} and {count(added.relationships, "relationship")} into a copy
 of the graph (each new release, linked from every request whose version range accepts it), asked with Cypher what now reaches production, and threw the copy away.
      </p>
    </div>
  );
}
