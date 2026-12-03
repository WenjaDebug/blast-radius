// The fix plan from src/core/fixes.ts: which direct dependencies, dropped or
// replaced by something that brings no new accounts, cut the most accounts,
// each step recounted by Relate. Plain markup; the page's CSS styles it.
import { useEffect, useState } from "react";
import type { FixPlan } from "../core/fixes";
import { ALTERNATIVES } from "../data/alternatives";

// Replacements measured with the CLI for the example (public/examples/acme-webshop/alternatives.json).
export interface Measured { takenAt: string; replacements: Record<string, { to: string; before: number; after: number; added: number; removed: number; newSingle?: string[] }> }
const instead = (to: string) => (to ? <code>{to}</code> : "what Node has built in");

const n = (x: number) => x.toLocaleString("en");

type Recount = (removed: string[]) => Promise<{ accounts: number; ms: number }>;

export function FixPanel({ plan, scopeLabel, measured, recount }: { plan: FixPlan; scopeLabel: string; measured?: Measured | null; recount?: Recount }) {
  const last = plan.steps.at(-1);
  // "Try without it": the steps the reader applied, recounted by Relate on the spot.
  const [applied, setApplied] = useState<string[]>([]);
  const [result, setResult] = useState<{ accounts: number; ms: number } | null>(null);
  useEffect(() => { setApplied([]); setResult(null); }, [plan]);
  const toggle = (key: string) => {
    const next = applied.includes(key) ? applied.filter((k) => k !== key) : [...applied, key];
    setApplied(next);
    if (!next.length || !recount) { setResult(null); return; }
    void recount(next).then(setResult).catch(() => setResult(null));
  };
  const appliedNames = plan.steps.filter((s) => applied.includes(s.key)).map((s) => s.name);
  const swaps = Object.entries(measured?.replacements ?? {}).sort((a, b) => (a[1].after - a[1].before) - (b[1].after - b[1].before));
  const top = plan.stubborn[0];
  return (
    <div className="fix-plan">
      <h3>The changes that cut the most accounts here</h3>
      {plan.steps.length === 0 ? (
        <p>No single direct dependency brings more than one account that nothing else brings, so dropping packages will not shrink this number. Locking versions (below) is what helps.</p>
      ) : (
        <>
          <ol>
            {plan.steps.map((s, i) => (
              <li key={s.key}>
                Replace or drop <code>{s.name}</code>: {n(s.removes.length)} {i ? "more " : ""}accounts that only it brings {scopeLabel}{i ? " once the ones above are gone" : ""}
                {" "}({n(i ? plan.steps[i - 1].accountsAfter : plan.accountsBefore)} → <strong>{n(s.accountsAfter)}</strong>).
                <span className="fix-who"> {s.removes.slice(0, 6).join(", ")}{s.removes.length > 6 ? ` and ${n(s.removes.length - 6)} more` : ""}.</span>
                {recount && <button type="button" className="link fix-try" aria-pressed={applied.includes(s.key)} onClick={() => toggle(s.key)}>{applied.includes(s.key) ? "Put it back" : "Try without it"}</button>}
                {ALTERNATIVES[s.name] && (() => {
                  const alt = ALTERNATIVES[s.name];
                  const m = measured?.replacements[s.name];
                  return m ? (
                    <span className="fix-alt"> Measured with {instead(alt.to)} instead: {n(m.before)} → <strong>{n(m.after)}</strong> ({n(m.removed)} gone, {n(m.added)} new{m.newSingle?.length ? <>, and {m.newSingle.length === 1 ? "one new package" : `${n(m.newSingle.length)} new packages`} only one account can publish: {m.newSingle.join(", ")}</> : ""}).</span>
                  ) : (
                    <span className="fix-alt"> A lead: {instead(alt.to)} ({alt.why}). Measure it with <code>--replace {s.name}={alt.to}</code>.</span>
                  );
                })()}
              </li>
            ))}
          </ol>
          <p className="fix-sum">
            {plan.steps.length === 1 ? "This change takes" : `These ${plan.steps.length} changes take`} the count from {n(plan.accountsBefore)} to {n(last!.accountsAfter)} accounts
            ({Math.round((100 * (plan.accountsBefore - last!.accountsAfter)) / Math.max(1, plan.accountsBefore))}% fewer), assuming a replacement brings no new accounts. Relate recounted the graph without them after every step.
          </p>
          {result && appliedNames.length > 0 && (
            <p className="fix-applied" aria-live="polite">
              Without {appliedNames.map((x, i) => <span key={x}>{i ? (i === appliedNames.length - 1 ? " and " : ", ") : ""}<code>{x}</code></span>)}, Relate recounted the graph in {result.ms < 1 ? "under 1" : n(Math.round(result.ms))} ms: <strong>{n(plan.accountsBefore)} → {n(result.accounts)} accounts</strong>.
            </p>
          )}
          {plan.naive && (
            <p className="fix-naive">
              For comparison, dropping the {plan.naive.names.length === 1 ? "dependency" : `${plan.naive.names.length} dependencies`} that bring the most accounts ({plan.naive.names.map((x, i) => <span key={x}>{i ? ", " : ""}<code>{x}</code></span>)}) would leave {n(plan.naive.accountsAfter)}: they share most of their accounts with the rest.
            </p>
          )}
        </>
      )}
      {swaps.length > 0 && (
        <p className="fix-swaps">
          Replacements measured by resolving the lockfile with npm ({measured!.takenAt}):{" "}
          {swaps.map(([name, m], i) => (
            <span key={name}>{i ? "; " : ""}<code>{name}</code> → {instead(m.to)}: {m.after < m.before ? `${n(m.before - m.after)} fewer` : m.after > m.before ? <strong>{n(m.after - m.before)} more</strong> : "no change"}</span>
          ))}. A replacement is not automatically lighter.
        </p>
      )}
      {top && top.through > 1 && (
        <p className="fix-stubborn">
          No small change removes <strong>{top.account}</strong>: that account comes in through {n(top.through)} of your {n(top.of)} direct dependencies. For accounts like that, the steps below are the defence.
        </p>
      )}
    </div>
  );
}
