// Draws whatever nodes and relationships a console query returned.
import { useEffect, useRef } from "react";
import cytoscape from "cytoscape";
import { ROOT_KEY } from "../core/lockfile";
import type { GraphNode, GraphRel } from "../worker/db.worker";

// Rows by longest path from the root, then each row spread evenly. A depth-first
// walk first drops the edges that close a cycle (and any edge back into the
// root), so what is left has no cycles. Returns null if a node is not reached.
function rows(root: string, ids: string[], edges: Array<[string, string]>): Record<string, { x: number; y: number }> | null {
  const out = new Map<string, string[]>();
  for (const [a, b] of edges) if (b !== root) out.set(a, [...(out.get(a) ?? []), b]);
  const onStack = new Set<string>(), done = new Set<string>(), order: string[] = [];
  const kept: Array<[string, string]> = [];
  const visit = (a: string) => {
    onStack.add(a);
    for (const b of out.get(a) ?? []) {
      if (onStack.has(b)) continue; // closes a cycle
      kept.push([a, b]);
      if (!done.has(b)) visit(b);
    }
    onStack.delete(a); done.add(a); order.push(a);
  };
  visit(root);
  if (ids.some((id) => !done.has(id))) return null;
  // Reverse post-order is a topological order of the kept edges.
  const depth = new Map<string, number>([[root, 0]]);
  const next = new Map<string, string[]>();
  for (const [a, b] of kept) next.set(a, [...(next.get(a) ?? []), b]);
  for (const a of order.reverse()) for (const b of next.get(a) ?? []) depth.set(b, Math.max(depth.get(b) ?? 0, (depth.get(a) ?? 0) + 1));
  const byRow = new Map<number, string[]>();
  for (const id of ids) { const d = depth.get(id) ?? 0; byRow.set(d, [...(byRow.get(d) ?? []), id]); }
  const pos: Record<string, { x: number; y: number }> = {};
  for (const [d, row] of byRow) row.forEach((id, i) => { pos[id] = { x: (i - (row.length - 1) / 2) * 140, y: d * 90 }; });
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
    const drawn = rels.filter((r) => ids.has(String(r.start_node)) && ids.has(String(r.end_node)));
    const placed = onlyDeps && root ? rows(String(root.id), [...ids], drawn.map((r) => [String(r.start_node), String(r.end_node)])) : null;
    // One node joined to most of the others (an account and what it can
    // publish): that node in the middle, the rest on a ring, labels apart.
    const degree = new Map<string, number>();
    for (const r of drawn) for (const id of [String(r.start_node), String(r.end_node)]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const star = nodes.length > 5 && Math.max(0, ...degree.values()) >= 0.6 * (nodes.length - 1);
    const cy = cytoscape({
      container: box.current,
      // A handful of nodes would otherwise fill the box at a huge zoom.
      maxZoom: 1.6,
      elements: [
        ...nodes.map((n) => ({
          data: { id: String(n.id), label: label(n) },
          classes: n.properties.key === ROOT_KEY ? "root" : n.labels.includes("Person") ? "person" : "package",
        })),
        ...drawn.map((r) => ({ data: { id: `r${r.id}`, source: String(r.start_node), target: String(r.end_node), type: r.type } })),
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
      // Anything the root does not reach falls back to cytoscape's own layouts.
      layout: (placed
        ? { name: "preset", positions: placed, fit: true, padding: 30 }
        : onlyDeps && root
        ? { name: "breadthfirst", directed: true, roots: [String(root.id)], spacingFactor: 0.9 }
        : star
        ? { name: "concentric", concentric: (n: cytoscape.NodeSingular) => n.degree(false), levelWidth: () => 1, minNodeSpacing: 60, padding: 30, animate: false }
        : { name: "cose", animate: false, nodeRepulsion: () => 40000, idealEdgeLength: () => 110, nodeOverlap: 40, nodeDimensionsIncludeLabels: true, padding: 30 }) as cytoscape.LayoutOptions,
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
