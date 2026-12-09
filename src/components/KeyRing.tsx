// The first picture on the page: every npm account that can publish code the
// project runs, drawn as one dot around the project. The accounts that reach
// the most packages sit closest to it, and a dot's size is its reach. Placed
// on a sunflower spiral, so 40 accounts and 1,500 accounts both fill the ring.
import { useMemo, useState } from "react";
import type { RankedPerson } from "../core/graphdb";
import { count } from "../core/plural";

const SIZE = 420;
const C = SIZE / 2;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function KeyRing({ people, total, project, highlight, onPick }: {
  people: RankedPerson[];
  total: number; // packages in scope
  project: string;
  highlight?: string; // the account the headline names
  onPick: (person: string) => void;
}) {
  const [hover, setHover] = useState<RankedPerson | null>(null);
  const dots = useMemo(() => {
    const ranked = [...people].sort((a, b) => b.reach - a.reach || a.person.localeCompare(b.person));
    const n = ranked.length;
    const max = Math.max(1, ranked[0]?.reach ?? 1);
    const inner = 58; // room for the project in the middle
    const outer = C - 14;
    const step = (outer - inner) / Math.sqrt(Math.max(n, 1));
    // Big projects have many tiny dots; keep the smallest ones visible.
    const base = n > 600 ? 1.4 : n > 250 ? 2 : 2.8;
    const extra = n > 600 ? 5 : n > 250 ? 7 : 9;
    return ranked.map((p, i) => {
      const r = inner + step * Math.sqrt(i + 0.5);
      const a = i * GOLDEN - Math.PI / 2;
      return {
        p,
        x: C + r * Math.cos(a),
        y: C + r * Math.sin(a),
        size: base + extra * Math.sqrt(p.reach / max),
        heavy: p.share >= 0.1,
        delay: Math.min(1400, Math.round(i * (1400 / Math.max(n, 1)))),
      };
    });
  }, [people]);

  if (people.length === 0) return <RingPlaceholder />;
  const named = dots.find((d) => d.p.person === highlight) ?? dots[0];
  const shown = hover ?? named?.p;
  const heavy = dots.filter((d) => d.heavy).length;
  const summary = `${count(people.length, "npm account")} can publish code that ${project} runs. ${heavy} of them can ${heavy === 1 ? "" : "each "}reach at least 10% of its ${count(total, "package")}.`;

  return (
    <figure className="keyring">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={summary} onMouseLeave={() => setHover(null)}>
        <circle cx={C} cy={C} r={C - 4} className="kr-orbit" />
        {named && <line x1={named.x} y1={named.y} x2={C} y2={C} className="kr-line" />}
        {hover && hover !== named?.p && (() => {
          const d = dots.find((x) => x.p === hover)!;
          return <line x1={d.x} y1={d.y} x2={C} y2={C} className="kr-line hover" />;
        })()}
        {dots.map((d) => (
          <circle
            key={d.p.person}
            cx={d.x}
            cy={d.y}
            r={d.size}
            className={`kr-dot${d.heavy ? " heavy" : ""}${d === named ? " named" : ""}${hover === d.p ? " on" : ""}`}
            style={{ animationDelay: `${d.delay}ms` }}
            onMouseEnter={() => setHover(d.p)}
            onClick={() => onPick(d.p.person)}
          >
            <title>{`${d.p.person}: ${d.p.reach} of ${count(total, "package")} (${Math.round(d.p.share * 100)}%)`}</title>
          </circle>
        ))}
        {/* The project, as a lock. */}
        <g className="kr-lock" aria-hidden="true">
          <path d={`M ${C - 13} ${C - 6} v -9 a 13 13 0 0 1 26 0 v 9`} />
          <rect x={C - 21} y={C - 7} width="42" height="32" rx="6" />
          <circle cx={C} cy={C + 6} r="4" className="kr-keyhole" />
        </g>
      </svg>
      <figcaption aria-live="polite">
        {shown ? (
          <>
            <button type="button" className="kr-name" onClick={() => onPick(shown.person)}>{shown.person}</button>{" "}
            can ship code to <strong>{shown.reach}</strong> of {count(total, "package")} (
{Math.round(shown.share * 100)}%)
          </>
        ) : null}
        <span className="kr-key">The lock is your project. Each dot is one npm account that can publish code it runs; closer and bigger means it reaches more; bright dots reach 10% or more of your packages. The ringed dot is the account drawn above.</span>
      </figcaption>
    </figure>
  );
}

// While the lockfile is read and the accounts are counted: the same spiral,
// empty, so the page does not jump when the answer arrives.
function RingPlaceholder() {
  const dots = Array.from({ length: 110 }, (_, i) => {
    const r = 58 + ((C - 14 - 58) / Math.sqrt(110)) * Math.sqrt(i + 0.5);
    const a = i * GOLDEN - Math.PI / 2;
    return { x: C + r * Math.cos(a), y: C + r * Math.sin(a), d: (i % 12) * 90 };
  });
  return (
    <figure className="keyring waiting" aria-hidden="true">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <circle cx={C} cy={C} r={C - 4} className="kr-orbit" />
        {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={2.6} className="kr-ghost" style={{ animationDelay: `${d.d}ms` }} />)}
        <g className="kr-lock">
          <path d={`M ${C - 13} ${C - 6} v -9 a 13 13 0 0 1 26 0 v 9`} />
          <rect x={C - 21} y={C - 7} width="42" height="32" rx="6" />
          <circle cx={C} cy={C + 6} r="4" className="kr-keyhole" />
        </g>
      </svg>
      <figcaption>Counting the accounts…</figcaption>
    </figure>
  );
}
