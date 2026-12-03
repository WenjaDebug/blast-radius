// Draws how a compromise spreads: the compromised packages in amber, everything
// that would run their code in red, the project at the top.
//
// A big blast drawn in full is a hairball, so by default the graph shows only
// the chains: for each direct dependency that brings the danger in, one
// shortest path down to a compromised package (Relate's `spreadPaths`). The
// full subgraph is one click away.
import { useEffect, useMemo, useRef, useState } from "react";
import cytoscape from "cytoscape";
import { ROOT_KEY } from "../core/lockfile";

export interface Spread {
  targets: string[]; // the compromised packages
  paths: string[][]; // project -> direct dependency -> ... -> target
  edges: Array<[string, string]>; // the full subgraph
  account?: string; // an npm account that can publish every target, drawn with its MAINTAINS edges
}

// Small blasts are readable in full; above this many packages we start with
// the chains. Phones get the chains sooner.
const fullByDefault = () => (typeof window !== "undefined" && window.innerWidth < 700 ? 15 : 40);
const ACCOUNT = "\u0000account";

function nodesOf(edges: Array<[string, string]>, targets: string[]): Set<string> {
  const keys = new Set<string>(targets);
  for (const [a, b] of edges) { keys.add(a); keys.add(b); }
  return keys;
}

export function BlastGraph({ spread, projectName, onSelect }: {
  spread: Spread;
  projectName: string;
  onSelect?: (key: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const chainEdges = useMemo(() => {
    const seen = new Map<string, [string, string]>();
    for (const path of spread.paths) {
      for (let i = 1; i < path.length; i++) seen.set(path[i - 1] + ">" + path[i], [path[i - 1], path[i]]);
    }
    return [...seen.values()];
  }, [spread]);
  const allCount = useMemo(() => [...nodesOf(spread.edges, spread.targets)].filter((k) => k !== ROOT_KEY).length, [spread]);
  const chainCount = useMemo(() => [...nodesOf(chainEdges, [])].filter((k) => k !== ROOT_KEY).length, [chainEdges]);
  // Small blasts start in full; a user's choice holds until the next blast.
  const [choice, setChoice] = useState<{ spread: Spread; full: boolean } | null>(null);
  const full = choice?.spread === spread ? choice.full : allCount <= fullByDefault() || spread.paths.length === 0;
  const setFull = (v: boolean) => setChoice({ spread, full: v });

  const edges = full ? spread.edges : chainEdges;
  // On a phone the chains run top to bottom; on a wide screen left to right.
  const narrow = typeof window !== "undefined" && window.innerWidth < 700;
  const depth = Math.max(0, ...spread.paths.map((p) => p.length)) + (spread.account ? 1 : 0);
  const chainHeight = narrow ? Math.max(260, Math.min(620, 40 + depth * 80)) : Math.max(220, Math.min(520, 60 + spread.paths.length * 34));

  useEffect(() => {
    if (!box.current) return;
    const targets = new Set(spread.targets);
    // In the chain view only the targets that the chains reach are drawn.
    const keys = full ? nodesOf(edges, spread.targets) : nodesOf(edges, []);
    // Names without versions, unless two versions of one package are on screen.
    const bare = (k: string) => k.replace(/@[^@]+$/, "");
    const counts = new Map<string, number>();
    for (const k of keys) counts.set(bare(k), (counts.get(bare(k)) ?? 0) + 1);
    const label = (k: string) => (k === ROOT_KEY ? projectName : (counts.get(bare(k)) ?? 0) > 1 ? k : bare(k));
    // The account, when there is one, publishes every target on screen.
    const owned = spread.account ? [...keys].filter((k) => targets.has(k)) : [];
    const cy = cytoscape({
      container: box.current,
      elements: [
        ...[...keys].map((k) => ({
          data: { id: k, label: label(k) },
          classes: targets.has(k) ? "target" : k === ROOT_KEY ? "root" : "hit",
        })),
        ...edges.map(([a, b]) => ({ data: { id: a + ">" + b, source: a, target: b } })),
        ...(owned.length ? [{ data: { id: ACCOUNT, label: spread.account! }, classes: "account" }] : []),
        ...owned.map((k) => ({ data: { id: ACCOUNT + ">" + k, source: ACCOUNT, target: k }, classes: "maintains" })),
      ],
      style: [
        { selector: "node", style: { label: "data(label)", "font-size": full ? 9 : 11, color: "#e5e7eb", "text-valign": full || narrow ? "bottom" : "center", "text-halign": full || narrow ? "center" : "right", "text-margin-y": full || narrow ? 3 : 0, "text-margin-x": full || narrow ? 0 : 6, width: full ? 10 : 14, height: full ? 10 : 14, "background-color": "#ef4444", "text-background-color": "#0c1220", "text-background-opacity": 0.85, "text-background-padding": "1px", "text-background-shape": "roundrectangle" } },
        { selector: "node.target", style: { width: 20, height: 20, "background-color": "#fb8c3c", "font-weight": "bold" } },
        { selector: "node.root", style: { width: 24, height: 24, "background-color": "#f43f5e", shape: "round-rectangle", "font-size": 12, "font-weight": "bold" } },
        { selector: "edge", style: { width: full ? 1 : 1.5, "line-color": "#7f1d1d", "target-arrow-color": "#7f1d1d", "target-arrow-shape": "triangle", "arrow-scale": 0.7, "curve-style": "bezier" } },
        { selector: "node.account", style: { width: 26, height: 26, shape: "diamond", "background-color": "#e3b04b", "font-size": 12, "font-weight": "bold", "text-valign": "bottom", "text-halign": "center", "text-margin-y": 4, "text-margin-x": 0 } },
        // MAINTAINS edges run under the chains, faint enough that a crossed name stays readable.
        { selector: "edge.maintains", style: { width: 1.5, "line-color": "#e3b04b", "line-style": "dashed", "line-opacity": 0.55, "target-arrow-color": "#e3b04b", "curve-style": "straight", "z-index": 0 } },
        { selector: "node", style: { "z-index": 10 } },
        { selector: "node.up", style: { "text-valign": "top", "text-margin-y": -3 } },
      ],
      // The chain view reads left to right, so long package names have room.
      layout: {
        name: "breadthfirst", directed: true, roots: keys.has(ROOT_KEY) ? [ROOT_KEY] : undefined, spacingFactor: full ? 0.9 : 1,
        transform: full || narrow ? undefined : (_node: unknown, pos: { x: number; y: number }) => ({ x: pos.y * 3.2, y: pos.x * 0.45 }),
      } as cytoscape.LayoutOptions,
    });
    // The layout puts the account next to the project; move it past the
    // packages it publishes instead, so its edges point into the chains.
    if (owned.length) {
      const others = cy.nodes().not(`[id = "${ACCOUNT}"]`);
      const bb = others.boundingBox({});
      const ys = owned.map((k) => cy.getElementById(k).position("y"));
      const xs = owned.map((k) => cy.getElementById(k).position("x"));
      const acct = cy.getElementById(ACCOUNT);
      if (full || narrow) acct.position({ x: xs.reduce((a, b) => a + b, 0) / xs.length, y: bb.y2 + (narrow ? 90 : 70) });
      else acct.position({ x: bb.x2 + 140, y: ys.reduce((a, b) => a + b, 0) / ys.length });
      cy.fit(undefined, 24);
    }
    // In the full view a busy row would print names on top of each other:
    // every second name in a row goes above its dot instead of below.
    if (full) {
      const rows = new Map<number, cytoscape.NodeSingular[]>();
      cy.nodes().not(`[id = "${ACCOUNT}"]`).forEach((n) => {
        const y = Math.round(n.position("y"));
        rows.set(y, [...(rows.get(y) ?? []), n]);
      });
      for (const row of rows.values()) {
        if (row.length < 8) continue;
        row.sort((a, b) => a.position("x") - b.position("x")).forEach((n, i) => { if (i % 2) n.addClass("up"); });
      }
    }
    // Red spreads outwards from the compromised packages, one hop at a time.
    const start = cy.nodes(".target");
    if (start.nonempty()) {
      const byDistance = cy.elements().bfs({ roots: start, directed: false });
      let delay = 0;
      byDistance.path.nodes().forEach((n) => {
        if (targets.has(n.id()) || n.id() === ACCOUNT) return;
        n.style("opacity", 0.15);
        setTimeout(() => n.animate({ style: { opacity: 1 } }, { duration: 250 }), (delay += full ? 15 : 60));
      });
    }
    cy.on("tap", "node", (e) => { if (e.target.id() !== ACCOUNT) onSelect?.(e.target.id()); });
    return () => cy.destroy();
  }, [edges, full, narrow, spread, projectName, onSelect]);

  const hidden = allCount - chainCount;
  return (
    <div>
      <p className="hint graph-caption">
        {full
          ? <>{allCount === 1 ? "The one package" : `All ${allCount} packages`} involved: the compromised ones and every package that runs their code. </>
          : <>The shortest chain through each of your direct dependencies{hidden > 0 ? <>, {hidden} more affected packages hidden</> : null}. </>}
        <span className="legend">
          {spread.account && <><i className="dot violet" /> the account </>}
          <i className="dot amber" /> {spread.account ? "it can publish" : "compromised"} <i className="dot red" /> runs its code
        </span>
        {allCount > chainCount && (
          <button className="link" onClick={() => setFull(!full)}>{full ? "Show only the chains" : `Show all ${allCount}`}</button>
        )}
      </p>
      <div ref={box} className={full ? "graph" : "graph compact"} style={full ? undefined : { height: chainHeight }} />
    </div>
  );
}
