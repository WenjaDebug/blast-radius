// Draws whatever nodes and relationships a console query returned.
import { useEffect, useRef } from "react";
import cytoscape from "cytoscape";
import { ROOT_KEY } from "../core/lockfile";
import type { GraphNode, GraphRel } from "../worker/db.worker";

// Rows by longest path from the root (cycles are cut where they close), then
// spread each row evenly.
function rows(root: string, edges: Array<[string, string]>): Record<string, { x: number; y: number }> {
  const out = new Map<string, string[]>();
  for (const [a, b] of edges) out.set(a, [...(out.get(a) ?? []), b]);
  const depth = new Map<string, number>([[root, 0]]);
  // Relax edges until nothing changes; a cycle cannot push a node past the node count.
  const limit = new Set(edges.flat()).size;
  for (let changed = true, round = 0; changed && round < limit; round++) {
    changed = false;
    for (const [a, b] of edges) {
      const d = depth.get(a);
      if (d !== undefined && d + 1 > (depth.get(b) ?? -1) && d + 1 <= limit) { depth.set(b, d + 1); changed = true; }
    }
  }
  const byRow = new Map<number, string[]>();
  for (const [id, d] of depth) byRow.set(d, [...(byRow.get(d) ?? []), id]);
  const pos: Record<string, { x: number; y: number }> = {};
  for (const [d, ids] of byRow) ids.forEach((id, i) => { pos[id] = { x: (i - (ids.length - 1) / 2) * 140, y: d * 90 }; });
  return pos;
}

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
      // A handful of nodes would otherwise fill the box at a huge zoom.
      maxZoom: 1.6,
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
        { selector: "node.person", style: { "background-color": "#e3b04b", shape: "diamond", width: 16, height: 16 } },
        { selector: "node.root", style: { "background-color": "#f43f5e", shape: "round-rectangle", width: 22, height: 22, "font-weight": "bold" } },
        { selector: "edge", style: { width: 1, "line-color": "#475569", "target-arrow-color": "#475569", "target-arrow-shape": "triangle", "arrow-scale": 0.7, "curve-style": "bezier" } },
      ],
      // Paths from the project read top to bottom; anything else is laid out by force.
      // Each package sits one row below the deepest package that leads to it,
      // so no edge runs sideways through the dots of its own row.
      layout: (onlyDeps && root
        ? { name: "preset", positions: rows(String(root.id), rels.map((r) => [String(r.start_node), String(r.end_node)])), fit: true, padding: 30 }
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
