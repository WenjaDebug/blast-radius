// The fix plan from src/core/fixes.ts: which direct dependencies, dropped or
// replaced by something that brings no new accounts, cut the most accounts,
// each step recounted by Relate. Plain markup; the page's CSS styles it.
import { day } from "../core/day";
import { count } from "../core/plural";
import { useState } from "react";
import type { FixPlan } from "../core/fixes";
import { ALTERNATIVES } from "../data/alternatives";

// Replacements measured with the CLI for the example (public/examples/acme-webshop/alternatives.json).
export interface Measured { takenAt: string; replacements: Record<string, { to: string; before: number; after: number; added: number; removed: number; newSingle?: string[] }> }
const instead = (to: string) => (to ? <code>{to}</code> : "what Node has built in");

const n = (x: number) => x.toLocaleString("en");

type Recount = (removed: string[]) => Promise<{ accounts: number; ms: number }>;

export function FixPanel({ plan, scopeLabel, measured, recount, onPerson, onRecount }: { plan: FixPlan; scopeLabel: string; measured?: Measured | null; recount?: Recount; onPerson?: (person: string) => void; onRecount?: (r: { accounts: number; names: string[] } | null) => void }) {
  const last = plan.steps.at(-1);
  // "Try without it": the steps the reader applied, recounted by Relate on the spot.
  const [applied, setApplied] = useState<string[]>([]);
  const [result, setResult] = useState<{ accounts: number; ms: number } | null>(null);
  // The steps build on each other, as the numbers in each line do: trying step 3
  // takes away steps 1 to 3, and putting step 2 back keeps only step 1.
  const toggle = (key: string) => {
    const at = plan.steps.findIndex((s) => s.key === key);
    const next = plan.steps.slice(0, applied.includes(key) ? at : at + 1).map((s) => s.key);
    setApplied(next);
    if (!next.length || !recount) { setResult(null); onRecount?.(null); return; }
    const names = plan.steps.filter((s) => next.includes(s.key)).map((s) => s.name);
    void recount(next).then((r) => { setResult(r); onRecount?.({ accounts: r.accounts, names }); }).catch(() => { setResult(null); onRecount?.(null); });
  };
  const appliedNames = plan.steps.filter((s) => applied.includes(s.key)).map((s) => s.name);
  const swaps = Object.entries(measured?.replacements ?? {}).sort((a, b) => (a[1].after - a[1].before) - (b[1].after - b[1].before));
  const top = plan.stubborn[0];
  const inPlan = new Set(plan.steps.map((s) => s.name));
  const measuredSteps = swaps.filter(([name]) => inPlan.has(name));
  const otherSwaps = swaps.filter(([name]) => !inPlan.has(name));
  return (
    <div className="fix-plan" id="fix-plan">
      <h3>The changes that cut the most accounts here</h3>
      {plan.steps.length === 0 ? (
        <p>No single direct dependency brings more than one account that nothing else brings, so dropping packages will not shrink this number. Locking versions (below) is what helps.</p>
      ) : (
        <>
          <ol>
            {plan.steps.map((s, i) => (
              <li key={s.key}>
                Replace or drop <code>{s.name}</code>: {n(s.removes.length)} fewer {s.removes.length === 1 ? "account" : "accounts"} {scopeLabel}
                {" "}({n(i ? plan.steps[i - 1].accountsAfter : plan.accountsBefore)} → <strong>{n(s.accountsAfter)}</strong>).
                <span className="fix-who"> {s.removes.slice(0, 6).join(", ")}{s.removes.length > 6 ? ` and ${n(s.removes.length - 6)} more` : ""}.</span>
                {recount && <button type="button" className="link fix-try" aria-pressed={applied.includes(s.key)} onClick={() => toggle(s.key)}>{applied.includes(s.key) ? "Put it back" : "Try without it"}</button>}
                {result && applied.at(-1) === s.key && (
                  <span className="fix-applied" aria-live="polite">
                    {" "}Relate recounted the graph without {appliedNames.length === 1 ? "it" : `${appliedNames.slice(0, -1).join(", ")} and ${appliedNames.at(-1)}`} in {result.ms < 1 ? "under 1" : n(Math.round(result.ms))} ms: <strong>{n(plan.accountsBefore)} → {count(result.accounts, "account")}</strong>.
                  </span>
                )}
                {ALTERNATIVES[s.name] && (() => {
                  const alt = ALTERNATIVES[s.name];
                  const m = measured?.replacements[s.name];
                  return m ? (
                    <span className="fix-alt"> Measured with {instead(alt.to)} instead: {n(m.before)} → <strong>{n(m.after)}</strong> ({n(m.removed)} gone, {n(m.added)} new{m.newSingle?.length ? <>, and {m.newSingle.length === 1 ? "one new package" : `${n(m.newSingle.length)} new packages`} only one account can publish: {m.newSingle.join(", ")}</> : ""}).</span>
                  ) : (
                    <span className="fix-alt"> Possible replacement: {instead(alt.to)} ({alt.why}). Not measured here; the command-line tool measures it.</span>
                  );
                })()}
              </li>
            ))}
          </ol>
          <p className="fix-sum">
            Dropping {plan.steps.length === 1 ? "it" : `these ${plan.steps.length}`} would take the count from {n(plan.accountsBefore)} to <strong>{count(last!.accountsAfter, "account")}</strong>
            {" "}({Math.round((100 * (plan.accountsBefore - last!.accountsAfter)) / Math.max(1, plan.accountsBefore))}% fewer); Relate recounted the graph after every step.
            {" "}A replacement brings its own accounts, so measure it before you switch{measuredSteps.length ? <>: {measuredSteps.map(([name, m], i) => <span key={name}>{i ? "; " : ""}{instead(m.to)} instead of <code>{name}</code> gives {n(m.after)}{m.after > m.before ? <strong>, more than now</strong> : ""}</span>)}.</> : "."}
          </p>
          {plan.naive && (
            <p className="fix-naive">
              For comparison, dropping the {plan.naive.names.length === 1 ? "dependency" : `${plan.naive.names.length} dependencies`} that {plan.naive.names.length === 1 ? "brings" : "bring"} the most accounts
 ({plan.naive.names.map((x, i) => <span key={x}>{i ? ", " : ""}<code>{x}</code></span>)}) would leave {n(plan.naive.accountsAfter)}: they share most of their accounts with the rest.
            </p>
          )}
        </>
      )}
      {otherSwaps.length > 0 && (
        <p className="fix-swaps">
          Other replacements measured by resolving the lockfile with npm ({day(measured!.takenAt)}):{" "}
          {otherSwaps.map(([name, m], i) => (
            <span key={name}>{i ? "; " : ""}<code>{name}</code> → {instead(m.to)}: {m.after < m.before ? `${n(m.before - m.after)} fewer` : m.after > m.before ? <strong>{n(m.after - m.before)} more</strong> : "no change"}</span>
          ))}. A replacement is not automatically lighter.
        </p>
      )}
      {top && top.through > 1 && (
        <p className="fix-stubborn">
          No small change removes {onPerson ? <button type="button" className="link inline" onClick={() => onPerson(top.account)}>{top.account}</button> : <strong>{top.account}</strong>}: that account comes in through {n(top.through)} of your {n(top.of)} direct {top.of === 1 ? "dependency" : "dependencies"}.
 For accounts like that, the defences below are what helps.
        </p>
      )}
    </div>
  );
}
