// The first thing a team can do, from src/core/policy.ts: a policy to commit.
// Updates of the dependencies that bring the widest-reaching or lone accounts
// wait longer, new accounts fail CI, and only the known install scripts run.
import { useState } from "react";
import type { Policy } from "../core/policy";
import { advice } from "../core/manager";
import { count } from "../core/plural";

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
        A wait of a few days is well outside that.
      </p>
      <ul className="points">
        <li>
          <strong>{n(slow.length)} of your {n(direct)} {scopeLabel} {direct === 1 ? "dependency" : "dependencies"} would wait {count(days.slow, "day")}.</strong>{" "}
          {slow.length === 1 ? "It brings" : "They bring"} in code from {wide.slice(0, 3).join(", ")}{wide.length > 3 ? `, or ${n(wide.length - 3)} other wide-reaching ${wide.length - 3 === 1 ? "account" : "accounts"}` : ""}{lone ? slow.length === 1 ? ", or only one account can publish it" : lone === slow.length ? ", or only one account can publish each of them" : <>, or only one account can publish them ({n(lone)} of the {n(slow.length)})</> : null}.
        </li>
        <li><strong>Every other dependency would wait {count(days.all, "day")}</strong> before your update bot (Renovate) offers a new release.</li>
        <li><strong>A change that brings in a new account would be stopped by the automatic checks (CI)</strong> until someone has looked at it.</li>
        {scripts.length ? <li><strong>Only {scripts.length === 1 ? <code>{scripts[0]}</code> : `these ${n(scripts.length)} packages`} may run an install script.</strong></li> : null}
      </ul>
      <div className="policy-files">
        <details className="policy-slow">
          <summary>{slow.length === 1 ? "The dependency" : `The ${count(slow.length, "dependency", "dependencies")}`} that {slow.length === 1 ? "waits" : "wait"} {count(days.slow, "day")}</summary>

          <p className="chips">{slow.map((s) => <code key={s.name}>{s.name}</code>)}</p>
        </details>
        <FileBlock name="renovate.json" text={policy.files.renovate} />
        {policy.files.age
          ? <FileBlock name={policy.files.age.file} text={policy.files.age.text} />
          : <p className="aside">{advice(policy.manager).name} has no release-age setting of its own; the Renovate wait above still applies to update pull requests.</p>}
        <FileBlock name=".github/workflows/ci.yml (steps)" text={policy.files.ci} />
        {policy.files.scripts ? <FileBlock name="Install scripts" text={policy.files.scripts} /> : null}
      </div>
    </div>
  );
}
