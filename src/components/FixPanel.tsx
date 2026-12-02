// The fix plan from src/core/fixes.ts: which direct dependencies, dropped or
// replaced by something that brings no new accounts, cut the most accounts,
// each step recounted by Relate. Plain markup; the page's CSS styles it.
import type { FixPlan } from "../core/fixes";

const n = (x: number) => x.toLocaleString("en");

export function FixPanel({ plan, scopeLabel }: { plan: FixPlan; scopeLabel: string }) {
  const last = plan.steps.at(-1);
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
              </li>
            ))}
          </ol>
          <p className="fix-sum">
            {plan.steps.length === 1 ? "This change takes" : `These ${plan.steps.length} changes take`} the count from {n(plan.accountsBefore)} to {n(last!.accountsAfter)} accounts
            ({Math.round((100 * (plan.accountsBefore - last!.accountsAfter)) / Math.max(1, plan.accountsBefore))}% fewer), assuming a replacement brings no new accounts. Relate recounted the graph without them after every step.
          </p>
        </>
      )}
      {top && top.through > 1 && (
        <p className="fix-stubborn">
          No small change removes <strong>{top.account}</strong>: that account comes in through {n(top.through)} of your {n(top.of)} direct dependencies. For accounts like that, the steps below are the defence.
        </p>
      )}
    </div>
  );
}
