// An incident's malicious release as a pull request: the trust diff of that
// update (src/core/incidentDiff.ts), what a reviewer or the Keyholders Action
// would have seen. Plain markup; the page's CSS styles it.
import { useState } from "react";
import type { TrustDiff } from "../core/diff";
import { count } from "../core/plural";
import type { Incident } from "../data/incidents";

const n = (x: number) => x.toLocaleString("en");

export function UpdateDiffPanel({ update, run }: { update: NonNullable<Incident["update"]>; run: () => Promise<TrustDiff | null> }) {
  const [diff, setDiff] = useState<TrustDiff | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const go = () => { setBusy(true); void run().then(setDiff).catch(() => setDiff(null)).finally(() => setBusy(false)); };
  return (
    <div className="update-diff">
      <h3>The same release as a pull request</h3>
      {diff === undefined ? (
        <p>
          A bot or a colleague opens a pull request that updates <code>{update.name}</code> to {update.version}.{" "}
          <button type="button" className="secondary" disabled={busy} onClick={go}>{busy ? "Diffing…" : "Run the trust diff on it"}</button>
        </p>
      ) : diff === null ? (
        <p>This project has no {update.name} release that {update.version} would replace.</p>
      ) : (
        <>
          <p className="headline">
            Trust diff: {n(diff.before.packages)} → {count(diff.after.packages, "package")}, {n(diff.before.people)} → <strong>{count(diff.after.people, "account")}</strong>
 ({n(diff.added.length)} new).
          </p>
          <ul>
            {diff.added.map((a) => (
              <li key={a.person}><strong>{a.person}</strong> can publish {a.packages.map((p) => p.replace(/@[^@]+$/, "")).join(", ")}, reaching {n(a.reach)} {a.reach === 1 ? "package" : "packages"}: {a.chain.map((k) => k.replace(/@[^@]+$/, "")).join(" → ")}</li>
            ))}
          </ul>
          <p>
            {diff.added.length > 0
              ? <>The Keyholders Action with <code>max-new-accounts: 0</code> fails this pull request and names the new account and the chain. That is a fact list, not a verdict: it does not know the release is malicious, only that something new can now publish into your app.</>
              : <>No new account: the diff would not have flagged this update.</>}
          </p>
        </>
      )}
    </div>
  );
}
