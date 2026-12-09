// Path answers from src/core/routes.ts, each loaded when it is shown:
// - RoutesPanel: how one account reaches the project, and the single
//   packages it hangs on (in the account's focus view);
// - NarrowPoints: packages below the direct dependencies that are the only
//   way in for several accounts (under the fix plan).
// Plain markup; the page's CSS styles it.
import { useEffect, useState } from "react";
import type { AccountRoutes, Chokepoint, Without } from "../core/routes";
import { count } from "../core/plural";

const ROOT = "<root>";
const short = (key: string) => key.replace(/@[^@]*$/, "");
const chain = (keys: string[]) => keys.filter((k) => k !== ROOT).map(short).join(" → ");
const n = (x: number) => x.toLocaleString("en");
// Backticks in advice text become code.
const code = (s: string) => s.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

export function RoutesPanel({ account, load, stamp, onPackage, noLock }: { noLock?: boolean; account: string; load: (account: string) => Promise<AccountRoutes | null>; stamp?: unknown; onPackage?: (key: string) => void }) {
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
          {Math.min(...routes.groups.map((g) => g.links)) === 1
            ? <>Shortest way in: your project uses {pkg(nearest)} directly.</>
            : <>Shortest way in: to {pkg(nearest)}, with {n(Math.min(...routes.groups.map((g) => g.links)) - 1)} {Math.min(...routes.groups.map((g) => g.links)) === 2 ? "package" : "packages"} in between.</>}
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
          <strong>No single package to remove.</strong> {account} has separate ways in, so no one replacement takes it off your list. What helps instead: {noLock ? "commit a lockfile, install from it" : "install from the lockfile"} and let new releases wait (chapter 02).
        </p>
      )}
    </div>
  );
}

export function NarrowPoints({ load, stamp, onPackage, pin = "an `overrides` entry in package.json" }: { load: () => Promise<Chokepoint[]>; stamp: unknown; onPackage?: (key: string) => void; pin?: string }) {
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
        back. {code(pin.replace(/^./, (c) => c.toUpperCase()))} can pin or replace one without touching the dependency above it.
      </p>
      <ul>
        {points.map((c) => (
          <li key={c.key}>
            {onPackage ? <button className="link" onClick={() => onPackage(c.key)}><code>{c.key}</code></button> : <code>{c.key}</code>}: {count(c.accounts.length, "account")}
            {c.packages > 1 ? ` and ${n(c.packages - 1)} more ${c.packages === 2 ? "package" : "packages"} hang on it` : c.accounts.length === 1 ? " hangs on it" : " hang on it"}
            <span className="fix-who"> ({c.accounts.slice(0, 5).join(", ")}{c.accounts.length > 5 ? ` and ${n(c.accounts.length - 5)} more` : ""})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// The project without one package (in the package's focus view): what goes
// with it and which accounts lose their key. Relate takes the links into the
// package out, walks from the project again and puts them back.
export function WithoutPanel({ pkg, load, stamp, onPerson }: { pkg: string; load: (key: string) => Promise<{ without: Without; ms: number }>; stamp?: unknown; onPerson?: (account: string) => void }) {
  const [got, setGot] = useState<{ pkg: string; stamp: unknown; without: Without; ms: number } | null>(null);
  useEffect(() => {
    let live = true;
    load(pkg).then((r) => { if (live) setGot({ pkg, stamp, ...r }); }).catch(() => {});
    return () => { live = false; };
  }, [pkg, stamp, load]);
  const w = got && got.pkg === pkg && got.stamp === stamp ? got.without : null;
  if (!w || !w.removed.length) return null;
  return (
    <div className="routes">
      <h3>Your project without it</h3>
      {w.accounts.length > 0 ? (
        <p>
          <strong>{n(w.accounts.length)} {w.accounts.length === 1 ? "account loses its key" : "accounts lose their key"}</strong>
          {w.packages.length > 0 ? <>, and {n(w.packages.length)} more {w.packages.length === 1 ? "package goes" : "packages go"} with it</> : null}: every chain to what {w.accounts.length === 1 ? "it" : "they"} can publish runs through{" "}
          <code>{short(pkg)}</code>. {count(w.left.accounts, "account")} and {count(w.left.packages, "package")} are left.

        </p>
      ) : (
        <p>
          <strong>No account loses its key.</strong>{" "}
          {w.packages.length > 0 ? `${n(w.packages.length)} more ${w.packages.length === 1 ? "package goes" : "packages go"} with it, but everyone` : "Everyone"} who can publish it also comes in another way.
        </p>
      )}
      {w.accounts.length > 0 && (
        <p className="accounts">
          {w.accounts.slice(0, 24).map((a) => (onPerson ? <button key={a} className="link" onClick={() => onPerson(a)}>{a}</button> : <span key={a}>{a} </span>))}
          {w.accounts.length > 24 && <span> and {n(w.accounts.length - 24)} more</span>}
        </p>
      )}
      <p className="hint">Relate took the links into this package out of the graph, walked from your project again and put them back: {Math.max(1, Math.round(got!.ms))} ms.</p>
    </div>
  );
}
