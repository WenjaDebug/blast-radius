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
}

// Small blasts are readable in full; above this many packages we start with the chains.
const FULL_BY_DEFAULT = 40;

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
  const full = choice?.spread === spread ? choice.full : allCount <= FULL_BY_DEFAULT || spread.paths.length === 0;
  const setFull = (v: boolean) => setChoice({ spread, full: v });

  const edges = full ? spread.edges : chainEdges;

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
    const cy = cytoscape({
      container: box.current,
      elements: [
        ...[...keys].map((k) => ({
          data: { id: k, label: label(k) },
          classes: targets.has(k) ? "target" : k === ROOT_KEY ? "root" : "hit",
        })),
        ...edges.map(([a, b]) => ({ data: { id: a + ">" + b, source: a, target: b } })),
      ],
      style: [
        { selector: "node", style: { label: "data(label)", "font-size": full ? 9 : 11, color: "#e5e7eb", "text-valign": full ? "bottom" : "center", "text-halign": full ? "center" : "right", "text-margin-y": full ? 3 : 0, "text-margin-x": full ? 0 : 6, width: full ? 10 : 14, height: full ? 10 : 14, "background-color": "#ef4444" } },
        { selector: "node.target", style: { width: 20, height: 20, "background-color": "#fbbf24", "font-weight": "bold" } },
        { selector: "node.root", style: { width: 24, height: 24, "background-color": "#f43f5e", shape: "round-rectangle", "font-size": 12, "font-weight": "bold" } },
        { selector: "edge", style: { width: full ? 1 : 1.5, "line-color": "#7f1d1d", "target-arrow-color": "#7f1d1d", "target-arrow-shape": "triangle", "arrow-scale": 0.7, "curve-style": "bezier" } },
      ],
      // The chain view reads left to right, so long package names have room.
      layout: {
        name: "breadthfirst", directed: true, roots: keys.has(ROOT_KEY) ? [ROOT_KEY] : undefined, spacingFactor: full ? 0.9 : 1,
        transform: full ? undefined : (_node: unknown, pos: { x: number; y: number }) => ({ x: pos.y * 3.2, y: pos.x * 0.45 }),
      } as cytoscape.LayoutOptions,
    });
    // Red spreads outwards from the compromised packages, one hop at a time.
    const start = cy.nodes(".target");
    if (start.nonempty()) {
      const byDistance = cy.elements().bfs({ roots: start, directed: false });
      let delay = 0;
      byDistance.path.nodes().forEach((n) => {
        if (targets.has(n.id())) return;
        n.style("opacity", 0.15);
        setTimeout(() => n.animate({ style: { opacity: 1 } }, { duration: 250 }), (delay += full ? 15 : 60));
      });
    }
    cy.on("tap", "node", (e) => onSelect?.(e.target.id()));
    return () => cy.destroy();
  }, [edges, full, spread, projectName, onSelect]);

  const hidden = allCount - chainCount;
  return (
    <div>
      <p className="hint graph-caption">
        {full
          ? <>All {allCount} packages involved: the compromised ones and every package that runs their code. </>
          : <>The shortest chain through each of your direct dependencies{hidden > 0 ? <>, {hidden} more affected packages hidden</> : null}. </>}
        <span className="legend"><i className="dot amber" /> compromised <i className="dot red" /> runs its code</span>
        {allCount > chainCount && (
          <button className="link" onClick={() => setFull(!full)}>{full ? "Show only the chains" : `Show all ${allCount}`}</button>
        )}
      </p>
      <div ref={box} className={full ? "graph" : "graph compact"} />
    </div>
  );
}
