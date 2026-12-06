// The first thing a team can do, from src/core/policy.ts: a policy to commit.
// Updates of the dependencies that bring the widest-reaching or lone accounts
// wait longer, new accounts fail CI, and only the known install scripts run.
import { useState } from "react";
import type { Policy } from "../core/policy";

const n = (x: number) => x.toLocaleString("en");

function FileBlock({ name, text }: { name: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => setCopied(false));
  };
  return (
    <div className="policy-file">
      <div className="policy-file-head"><code>{name}</code> <button type="button" className="link small" onClick={copy}>{copied ? "Copied" : "Copy"}</button></div>
      <pre className="long">{text}</pre>
    </div>
  );
}

export function PolicyPanel({ policy, scopeLabel }: { policy: Policy; scopeLabel: string }) {
  const { slow, wide, scripts, days, direct } = policy;
  const lone = slow.filter((s) => s.lone).length;
  return (
    <div className="policy">
      <h3>First: commit a policy</h3>
      <p>
        <strong>Make new releases wait.</strong> The three attacks replayed on this page had their malicious releases online for about one to three hours.
        A wait of a few days before your update bot (Renovate) offers a new release is well outside that.
      </p>
      <p>
        From the graph: <strong>{n(slow.length)} of your {n(direct)} {scopeLabel} dependencies</strong> get the longer wait of {days.slow} days, the ones that bring in code from
        {" "}{wide.slice(0, 3).join(", ")}{wide.length > 3 ? ` or ${n(wide.length - 3)} other wide-reaching accounts` : ""}{lone ? <>, or that one account alone can publish ({n(lone)})</> : null}.
        {" "}Every other dependency waits {days.all} days. A pull request that adds an account fails CI{scripts.length ? <>, and only {scripts.length === 1 ? <code>{scripts[0]}</code> : `these ${n(scripts.length)} packages`} may run an install script</> : null}.
      </p>
      <div className="policy-files">
        <p className="policy-slow">{slow.map((s, i) => <span key={s.name}>{i ? ", " : ""}<code>{s.name}</code></span>)}</p>
        <FileBlock name="renovate.json" text={policy.files.renovate} />
        <FileBlock name=".npmrc" text={policy.files.npmrc} />
        <FileBlock name=".github/workflows/ci.yml (steps)" text={policy.files.ci} />
      </div>
    </div>
  );
}
