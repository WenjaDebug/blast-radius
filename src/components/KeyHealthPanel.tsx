// Sleeping keys and the release guard on the page. The release history comes
// from a snapshot (public/examples/<id>/history.json) for the example
// projects; for any other project it is in the CLI, because it needs one
// large npm request per package.
import { day } from "../core/day";
import { count, noun } from "../core/plural";
import { useEffect, useState, type CSSProperties } from "react";
import type { RelateClient } from "../worker/client";
import type { HistorySnapshot, KeyActivity, SilentKey, SilentSummary, SleepingKey, Unattended } from "../core/keys";
import type { BacktestSummary } from "../core/backtest";
import { QueryPanel } from "./QueryPanel";

export type Keys = { activity: KeyActivity; sleeping: SleepingKey[]; unattended: Unattended[]; silent?: { summary: SilentSummary; top: SilentKey[] } };

const year = (iso: string | null) => (iso ? iso.slice(0, 4) : "never");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// One date style on the page: "Jul 2018" and "26 May 2018" instead of ISO stamps.
const month = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const isoDays = (text: string) => text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_, y, m, d) => `${Number(d)} ${MONTHS[Number(m) - 1]} ${y}`);
const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
const bar = (v: number, max: number) => ({ "--bar": `${pct(v, max)}%` }) as CSSProperties;

const SIGNAL_SHORT: Record<string, string> = {
  "provenance-dropped": "provenance gone",
  "new-uploader": "new uploader",
  "key-woke": "key woke up",
  dormant: "years of silence",
  "lines-at-once": "old and new versions at once",
  "install-script-added": "new install script",
  "young-dependency": "brand-new dependency",
};

export interface KeySummary { keys: Keys | null; hit: number; takeovers: number; pending: boolean } // pending: the history is still being read

export function KeyHealthPanel({ client, historyId, scope, loadCount, onPerson, onSummary, rightsAsOf }: {
  client: RelateClient;
  historyId: string | null; // the example whose snapshot holds the history; null: none
  scope: string; // re-asks when the graph switches between production and everything
  loadCount: number; // re-applies the history after each load of the graph
  onPerson: (person: string) => void;
  onSummary?: (s: KeySummary) => void; // the first screen shows the same numbers
  rightsAsOf?: string; // when npm's publish rights were read (snapshot), for the date line
}) {
  const [keys, setKeys] = useState<Keys | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "none" | "ready">("idle");
  const [bt, setBt] = useState<BacktestSummary[] | null>(null);
  const [held, setHeld] = useState<BacktestSummary[] | null>(null);
  const [held2, setHeld2] = useState<BacktestSummary[] | null>(null);

  useEffect(() => {
    const get = (f: string) => fetch(`${import.meta.env.BASE_URL}examples/${f}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    get("backtest.json").then(setBt);
    get("backtest-held-out.json").then(setHeld);
    get("backtest-held-out-2.json").then(setHeld2);
  }, []);

  useEffect(() => {
    let live = true;
    setKeys(null);
    if (!historyId) { setState("none"); return; }
    setState("loading");
    fetch(`${import.meta.env.BASE_URL}examples/${historyId}/history.json`)
      .then((r) => (r.ok ? (r.json() as Promise<HistorySnapshot>) : null))
      .then(async (snap) => {
        if (!live) return;
        if (!snap) { setState("none"); return; }
        await client.history(snap);
        const k = await client.keys(8);
        if (live) { setKeys(k); setState(k ? "ready" : "none"); }
      })
      .catch(() => live && setState("none"));
    return () => { live = false; };
  }, [client, historyId, loadCount]);

  // The other graph (production / everything) already holds the history.
  useEffect(() => {
    if (state !== "ready") return;
    let live = true;
    void client.keys(8).then((k) => { if (live && k) setKeys(k); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  // The first screen quotes the takeovers the guard was not built on: the honest number.
  useEffect(() => {
    const out = held && held2 ? [...held, ...held2] : null;
    onSummary?.({ keys, hit: out?.filter((r) => r.flagged).length ?? 0, takeovers: out?.length ?? 0, pending: state === "loading" });
  }, [keys, held, held2, onSummary, state]);

  const a = keys?.activity;
  const idle = a ? a.asleep + a.never : 0;
  const hit = bt?.filter((r) => r.flagged).length ?? 0;
  const releases = bt?.reduce((s, r) => s + r.releases, 0) ?? 0;
  const flagged = bt?.reduce((s, r) => s + r.flagged, 0) ?? 0;

  return (
    <section className="keyhealth" id="keys">
      <h2>Sleeping keys</h2>
      {state === "loading" && <p className="hint">Reading who released each package, and when…</p>}
      {state === "none" && (
        <p className="hint">
          Which of these accounts still use their key needs the full release history of every package, one large npm request each. The example projects
          above carry a snapshot of it; for this project, run the CLI: <code>keyholders package-lock.json</code> prints the sleeping keys, and
          <code> --diff git:origin/main</code> adds the release guard.
        </p>
      )}
      {a && a.accounts > 0 && (
        <>
          <p className="headline">
            <strong>{idle}</strong> of the {count(a.accounts, "account")} that can publish code here {noun(idle, "has", "have")} not released any of it in two years
            {" "}({a.asleep}) or ever ({a.never}). {idle === 1 ? "Its key still works. Code it" : "Their keys still work. Code one of them"} can publish runs in{" "}
            <strong>{a.sleepingReach}</strong> of {count(a.packages, "package")} ({pct(a.sleepingReach, a.packages)}%).
          </p>
          <div className="kh-split" role="img" aria-label={`${count(a.active, "account")} released here in the last two years, ${a.asleep} not in two years, ${a.never} never`}>
            <span className="kh-active" style={{ flexGrow: a.active }}>{a.active} in use</span>
            <span className="kh-asleep" style={{ flexGrow: a.asleep }}>{a.asleep} asleep</span>
            <span className="kh-never" style={{ flexGrow: a.never }}>{a.never} never used</span>
          </div>
          <p><strong>A key nobody uses is a key nobody watches.</strong></p>
          <ul className="points">
            <li>November 2021: the accounts behind <code>coa</code> and <code>rc</code>, silent for three years, were taken over.</li>
            <li>September 2025: the phished account released <code>chalk</code> for the first time since 2017.</li>
          </ul>
          <p className="aside">
            Asleep here means no release of <em>this project's</em> packages in two years. The person may be active elsewhere, and this says nothing about them.
          </p>
          <p className="sources">
            Release history as of {day(keys!.activity.asOf)}. Who can publish: npm, {rightsAsOf ? `${day(rightsAsOf)},` : "when the project was loaded,"} so an account added since then is missing here. A package counts once here, whatever versions you install.
          </p>
          {keys!.sleeping.length > 0 && (
            <table className="kh-sleep">
              <tbody>
                {keys!.sleeping.map((s) => (
                  <tr key={s.person} role="button" tabIndex={0} aria-label={`Show the account ${s.person}`} onClick={() => onPerson(s.person)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPerson(s.person); } }}
                    style={bar(s.reach, keys!.sleeping[0].reach)}>
                    <td>{s.person}<span className="sub">{s.state === "never" ? "never released here" : `last release here: ${year(s.last)}`}</span></td>
                    <td className="num"><strong>{s.reach}</strong> {s.reach === 1 ? "package runs" : "packages run"} its code<span className="sub">can publish {s.packages} {s.packages === 1 ? "package" : "packages"}</span></td>
                    <td className="go" aria-hidden>›</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {keys!.unattended.length > 0 && (
            <>
              <h3>Nobody home</h3>
              <p className="hint">No release for two years, and every account that could release one is asleep too: the coa and rc pattern. A new version of one of these is worth a look.</p>
              <ul className="kh-unattended">
                {keys!.unattended.map((u) => (
                  <li key={u.key}><code>{u.name}</code> last release {year(u.last)}, {u.dependents} {u.dependents === 1 ? "package depends" : "packages depend"} on it <span className="hint">({u.accounts.join(", ")})</span></li>
                ))}
              </ul>
            </>
          )}
          {keys!.silent && keys!.silent.summary.pairs > 0 && (
            <>
              <h3>Where a stolen key would go unnoticed</h3>
              <p>
                Some keys are used all the time, on packages that never had provenance. A stolen key of that kind publishes a release that looks like
                every release before it, so the release guard below has nothing to notice.
              </p>
              <ul className="points">
                <li><strong>{keys!.silent.summary.packages} {keys!.silent.summary.packages === 1 ? "package" : "packages"}</strong> here {keys!.silent.summary.packages === 1 ? "is" : "are"} published this way, by {keys!.silent.summary.silentPairs} of the {keys!.silent.summary.pairs} pairs of an account and a package it can publish.</li>
                <li>Their code runs in {keys!.silent.summary.silentReach} of the {count(a.packages, "package")}.</li>

                <li>The accounts with the widest reach through such keys alone: {keys!.silent.top.slice(0, 3).map((t) => `${t.person} (${t.reach})`).join(", ")}.</li>
                <li>What helps here is a release-age delay.</li>
              </ul>
              <p className="aside">
                In September 2025 the guard flagged 15 of the phished account's 19 releases (npm keeps no upload time for the 20th, so it is left out) and missed exactly four of this kind
                (<code>debug</code>, <code>color</code>, <code>color-convert</code>, <code>color-string</code>).
              </p>
            </>
          )}
          <QueryPanel names={["classify", "activity", "sleeping", "unattended", "silent"]} note="The release history is stored as (:Person)-[:RELEASED {first, last, releases, attested}]->(:Package); `classify` sets Person.keyState with Relate's temporal functions, so the console can ask MATCH (m:Person {keyState: 'asleep'}) directly." />
        </>
      )}
      {bt && (
        <div className="kh-backtest">
          <h3>When a key wakes up: the release guard, on real takeovers</h3>
          <p>
            When an update brings a new version, Keyholders puts every release of that package into Relate, as a node uploaded by an account.
            One Cypher query compares the new release with the history before it.
          </p>
          <p className="kh-result">
            On the day of each attack it flags <strong>{hit} of {bt.length}</strong> real takeovers ({flagged} of their {releases} malicious releases)
            {held && held2 && <>, and <strong>{[...held, ...held2].filter((r) => r.flagged).length} of {held.length + held2.length}</strong> takeovers it had never seen</>}.{" "}
            <code>npm audit</code>: none, until an advisory existed.
          </p>
          <details className="kh-more">
            <summary>The seven things it looks for</summary>
            <ul className="points">
              <li>Provenance that disappeared</li>
              <li>An account new to the package</li>
              <li>A key silent for two years</li>
              <li>A package silent for two years</li>
              <li>Old and new major versions released at once</li>
              <li>A new install script</li>
              <li>A dependency only days old</li>
            </ul>
          </details>
          <details className="kh-more">
          <summary>The takeovers one by one, with the misses</summary>
          {[{ title: "The ten it was designed from", rows: bt }, ...(held ? [{ title: "Twelve it had never seen: the first eight", rows: held }] : []), ...(held2 ? [{ title: "…and the other four, scored after the guard was frozen", rows: held2 }] : [])].map((t) => (
            <table className="kh-bt" key={t.title}>
              <caption>{t.title}</caption>
              <tbody>
                {t.rows.map((r) => (
                  <tr key={r.id} className={r.flagged ? "hit" : "miss"}>
                    <td><span className="kh-mark" aria-hidden>{r.flagged ? "✓" : "✗"}</span> {r.title}<span className="sub">{month(r.date)}</span></td>
                    <td>
                      {r.flagged ? `${r.flagged} of ${r.releases} ${r.releases === 1 ? "release" : "releases"}: ${r.signals.map((s) => SIGNAL_SHORT[s] ?? s).join(", ")}` : `0 of ${r.releases} ${r.releases === 1 ? "release" : "releases"}: nothing unusual in the history`}
                      {r.example && <span className="sub">{r.example.release}: {isoDays(r.example.reasons[0])}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          <ul className="points">
            <li><strong>What it misses.</strong> An account publishing the way the package's releases always looked (eslint-scope, lottie-player, solana, gluestack, Ledger, node-ipc), and ChainDrop, built by the project's own workflow with valid provenance.</li>
            <li><strong>False alarms.</strong> At the default setting, which counts only versions less than a week old, 1 of the last 50 update pull requests of Uptime Kuma (21) and Jellyfin Web (29) got a flag. Counting versions of any age, the guard flags 2 to 5 in 100 ordinary releases; a release-age delay already covers those.</li>
            <li><strong>In CI.</strong> <code>--max-flagged-releases 0</code>. Facts to look at, not a verdict.</li>
          </ul>
          <p className="sources">
            Method, sources and every number:{" "}
            <a href="https://github.com/WenjaDebug/blast-radius/blob/main/docs/backtest.md" target="_blank" rel="noreferrer">docs/backtest.md</a>
          </p>
          </details>
        </div>
      )}
    </section>
  );
}
