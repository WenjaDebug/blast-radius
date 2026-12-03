// Path answers from src/core/routes.ts, each loaded when it is shown:
// - RoutesPanel: how one account reaches the project, and the single
//   packages it hangs on (in the account's focus view);
// - NarrowPoints: packages below the direct dependencies that are the only
//   way in for several accounts (under the fix plan).
// Plain markup; the page's CSS styles it.
import { useEffect, useState } from "react";
import type { AccountRoutes, Chokepoint } from "../core/routes";

const ROOT = "<root>";
const short = (key: string) => key.replace(/@[^@]*$/, "");
const chain = (keys: string[]) => keys.filter((k) => k !== ROOT).map(short).join(" → ");
const n = (x: number) => x.toLocaleString("en");

export function RoutesPanel({ account, load, stamp, onPackage }: { account: string; load: (account: string) => Promise<AccountRoutes | null>; stamp?: unknown; onPackage?: (key: string) => void }) {
  // The answer is kept with what it answers, so an old one is never shown.
  const [got, setGot] = useState<{ account: string; stamp: unknown; routes: AccountRoutes | null } | null>(null);
  useEffect(() => {
    let live = true;
    load(account).then((routes) => { if (live) setGot({ account, stamp, routes }); }).catch(() => {});
    return () => { live = false; };
  }, [account, stamp, load]);
  const routes = got && got.account === account && got.stamp === stamp ? got.routes : null;
  if (!routes) return null;
  const pkg = (key: string) => (onPackage ? <button className="link" onClick={() => onPackage(key)}><code>{short(key)}</code></button> : <code>{short(key)}</code>);
  const nearest = routes.shortest[routes.shortest.length - 1];
  return (
    <div className="routes">
      <h3>How {account} gets in</h3>
      <p>
        Through {routes.through.length === 1 ? "one of your direct dependencies" : `${n(routes.through.length)} of your direct dependencies`}. One chain for each:
      </p>
      <ul>
        {routes.through.slice(0, 8).map((t) => <li key={t.direct}>{chain(t.chain)}</li>)}
        {routes.through.length > 8 && <li>and {n(routes.through.length - 8)} more</li>}
      </ul>
      {routes.groups.length > 0 && (
        <p className="hint">
          To the nearest of its packages, {pkg(nearest)}: {routes.groups.map((g) => `${n(g.chains)} ${g.chains === 1 ? "chain" : "chains"} of ${g.links} ${g.links === 1 ? "link" : "links"}`).join(", ")}.
        </p>
      )}
      {routes.gatekeepers.length > 0 ? (
        <p>
          <strong>{account} hangs on {routes.gatekeepers.length === 1 ? "one package" : `${routes.gatekeepers.length} packages`}:</strong>{" "}
          {routes.gatekeepers.map((k, i) => <span key={k}>{i ? ", " : ""}{pkg(k)}</span>)}. Every chain to everything {account} can publish runs through{" "}
          {routes.gatekeepers.length === 1 ? "it" : "each of them"}, so replacing {routes.gatekeepers.length === 1 ? "it" : "any one"} takes {account} off your list.
        </p>
      ) : (
        <p>
          <strong>No single package to remove.</strong> {account} has separate ways in, so no one replacement takes it off your list. Locking versions is the defence here.
        </p>
      )}
    </div>
  );
}

export function NarrowPoints({ load, stamp, onPackage }: { load: () => Promise<Chokepoint[]>; stamp: unknown; onPackage?: (key: string) => void }) {
  const [got, setGot] = useState<{ stamp: unknown; points: Chokepoint[] } | null>(null);
  useEffect(() => {
    let live = true;
    load().then((r) => { if (live) setGot({ stamp, points: r.filter((c) => !c.direct && c.accounts.length >= 2).slice(0, 4) }); }).catch(() => {});
    return () => { live = false; };
  }, [stamp, load]);
  const points = got && got.stamp === stamp ? got.points : [];
  if (!points.length) return null;
  return (
    <div className="narrow-points">
      <h3>Narrow points deeper down</h3>
      <p>
        Packages you never asked for that are the only way in for several accounts. Relate took each one out of the graph, walked from your project again, and put it
        back. An <code>overrides</code> entry in package.json can pin or replace one without touching the dependency above it.
      </p>
      <ul>
        {points.map((c) => (
          <li key={c.key}>
            {onPackage ? <button className="link" onClick={() => onPackage(c.key)}><code>{c.key}</code></button> : <code>{c.key}</code>}: {n(c.accounts.length)} accounts
            {c.packages > 1 ? ` and ${n(c.packages - 1)} more ${c.packages === 2 ? "package" : "packages"} hang on it` : " hang on it"}
            <span className="fix-who"> ({c.accounts.slice(0, 5).join(", ")}{c.accounts.length > 5 ? ` and ${n(c.accounts.length - 5)} more` : ""})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
