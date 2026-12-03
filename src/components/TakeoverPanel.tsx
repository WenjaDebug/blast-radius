// "Play out the takeover": the attacker's new releases written into a scratch
// copy of the graph in the worker (src/core/takeover.ts), answered with
// Cypher, and thrown away. Plain markup; the page's CSS styles it.
import { useState } from "react";
import type { Takeover } from "../core/takeover";

const n = (x: number) => x.toLocaleString("en");

export function TakeoverPanel({ account, run }: { account: string; run: (accounts: string[]) => Promise<Takeover | null> }) {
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
        <span className="hint">Writes the new releases an attacker could publish into a copy of the graph, asks what a fresh install would take, then throws the copy away.</span>
      </p>
    );
  }
  if (mine.busy) return <p className="hint">Writing the attacker's releases into a copy of the graph…</p>;
  const t = mine.t;
  if (!t || !t.releases.length) return <p className="hint">This account can publish none of your packages, so there is nothing to play out.</p>;
  const p = t.production;
  const packages = new Set(t.releases.map((r) => r.name)).size;
  return (
    <div className="takeover">
      <p>
        The attacker publishes <strong>{n(t.releases.length)} new patch releases</strong>, one per release line of the {n(packages)} packages you have that {account} can publish.
        With your lockfile and <code>npm ci</code>, none of them would be installed.
      </p>
      <p>
        A fresh install or an update would take <strong>{n(p.replaced)}</strong> of them into production, and {n(p.dependents)} more production packages depend on those
        {p.direct.length ? <>, through {p.direct.length === 1 ? "your direct dependency" : `${p.direct.length} of your direct dependencies`}: {p.direct.join(", ")}.</> : "."}
        {" "}{t.installTime > p.replaced ? `Counting dev tools, ${n(t.installTime)} would be installed on developer machines and in CI, where they could run at install time if the attacker adds an install script.` : "On developer machines and in CI, the same releases could run at install time if the attacker adds an install script."}
      </p>
      {p.chains.length > 0 && (
        <ul className="takeover-chains">
          {p.chains.map((c) => <li key={c.join(">")}><code>{c.join(" → ")}</code></li>)}
        </ul>
      )}
      <p className="hint">Each new release is a <code>(:Package {"{malicious: true}"})</code> node with a <code>DEPENDS_ON</code> edge from every request whose range accepts it; then plain Cypher. The CLI (<code>--takeover</code>) does the same inside a Relate transaction and rolls it back.</p>
    </div>
  );
}
