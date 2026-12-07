// Code that runs at npm install (src/core/install.ts): which packages have an
// install script, who can publish them, and the npm 12 command that approves
// only those. Plain markup; the page's CSS styles it.
import type { InstallScripts } from "../core/install";

const n = (x: number) => x.toLocaleString("en");

export function InstallPanel({ scripts, scopeLabel }: { scripts: InstallScripts; scopeLabel: string }) {
  if (!scripts.known) return null;
  const names = [...new Set(scripts.packages.map((p) => p.name))];
  if (!names.length) {
    return <div className="install-scripts"><h3>Code that runs at npm install</h3><p>No package {scopeLabel} has an install script, so nothing runs before your app starts.</p></div>;
  }
  return (
    <div className="install-scripts">
      <h3>Code that runs at npm install</h3>
      <p>
        <strong>{names.length === 1 ? "One package" : `${n(names.length)} packages`} {scopeLabel} {names.length === 1 ? "runs an install script" : "run install scripts"}</strong>,
        and {n(scripts.accounts.length)} {scripts.accounts.length === 1 ? "account" : "accounts"} can publish {names.length === 1 ? "it" : "them"}.
        Such a script runs on every machine that installs this project, laptops and CI included, before your app starts.
      </p>
      <p className="aside">The axios takeover in March 2026 delivered its payload this way, through the install script of a new dependency.</p>
      <ul>
        {scripts.packages.map((p) => (
          <li key={`${p.name}@${p.version}`}>
            <code>{p.name}</code> {p.version}{p.dev ? " (dev tool)" : ""}: {p.accounts.length ? p.accounts.join(", ") : "no account known"}
            {p.chain.length > 1 && <span className="install-chain"> (through {p.chain.slice(0, -1).join(" → ")})</span>}
          </li>
        ))}
      </ul>
      <p className="approve">
        <strong>What to do.</strong> npm 12 blocks dependency install scripts until you approve them, so a new package's script does not run.
        Approve only these, pinned to the versions you have:
      </p>
      <pre className="long">npm approve-scripts {names.join(" ")}</pre>
      <details>
        <summary>With pnpm</summary>
        <p>pnpm 11 also blocks them until they are listed. Allow these versions only, in <code>pnpm-workspace.yaml</code>:</p>
        <pre className="long">{["allowBuilds:", ...[...new Map(scripts.packages.map((p) => [`${p.name}@${p.version}`, p])).keys()].map((k) => `  ${k.startsWith("@") ? `'${k}'` : k}: true`)].join("\n")}</pre>
      </details>
    </div>
  );
}
