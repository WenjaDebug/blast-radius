// Draws the blast subgraph: the compromised package in the middle of the
// story, everything that depends on it in red, the project at the top.
import { useEffect, useRef } from "react";
import cytoscape from "cytoscape";
import { ROOT_KEY } from "../core/lockfile";

export function BlastGraph({ edges, target, projectName, onSelect }: {
  edges: Array<[string, string]>;
  target: string;
  projectName: string;
  onSelect?: (key: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!box.current) return;
    const keys = new Set<string>([target]);
    for (const [a, b] of edges) { keys.add(a); keys.add(b); }
    const label = (k: string) => (k === ROOT_KEY ? projectName : k.replace(/@[^@]+$/, ""));
    const cy = cytoscape({
      container: box.current,
      elements: [
        ...[...keys].map((k) => ({
          data: { id: k, label: label(k) },
          classes: k === target ? "target" : k === ROOT_KEY ? "root" : "hit",
        })),
        ...edges.map(([a, b]) => ({ data: { id: a + ">" + b, source: a, target: b } })),
      ],
      style: [
        { selector: "node", style: { label: "data(label)", "font-size": 9, color: "#e5e7eb", "text-valign": "bottom", "text-margin-y": 3, width: 10, height: 10, "background-color": "#ef4444" } },
        { selector: "node.target", style: { width: 22, height: 22, "background-color": "#fbbf24", "font-size": 12, "font-weight": "bold" } },
        { selector: "node.root", style: { width: 22, height: 22, "background-color": "#f43f5e", shape: "round-rectangle", "font-size": 12, "font-weight": "bold" } },
        { selector: "edge", style: { width: 1, "line-color": "#7f1d1d", "target-arrow-color": "#7f1d1d", "target-arrow-shape": "triangle", "arrow-scale": 0.6, "curve-style": "bezier" } },
      ],
      layout: { name: "breadthfirst", directed: true, roots: keys.has(ROOT_KEY) ? [ROOT_KEY] : undefined, spacingFactor: 0.9 },
      
    });
    // Red spreads outwards from the compromised package, one hop at a time.
    const byDistance = cy.elements().bfs({ roots: cy.getElementById(target), directed: false });
    let delay = 0;
    byDistance.path.nodes().forEach((n) => {
      if (n.id() === target) return;
      n.style("opacity", 0.15);
      setTimeout(() => n.animate({ style: { opacity: 1 } }, { duration: 250 }), (delay += 25));
    });
    cy.on("tap", "node", (e) => onSelect?.(e.target.id()));
    return () => cy.destroy();
  }, [edges, target, projectName, onSelect]);

  return <div ref={box} className="graph" />;
}
