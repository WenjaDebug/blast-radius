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

export function BlastGraph({ spread, projectName, onSelect, maxHeight = 560, fill = false, own }: {
  spread: Spread;
  projectName: string;
  onSelect?: (key: string) => void;
  maxHeight?: number; // the hero keeps the chains short enough to fit beside the headline
  own?: Set<string>; // the project's own workspace packages: drawn, but not counted as packages
  fill?: boolean; // the first screen: the box keeps one height and the chains stretch to its width
}) {
  const box = useRef<HTMLDivElement>(null);
  // On a phone the chains run top to bottom; on a wide screen left to right.
  const narrow = typeof window !== "undefined" && window.innerWidth < 1000;
  // A phone row holds about six names: the chain view draws the six shortest chains there.
  // A wide box has room for one chain every 44px of height.
  const cap = narrow ? 6 : Math.max(7, Math.floor(maxHeight / 44));
  const drawnPaths = useMemo(() => (spread.paths.length > cap ? [...spread.paths].sort((a, b) => a.length - b.length).slice(0, cap) : spread.paths), [spread, cap]);
  const chainEdges = useMemo(() => {
    const seen = new Map<string, [string, string]>();
    for (const path of drawnPaths) {
      for (let i = 1; i < path.length; i++) seen.set(path[i - 1] + ">" + path[i], [path[i - 1], path[i]]);
    }
    return [...seen.values()];
  }, [drawnPaths]);
  const allCount = useMemo(() => [...nodesOf(spread.edges, spread.targets)].filter((k) => k !== ROOT_KEY && !own?.has(k)).length, [spread, own]);
  const chainCount = useMemo(() => [...nodesOf(chainEdges, [])].filter((k) => k !== ROOT_KEY && !own?.has(k)).length, [chainEdges, own]);
  // Small blasts start in full; a user's choice holds until the next blast.
  const [choice, setChoice] = useState<{ spread: Spread; full: boolean } | null>(null);
  // An account's reach starts with its chains: drawn in full, its publish
  // links fan out into a hairball even for a few dozen packages.
  const full = choice?.spread === spread ? choice.full : spread.paths.length === 0 || (!spread.account && allCount <= fullByDefault());
  const setFull = (v: boolean) => setChoice({ spread, full: v });

  const edges = full ? spread.edges : chainEdges;
  const depth = Math.max(0, ...spread.paths.map((p) => p.length)) + (spread.account ? 1 : 0);
  const chainHeight = narrow ? Math.max(260, Math.min(620, 40 + depth * 80)) : fill ? maxHeight : Math.max(300, Math.min(maxHeight, 90 + spread.paths.length * 56));

  useEffect(() => {
    if (!box.current) return;
    const targets = new Set(spread.targets);
    // A narrow box (the hero column) gets shorter horizontal hops, so the
    // chains are drawn at a readable size instead of shrunk to fit.
    const tight = box.current.clientWidth < 900;
    // In the chain view only the targets that the chains reach are drawn.
    const keys = full ? nodesOf(edges, spread.targets) : nodesOf(edges, []);
    // Names without versions, unless two versions of one package are on screen.
    const bare = (k: string) => k.replace(/@[^@]+$/, "");
    const counts = new Map<string, number>();
    for (const k of keys) counts.set(bare(k), (counts.get(bare(k)) ?? 0) + 1);
    const label = (k: string) => (k === ROOT_KEY ? projectName : (counts.get(bare(k)) ?? 0) > 1 ? k : bare(k));
    // The account, when there is one, publishes every target on screen.
    // In the full view only the packages the chains end at get a publish
    // link; the other packages it can publish are marked by their colour.
    const ends = new Set((full ? spread.paths : drawnPaths).map((p) => p[p.length - 1]));
    const owned = spread.account ? [...keys].filter((k) => targets.has(k) && (!full || ends.has(k) || ends.size === 0)) : [];
    // The project's own direct dependencies: what the reader can change.
    const direct = new Set(edges.filter(([a]) => a === ROOT_KEY).map(([, b]) => b));
    // A big blast in full: rings around the project, one ring per step away
    // from it, and names only on the packages you chose and the ones the
    // danger starts in. The rest show their name on hover.
    const radial = full && keys.size > 30 && keys.has(ROOT_KEY);
    const depthOf = new Map<string, number>([[ROOT_KEY, 0]]);
    if (radial) {
      let frontier = [ROOT_KEY];
      while (frontier.length) {
        const next: string[] = [];
        for (const [a, b] of edges) if (frontier.includes(a) && !depthOf.has(b)) { depthOf.set(b, depthOf.get(a)! + 1); next.push(b); }
        frontier = next;
      }
    }
    const deepest = Math.max(1, ...depthOf.values());
    const cy = cytoscape({
      container: box.current,
      elements: [
        ...[...keys].map((k) => ({
          data: { id: k, label: label(k) },
          classes: (targets.has(k) ? "target" : k === ROOT_KEY ? "root" : "hit") + (direct.has(k) ? " direct" : "") + (radial && k !== ROOT_KEY && !direct.has(k) ? " quiet" : ""),
        })),
        ...edges.map(([a, b]) => ({ data: { id: a + ">" + b, source: a, target: b } })),
        ...(owned.length ? [{ data: { id: ACCOUNT, label: spread.account! }, classes: "account" }] : []),
        ...owned.map((k) => ({ data: { id: ACCOUNT + ">" + k, source: ACCOUNT, target: k }, classes: "maintains" })),
      ],
      minZoom: 0.2,
      maxZoom: 1.7,
      style: [
        { selector: "node", style: { label: "data(label)", "font-size": full ? 9 : fill && !narrow ? 12.5 : 11, color: "#e5e7eb", "text-valign": "bottom", "text-halign": "center", "text-margin-y": 4, width: full ? 10 : 14, height: full ? 10 : 14, "background-color": "#ef4444", "text-background-color": "#0c1220", "text-background-opacity": 0.85, "text-background-padding": "1px", "text-background-shape": "roundrectangle" } },
        // A soft glow under every dot, so the chains read as light on a dark stage.
        { selector: "node", style: { "underlay-color": "#ef4444", "underlay-opacity": 0.13, "underlay-padding": 8, "underlay-shape": "ellipse" } },
        { selector: "node.target", style: { "underlay-color": "#fb8c3c", "underlay-opacity": 0.16, "underlay-padding": 11 } },
        { selector: "node.root", style: { "underlay-color": "#f43f5e", "underlay-opacity": 0.16, "underlay-padding": 12, "underlay-shape": "round-rectangle" } },
        { selector: "node.account", style: { "underlay-color": "#e3b04b", "underlay-opacity": 0.18, "underlay-padding": 14 } },
        // On a phone the dots sit close: smaller halos, so they do not merge.
        ...(narrow ? [{ selector: "node", style: { "underlay-padding": 4 } }, { selector: "node.account, node.root", style: { "underlay-padding": 8 } }] : []),
        { selector: "node.target", style: { width: 20, height: 20, "background-color": "#fb8c3c", "font-weight": "bold" } },
        { selector: "node.root", style: { width: 24, height: 24, "background-color": "#f43f5e", shape: "round-rectangle", "font-size": 12, "font-weight": "bold" } },
        { selector: "node.direct", style: { width: full ? 14 : 18, height: full ? 14 : 18, "font-size": full || narrow ? 10.5 : fill ? 13.5 : 12.5, "font-weight": "bold" } },
        { selector: "node.target.direct", style: { width: 22, height: 22 } },
        { selector: "edge", style: { width: full ? 1 : 1.8, "line-color": "#b4433f", "line-opacity": full ? 0.55 : 0.85, "target-arrow-color": "#b4433f", "target-arrow-shape": "triangle", "arrow-scale": 0.7, "curve-style": "bezier" } },
        { selector: "node.account", style: { width: 26, height: 26, shape: "diamond", "background-color": "#e3b04b", "font-size": 12, "font-weight": "bold", "text-valign": "bottom", "text-halign": "center", "text-margin-y": 4, "text-margin-x": 0 } },
        // MAINTAINS edges run under the chains, faint enough that a crossed name stays readable.
        { selector: "edge.maintains", style: { width: 1.5, "line-color": "#e3b04b", "line-style": "dashed", "line-opacity": 0.55, "target-arrow-color": "#e3b04b", "curve-style": "straight", "z-index": 0 } },
        { selector: "node", style: { "z-index": 10 } },
        { selector: "node.up", style: { "text-valign": "top", "text-margin-y": -3 } },
        // Left to right, the first column is the busiest: its names go beside the dots, towards the project.
        { selector: "node.side", style: { "text-valign": "center", "text-halign": "left", "text-margin-x": -5, "text-margin-y": 0 } },
        // Hovering a package lights up how it reaches the project.
        { selector: "node.quiet", style: { "text-opacity": 0, "text-background-opacity": 0 } },
        { selector: "node.quiet.named", style: { "text-opacity": 1, "text-background-opacity": 0.85, "z-index": 20 } },
        { selector: ".dim", style: { opacity: 0.12 } },
        { selector: "edge.lit", style: { "line-color": "#f2665e", "target-arrow-color": "#f2665e", "line-opacity": 1, width: 2.4, "z-index": 5 } },
        { selector: "edge.maintains.lit", style: { "line-color": "#e3b04b", "target-arrow-color": "#e3b04b" } },
      ],
      // The chain view reads left to right, so long package names have room.
      layout: radial ? {
        name: "concentric", concentric: (n: cytoscape.NodeSingular) => deepest + 1 - (depthOf.get(n.id()) ?? deepest + 1), levelWidth: () => 1,
        minNodeSpacing: 14, avoidOverlap: true, startAngle: -Math.PI / 2, padding: 26,
      } as cytoscape.LayoutOptions : {
        name: "breadthfirst", directed: true, roots: keys.has(ROOT_KEY) ? [ROOT_KEY] : undefined, spacingFactor: full ? 0.9 : 1,
        transform: full || narrow ? undefined : (_node: unknown, pos: { x: number; y: number }) => ({ x: pos.y * (tight ? 2.3 : 3.2), y: pos.x * (tight ? 0.7 : 0.45) }),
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
      else acct.position({ x: bb.x2 + (tight ? 80 : 140), y: ys.reduce((a, b) => a + b, 0) / ys.length });
      cy.fit(undefined, 24);
    }
    if (!full && !narrow) { cy.nodes(".direct").addClass("side"); cy.getElementById(ROOT_KEY).addClass("side"); }
    // A row of four or more in the top-down view: every second dot steps down, so an edge along the row does not run through its neighbours.
    if (full && !narrow && !radial) {
      const rows = new Map<number, cytoscape.NodeSingular[]>();
      cy.nodes().not(`[id = "${ACCOUNT}"]`).forEach((n) => { const y = Math.round(n.position("y")); rows.set(y, [...(rows.get(y) ?? []), n]); });
      for (const row of rows.values()) {
        if (row.length < 4 || row.length >= 8) continue;
        row.sort((x, y) => x.position("x") - y.position("x")).forEach((n, i) => { if (i % 2) n.position("y", n.position("y") + 46); });
      }
      cy.fit(undefined, 30);
    }
    // On the first screen the chains use the whole box: stretch them sideways
    // until the drawing has the box's shape, so names get room and size.
    if (fill && !full && !narrow) {
      const bb = cy.nodes().boundingBox({ includeLabels: false });
      const w = box.current.clientWidth - 90, h = box.current.clientHeight - 80;
      if (bb.w > 0 && bb.h > 0 && w > 0 && h > 0) {
        const k = Math.max(0.5, Math.min(3, (w / h) / (bb.w / bb.h)));
        const mid = (bb.x1 + bb.x2) / 2;
        cy.nodes().forEach((n) => { n.position("x", mid + (n.position("x") - mid) * k); });
      }
      cy.fit(undefined, 34);
    }
    // In the full view a busy row would print names on top of each other:
    // every second name in a row goes above its dot instead of below.
    if ((full || narrow) && !radial) {
      const rows = new Map<number, cytoscape.NodeSingular[]>();
      cy.nodes().not(`[id = "${ACCOUNT}"]`).forEach((n) => {
        const y = Math.round(n.position("y"));
        rows.set(y, [...(rows.get(y) ?? []), n]);
      });
      for (const row of rows.values()) {
        if (row.length < (narrow ? 3 : 8)) continue;
        row.sort((a, b) => a.position("x") - b.position("x")).forEach((n, i) => {
          if (i % 2) n.addClass("up");
          // On a phone a busy row has about 70px per name: long names are cut, a tap shows the package.
          const l = String(n.data("label"));
          if (window.innerWidth < 600 && l.length > 13) n.data("label", l.slice(0, 12) + "\u2026");
        });
      }
    }
    // The takeover plays out: the account, the packages it can publish, then
    // red spreads one hop at a time until it reaches the project.
    const timers: number[] = [];
    const still = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const start = cy.nodes(".target");
    if (start.nonempty() && !still) {
      const level = new Map<string, number>();
      cy.elements().not(".maintains").not(`[id = "${ACCOUNT}"]`).bfs({
        roots: start, directed: false,
        visit: (n, _e, _u, _i, d) => { level.set(n.id(), d); },
      });
      const step = full ? 140 : 380;
      const lead = owned.length ? 650 : 100;
      const at = (n: cytoscape.NodeSingular) => (n.id() === ACCOUNT ? 0 : targets.has(n.id()) ? (owned.length ? 380 : 0) : lead + (level.get(n.id()) ?? 1) * step);
      // Each element arrives with a flash that settles: the red reads as moving along the chain.
      const show = (el: cytoscape.NodeSingular | cytoscape.EdgeSingular, when: number) => {
        el.style("opacity", 0);
        const edge = el.isEdge();
        const gold = el.hasClass("maintains") || el.id() === ACCOUNT;
        const flash = edge
          ? { opacity: 1, width: full ? 2.4 : 4.2, "line-color": gold ? "#ffd98a" : "#ff9d8f" }
          : { opacity: 1, "underlay-opacity": 0.55 };
        timers.push(window.setTimeout(() => {
          el.animate({ style: flash }, { duration: 240, easing: "ease-out" })
            .animate({ style: edge ? { width: el.hasClass("maintains") ? 1.5 : full ? 1 : 1.8, "line-color": gold ? "#e3b04b" : "#b4433f" } : { "underlay-opacity": 0.15 } }, {
              duration: 520, easing: "ease-in-out",
              complete: () => { el.removeStyle("opacity width line-color underlay-opacity"); },
            });
        }, when));
      };
      let last = 0;
      cy.nodes().forEach((n) => { const t = at(n); last = Math.max(last, t); show(n, t); });
      cy.edges().forEach((e) => show(e, e.hasClass("maintains") ? 150 : Math.max(at(e.source()), at(e.target())) - 120));
      // The project lights up when the red arrives.
      const root = cy.getElementById(ROOT_KEY);
      if (root.nonempty()) {
        timers.push(window.setTimeout(() => {
          root.animate({ style: { "underlay-padding": 30, "underlay-opacity": 0.4 } }, { duration: 380, easing: "ease-out" })
            .animate({ style: { "underlay-padding": 12, "underlay-opacity": 0.16 } }, { duration: 700, easing: "ease-in-out", complete: () => { root.removeStyle("underlay-padding underlay-opacity"); } });
        }, last + 300));
      }
    }
    // Hover (or a first touch on a phone shows the same through tap): the
    // package, every chain from the project down to it, and the account's link.
    cy.on("mouseover", "node", (e) => {
      const n = e.target as cytoscape.NodeSingular;
      const up = n.predecessors().union(n);
      const lit = n.id() === ACCOUNT ? cy.elements() : up.union(n.connectedEdges(".maintains")).union(n.connectedEdges(".maintains").connectedNodes());
      cy.elements().not(lit).addClass("dim");
      lit.edges().addClass("lit");
      lit.nodes().addClass("named");
    });
    cy.on("mouseout", "node", () => { cy.elements().removeClass("dim lit named"); });
    cy.on("tap", "node", (e) => { if (e.target.id() !== ACCOUNT) onSelect?.(e.target.id()); });
    return () => { timers.forEach((t) => window.clearTimeout(t)); cy.destroy(); };
  }, [edges, full, narrow, fill, spread, drawnPaths, projectName, onSelect]);

  const hidden = allCount - chainCount;
  return (
    <div>
      <div ref={box} className={full ? "graph" : "graph compact"} style={full && !narrow && !fill ? undefined : { height: full && !fill ? Math.max(chainHeight, 320) : chainHeight }} />
      <p className="hint graph-caption">
        {full
          ? <>{allCount === 1 ? "The one package" : `All ${allCount} packages`} involved: the compromised ones and every package that runs their code.{allCount > 30 ? " Point at a dot for its name." : ""} </>
          : hidden > 0
            ? <>{chainCount} of the {allCount} affected packages shown, on the {drawnPaths.length < spread.paths.length ? `${drawnPaths.length} shortest chains` : "shortest chains"}. </>
            : <>The shortest chain through each direct dependency. </>}
        {allCount > chainCount && (
          <button className="link" onClick={() => setFull(!full)}>{full ? "Show only the shortest chains" : allCount === 1 ? "Show the one package" : `Show all ${allCount} packages`}</button>
        )}
      </p>
      <p className="hint graph-legend">
        <span className="legend">
          {spread.account && <><i className="dot violet" /> the account </>}
          <i className="dot amber" /> {spread.account ? "it can publish" : "compromised"} <i className="dot red" /> runs its code
          <span className="legend-direct"><b>bold name</b>: a direct dependency</span>
        </span>
        <span className="graph-tip">Point at a package to light up its chains to {projectName}.</span>
      </p>
    </div>
  );
}
