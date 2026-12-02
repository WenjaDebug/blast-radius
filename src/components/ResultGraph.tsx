// Draws whatever nodes and relationships a console query returned.
import { useEffect, useRef } from "react";
import cytoscape from "cytoscape";
import { ROOT_KEY } from "../core/lockfile";
import type { GraphNode, GraphRel } from "../worker/db.worker";

export function ResultGraph({ nodes, rels, projectName }: { nodes: GraphNode[]; rels: GraphRel[]; projectName: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const ids = new Set(nodes.map((n) => String(n.id)));
    // Versions only where two copies of one package are on screen.
    const names = new Map<string, number>();
    for (const n of nodes) if (n.labels.includes("Package")) names.set(String(n.properties.name), (names.get(String(n.properties.name)) ?? 0) + 1);
    const label = (n: GraphNode) => {
      const p = n.properties;
      if (p.key === ROOT_KEY) return projectName;
      if (n.labels.includes("Package") && (names.get(String(p.name)) ?? 0) > 1) return String(p.key);
      return String(p.name ?? p.key ?? n.labels[0] ?? n.id);
    };
    const root = nodes.find((n) => n.properties.key === ROOT_KEY);
    const onlyDeps = rels.length > 0 && rels.every((r) => r.type === "DEPENDS_ON");
    const cy = cytoscape({
      container: box.current,
      elements: [
        ...nodes.map((n) => ({
          data: { id: String(n.id), label: label(n) },
          classes: n.properties.key === ROOT_KEY ? "root" : n.labels.includes("Person") ? "person" : "package",
        })),
        ...rels
          .filter((r) => ids.has(String(r.start_node)) && ids.has(String(r.end_node)))
          .map((r) => ({ data: { id: `r${r.id}`, source: String(r.start_node), target: String(r.end_node), type: r.type } })),
      ],
      style: [
        { selector: "node", style: { label: "data(label)", "font-size": 10, color: "#e5e7eb", "text-valign": "bottom", "text-margin-y": 3, width: 12, height: 12 } },
        { selector: "node.package", style: { "background-color": "#94a3b8" } },
        { selector: "node.person", style: { "background-color": "#a78bfa", shape: "diamond", width: 16, height: 16 } },
        { selector: "node.root", style: { "background-color": "#f43f5e", shape: "round-rectangle", width: 22, height: 22, "font-weight": "bold" } },
        { selector: "edge", style: { width: 1, "line-color": "#475569", "target-arrow-color": "#475569", "target-arrow-shape": "triangle", "arrow-scale": 0.7, "curve-style": "bezier" } },
      ],
      // Paths from the project read top to bottom; anything else is laid out by force.
      layout: (onlyDeps && root
        ? { name: "breadthfirst", directed: true, roots: [String(root.id)], spacingFactor: 0.9 }
        : { name: "cose", animate: false, nodeRepulsion: () => 8000, idealEdgeLength: () => 60 }) as cytoscape.LayoutOptions,
    });
    return () => cy.destroy();
  }, [nodes, rels, projectName]);

  return (
    <div>
      <p className="hint graph-caption">
        <span className="legend"><i className="dot slate" /> package <i className="dot violet" /> npm account</span>
      </p>
      <div ref={box} className="graph" />
    </div>
  );
}
