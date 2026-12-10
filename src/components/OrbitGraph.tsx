// The first screen's graph: the whole project as a slowly turning disc of
// lights, the project in the middle, one ring per step away from it. A
// takeover plays out on it: the account above the disc, its publish links as
// gold beams, then red spreading inward hop by hop until it reaches the project.
//
// Drawn on a plain 2D canvas with a small perspective projection, so it runs
// the same on a phone as on a desktop. Every dot is a real package: the lit
// ones are the packages of the spread, the faint ones the rest of the project.
import { useEffect, useMemo, useRef, useState } from "react";
import { ROOT_KEY } from "../core/lockfile";
import { count as plural } from "../core/plural";
import type { Spread } from "./BlastGraph";

const ACCOUNT = "\u0000account";
const GOLD = "#e3b04b", AMBER = "#fb8c3c", RED = "#f2554c", ROSE = "#ff5d7a";

interface Dot { id: string; x: number; y: number; z: number; kind: "root" | "target" | "hit" | "account"; at: number; direct: boolean; parent?: string; reach?: number; layer?: number; exact?: boolean }
interface Link { a: string; b: string; kind: "dep" | "chain" | "beam" | "mainbeam"; at: number }
export type View = "paths" | "rings" | "disc";
interface Scene { dots: Dot[]; links: Link[]; named: string[]; end: number; stars: Array<[number, number, number]>; height: number; view: View; layers: number; slots?: number }

// A small seeded generator: the same project always draws the same sky.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// Where everything sits, and when each dot lights up.
function layout(spread: Spread, chains: string[][], others: number): Scene {
  const targets = new Set(spread.targets);
  const keys = new Set<string>(spread.targets);
  for (const [a, b] of spread.edges) { keys.add(a); keys.add(b); }
  const hasRoot = keys.has(ROOT_KEY);
  // Steps away from the project, and the tree that the rings are laid out by.
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  for (const [a, b] of spread.edges) {
    out.set(a, [...(out.get(a) ?? []), b]);
    into.set(b, [...(into.get(b) ?? []), a]);
  }
  const depth = new Map<string, number>();
  const parent = new Map<string, string>();
  const kids = new Map<string, string[]>();
  let frontier = hasRoot ? [ROOT_KEY] : [...keys].filter((k) => !(into.get(k)?.length));
  if (!frontier.length) frontier = [...keys].slice(0, 1);
  for (const k of frontier) depth.set(k, hasRoot ? 0 : 1);
  // The chains go first, so a named package keeps the parent its chain shows.
  for (const path of chains) for (let i = 1; i < path.length; i++) {
    if (!depth.has(path[i]) && depth.has(path[i - 1])) { depth.set(path[i], depth.get(path[i - 1])! + 1); parent.set(path[i], path[i - 1]); kids.set(path[i - 1], [...(kids.get(path[i - 1]) ?? []), path[i]]); }
  }
  frontier = [...depth.keys()];
  while (frontier.length) {
    const next: string[] = [];
    for (const a of frontier) for (const b of out.get(a) ?? []) {
      if (depth.has(b)) continue;
      depth.set(b, depth.get(a)! + 1); parent.set(b, a); kids.set(a, [...(kids.get(a) ?? []), b]); next.push(b);
    }
    frontier = next;
  }
  const loose = [...keys].filter((k) => !depth.has(k));
  const deepest = Math.max(1, ...depth.values()) + (loose.length ? 1 : 0);
  for (const k of loose) depth.set(k, deepest);
  // Each branch gets a slice of the circle as wide as its number of leaves.
  const leaves = new Map<string, number>();
  const count = (k: string): number => { const n = (kids.get(k) ?? []).reduce((s, c) => s + count(c), 0) || 1; leaves.set(k, n); return n; };
  const tops = hasRoot ? [ROOT_KEY] : [...depth.keys()].filter((k) => !parent.has(k) && !loose.includes(k));
  for (const k of tops) count(k);
  const angle = new Map<string, number>();
  const spreadOut = (k: string, from: number, to: number) => {
    angle.set(k, (from + to) / 2);
    const cs = [...(kids.get(k) ?? [])].sort((a, b) => leaves.get(b)! - leaves.get(a)!);
    // Big branches alternate around the slice, so the disc stays balanced.
    const order: string[] = [];
    cs.forEach((c, i) => (i % 2 ? order.unshift(c) : order.push(c)));
    const total = order.reduce((s, c) => s + leaves.get(c)!, 0);
    let at = from;
    for (const c of order) { const w = ((to - from) * leaves.get(c)!) / total; spreadOut(c, at, at + w); at += w; }
  };
  if (hasRoot) spreadOut(ROOT_KEY, 0, Math.PI * 2);
  else { const total = tops.reduce((s, k) => s + leaves.get(k)!, 0); let at = 0; for (const k of tops) { const w = (Math.PI * 2 * leaves.get(k)!) / total; spreadOut(k, at, at + w); at += w; } }
  loose.forEach((k, i) => angle.set(k, (Math.PI * 2 * i) / loose.length));

  // When each package starts running the attacker's code: hops from a compromised package.
  const hop = new Map<string, number>();
  let wave = [...targets].filter((k) => keys.has(k));
  for (const k of wave) hop.set(k, 0);
  while (wave.length) {
    const next: string[] = [];
    for (const b of wave) for (const a of into.get(b) ?? []) if (!hop.has(a)) { hop.set(a, hop.get(b)! + 1); next.push(a); }
    wave = next;
  }
  const hops = Math.max(1, ...hop.values());
  const lead = spread.account ? 1.5 : 0.5; // the beams come first
  const step = Math.min(0.55, 2.6 / hops);
  const when = (k: string) => lead + (hop.get(k) ?? hops) * step;

  const rand = rng(keys.size * 7919 + spread.edges.length);
  const perRing = new Map<number, number>();
  const direct = new Set(out.get(ROOT_KEY) ?? []);
  const dots: Dot[] = [...keys].map((k) => {
    const d = depth.get(k)!;
    const i = perRing.get(d) ?? 0; perRing.set(d, i + 1);
    // A crowded ring is drawn as a band: every second dot steps a little outward.
    const r = d === 0 ? 0 : 0.3 + (0.7 * (d - 1)) / Math.max(1, deepest - 1) + (i % 2 ? 0.045 : -0.02) * (deepest > 1 ? 1 : 0);
    const a = angle.get(k) ?? 0;
    return { id: k, x: Math.cos(a) * r, y: d === 0 ? 0 : (rand() - 0.5) * 0.1, z: Math.sin(a) * r, kind: k === ROOT_KEY ? "root" : targets.has(k) ? "target" : "hit", at: when(k), direct: direct.has(k), parent: parent.get(k) };
  });
  const height = 1.2;
  if (spread.account) dots.push({ id: ACCOUNT, x: 0, y: height, z: 0, kind: "account", at: 0.25, direct: false });

  const onChain = new Set<string>();
  for (const path of chains) for (let i = 1; i < path.length; i++) onChain.add(path[i - 1] + ">" + path[i]);
  const ends = new Set(chains.map((p) => p[p.length - 1]));
  const links: Link[] = spread.edges.map(([a, b]) => ({ a, b, kind: onChain.has(a + ">" + b) ? "chain" : "dep", at: Math.max(when(a), when(b)) - 0.1 }));
  if (spread.account) for (const k of targets) if (keys.has(k)) links.push({ a: ACCOUNT, b: k, kind: ends.has(k) || !ends.size ? "mainbeam" : "beam", at: 0.6 });

  // Names: the account, the project, then the chains from the project outward.
  const named: string[] = [];
  const add = (k: string) => { if (!named.includes(k)) named.push(k); };
  if (spread.account) add(ACCOUNT);
  if (hasRoot) add(ROOT_KEY);
  for (const p of chains) add(p[p.length - 1]);
  for (const p of chains) if (p[1]) add(p[1]);
  for (const p of chains) for (const k of p) add(k);
  if (!chains.length) for (const k of targets) add(k);
  // A small spread has room for every name.
  if (keys.size <= 12) for (const k of keys) add(k);

  // The rest of the project: one faint dot per package the spread does not reach.
  const stars: Array<[number, number, number]> = [];
  for (let i = 0; i < Math.min(others, 1600); i++) {
    const r = 0.2 + Math.sqrt(rand()) * 0.86, a = rand() * Math.PI * 2;
    stars.push([Math.cos(a) * r, (rand() - 0.5) * 0.16, Math.sin(a) * r]);
  }
  const end = lead + hops * step + 0.9;
  return { dots, links, named, end, stars, height, view: "disc", layers: 0 };
}


// The two flat views. "paths": only the shortest chains, in layers from the
// project to the account, every name printed. "rings": every affected package,
// seen from straight above, the account in the middle and one ring per hop.
const plural2 = (n: number) => plural(n, "package");
const bareList = (xs: string[]) => { const u = [...new Set(xs)]; return u.length > 3 ? `${u.slice(0, 3).join(", ")} and ${u.length - 3} more` : u.length < 2 ? u.join("") : `${u.slice(0, -1).join(", ")} and ${u.at(-1)}`; };

function layoutFlat(spread: Spread, chains: string[][], view: "paths" | "rings", tall: boolean): Scene {
  const targets = new Set(spread.targets);
  const out = new Map<string, string[]>();
  const into = new Map<string, string[]>();
  const all = new Set<string>(spread.targets);
  for (const [a, b] of spread.edges) {
    all.add(a); all.add(b);
    out.set(a, [...(out.get(a) ?? []), b]);
    into.set(b, [...(into.get(b) ?? []), a]);
  }
  const onChain = new Set<string>();
  const chainNodes = new Set<string>();
  for (const p of chains) { for (const k of p) chainNodes.add(k); for (let i = 1; i < p.length; i++) onChain.add(p[i - 1] + ">" + p[i]); }
  const keys = view === "paths" ? chainNodes : all;
  // Hops from a compromised package: when each one starts running the attacker's code.
  const hop = new Map<string, number>();
  let wave = [...targets].filter((k) => keys.has(k));
  for (const k of wave) hop.set(k, 0);
  const via = new Map<string, string>(); // the package the code arrives through
  while (wave.length) {
    const next: string[] = [];
    for (const b of wave) for (const a of into.get(b) ?? []) {
      if (hop.has(a) || !keys.has(a) || (view === "paths" && !onChain.has(a + ">" + b))) continue;
      hop.set(a, hop.get(b)! + 1); via.set(a, b); next.push(a);
    }
    wave = next;
  }
  const hops = Math.max(1, ...hop.values());
  const lead = spread.account ? 1.3 : 0.4;
  const step = Math.min(0.6, 2.6 / hops);
  const when = (k: string) => lead + (hop.get(k) ?? hops) * step;
  // The way from each package up to the project, for the highlight.
  const up = new Map<string, string>();
  for (const p of chains) for (let i = 1; i < p.length; i++) if (!up.has(p[i])) up.set(p[i], p[i - 1]);
  let front = [ROOT_KEY];
  const seen = new Set<string>([ROOT_KEY, ...up.keys()]);
  while (front.length) {
    const next: string[] = [];
    for (const a of front) for (const b of out.get(a) ?? []) if (!seen.has(b)) { seen.add(b); up.set(b, a); next.push(b); }
    front = next.length ? next : [];
    if (!next.length) break;
  }
  const direct = new Set(out.get(ROOT_KEY) ?? []);
  const pos = new Map<string, [number, number]>();
  let layers = 0, slots = 0;
  const layerOf = new Map<string, number>();
  const exactAt = new Set<string>();
  let accountAt: [number, number] = [0, 0];

  if (view === "paths") {
    const depth = new Map<string, number>();
    const kids = new Map<string, string[]>();
    for (const p of chains) p.forEach((k, i) => {
      if (depth.has(k)) return;
      depth.set(k, i);
      if (i > 0) kids.set(p[i - 1], [...(kids.get(p[i - 1]) ?? []), k]);
    });
    // Leaves take one slot each; a parent sits in the middle of its children.
    const cross = new Map<string, number>();
    let slot = 0;
    const place = (k: string): number => {
      const cs = kids.get(k) ?? [];
      const v = cs.length ? cs.map(place).reduce((a, b) => a + b, 0) / cs.length : slot++;
      cross.set(k, v);
      return v;
    };
    // A package never sits above one that depends on it, so the spread reads one way.
    for (let i = 0, moved = true; moved && i < keys.size; i++) {
      moved = false;
      for (const e of onChain) {
        const [x, y] = e.split(">");
        if (depth.has(x) && depth.has(y) && depth.get(y)! <= depth.get(x)!) { depth.set(y, depth.get(x)! + 1); moved = true; }
      }
    }
    // A replay has no account at the far end: lay it out from the poisoned package,
    // one layer per step the code travels, the project last.
    if (!spread.account && hop.size) {
      const far = Math.max(0, ...[...hop].filter(([k]) => k !== ROOT_KEY).map(([, h]) => h)) + (keys.has(ROOT_KEY) ? 1 : 0);
      for (const k of keys) depth.set(k, k === ROOT_KEY ? 0 : far - (hop.get(k) ?? 0));
      kids.clear();
      for (const [x, y] of via) if (x !== ROOT_KEY) kids.set(y, [...(kids.get(y) ?? []), x]);
    }
    const tops = (!spread.account && hop.size ? [...keys].filter((k) => hop.get(k) === 0) : chains.map((p) => p[0])).filter((k, i, xs) => xs.indexOf(k) === i);
    for (const k of tops) place(k);
    if (!spread.account && hop.size && keys.has(ROOT_KEY)) cross.set(ROOT_KEY, Math.max(0, slot - 1) / 2);
    const deepest = Math.max(1, ...depth.values());
    layers = deepest + (spread.account ? 2 : 1);
    const span = Math.max(1, slot - 1);
    slots = slot;
    for (const k of keys) layerOf.set(k, depth.get(k) ?? 0);
    // A column heading says "N steps away" only if every package in it is that
    // close to the project and no closer; a package pushed out to keep the arrows one way can be closer, and then the heading says "up to".
    if (keys.has(ROOT_KEY)) {
      const near = new Map<string, number>([[ROOT_KEY, 0]]);
      let ring = [ROOT_KEY];
      while (ring.length) {
        const next: string[] = [];
        for (const a of ring) for (const b of out.get(a) ?? []) if (keys.has(b) && !near.has(b)) { near.set(b, near.get(a)! + 1); next.push(b); }
        ring = next;
      }
      for (const k of keys) if (near.get(k) === layerOf.get(k)) exactAt.add(k);
    } else for (const k of keys) exactAt.add(k);
    for (const k of keys) {
      const c = slot <= 1 ? 0 : ((cross.get(k) ?? 0) / span) * 2 - 1;
      const l = ((depth.get(k) ?? 0) / (layers - 1)) * 2 - 1;
      // Side by side, every picture reads left to right: from the account or the poisoned package to the project.
      pos.set(k, tall ? [c, l] : [-l, c]);
    }
    // A dot that happens to lie on a link between two others reads as a stop on it: move it aside.
    const ci = tall ? 0 : 1, li = tall ? 1 : 0;
    for (let round = 0; round < 3; round++) for (const e of onChain) {
      const [x, y] = e.split(">");
      const A = pos.get(x), B = pos.get(y);
      if (!A || !B) continue;
      for (const k of keys) {
        if (k === x || k === y) continue;
        const P = pos.get(k)!;
        const f = (P[li] - A[li]) / ((B[li] - A[li]) || 1);
        if (f <= 0.05 || f >= 0.95) continue;
        const on = A[ci] + (B[ci] - A[ci]) * f;
        if (Math.abs(P[ci] - on) < 0.16) P[ci] = Math.max(-1, Math.min(1, on + (P[ci] >= on && on < 0.8 ? 0.26 : -0.26)));
      }
    }
    const ends = [...keys].filter((k) => targets.has(k));
    const mid = ends.length ? ends.reduce((a, k) => a + pos.get(k)![tall ? 0 : 1], 0) / ends.length : 0;
    accountAt = tall ? [mid * 0.5, 1] : [-1, mid * 0.5];
  } else {
    // One slice of the circle per branch of the spread, as wide as its number of leaves.
    const kids = new Map<string, string[]>();
    for (const [a, b] of via) kids.set(b, [...(kids.get(b) ?? []), a]);
    const leaves = new Map<string, number>();
    const count = (k: string): number => { const n = (kids.get(k) ?? []).reduce((x, c) => x + count(c), 0) || 1; leaves.set(k, n); return n; };
    const starts = [...keys].filter((k) => hop.get(k) === 0);
    for (const k of starts) count(k);
    const angle = new Map<string, number>();
    const fan = (k: string, from: number, to: number) => {
      angle.set(k, (from + to) / 2);
      const cs = kids.get(k) ?? [];
      const total = cs.reduce((x, c) => x + leaves.get(c)!, 0);
      let at = from;
      for (const c of cs) { const w = ((to - from) * leaves.get(c)!) / total; fan(c, at, at + w); at += w; }
    };
    // A package nothing else runs still gets room: slices grow with the root of the branch's size.
    const share = (k: string) => Math.sqrt(leaves.get(k)!) + 0.6;
    const total = starts.reduce((x, k) => x + share(k), 0) || 1;
    let at = -Math.PI / 2;
    const order: string[] = [];
    [...starts].sort((a, b) => leaves.get(b)! - leaves.get(a)!).forEach((k, i) => (i % 2 ? order.unshift(k) : order.push(k)));
    for (const k of order) { const w = (Math.PI * 2 * share(k)) / total; fan(k, at, at + w); at += w; }
    const perRing = new Map<number, number>();
    for (const k of keys) {
      const h = hop.get(k) ?? hops;
      const i = perRing.get(h) ?? 0; perRing.set(h, i + 1);
      const r = k === ROOT_KEY ? 1 : (spread.account ? 0.32 : 0.12) + (0.62 * h) / hops + (i % 2 ? 0.035 : -0.015);
      const a = angle.get(k) ?? 0;
      pos.set(k, [Math.cos(a) * r, Math.sin(a) * r]);
    }
    layers = hops + 2;
  }

  // How many packages would run a package's code: itself and everything that depends on it, the project left out.
  const reach = (k: string) => {
    const seen = new Set<string>([k]);
    let front = [k];
    while (front.length) { const next: string[] = []; for (const b of front) for (const a of into.get(b) ?? []) if (!seen.has(a)) { seen.add(a); next.push(a); } front = next; }
    seen.delete(ROOT_KEY);
    return seen.size;
  };
  const dots: Dot[] = [...keys].map((k) => ({ id: k, x: pos.get(k)![0], y: 0, z: pos.get(k)![1], kind: k === ROOT_KEY ? "root" : targets.has(k) ? "target" : "hit", at: when(k), direct: direct.has(k), parent: up.get(k), reach: view === "paths" && k !== ROOT_KEY ? reach(k) : undefined, layer: layerOf.get(k), exact: exactAt.has(k) }));
  if (spread.account) dots.push({ id: ACCOUNT, x: accountAt[0], y: 0, z: accountAt[1], kind: "account", at: 0.2, direct: false, layer: layers - 1 });
  const ends = new Set(chains.map((p) => p[p.length - 1]));
  const links: Link[] = spread.edges.filter(([a, b]) => keys.has(a) && keys.has(b) && (onChain.has(a + ">" + b) || via.get(a) === b))
    .map(([a, b]) => ({ a, b, kind: onChain.has(a + ">" + b) ? "chain" : "dep", at: Math.max(when(a), when(b)) - 0.1 }));
  if (spread.account) for (const k of targets) if (keys.has(k)) links.push({ a: ACCOUNT, b: k, kind: view === "paths" || ends.has(k) || !ends.size ? "mainbeam" : "beam", at: 0.5 });
  const named: string[] = [];
  const add = (k: string) => { if (!named.includes(k)) named.push(k); };
  if (spread.account) add(ACCOUNT);
  if (keys.has(ROOT_KEY)) add(ROOT_KEY);
  // The rings show every affected package: only a few names fit between the dots.
  const few = view === "rings" && keys.size > 12;
  // The package the project asks for itself is always named.
  if (few && chains[0]?.[1]) add(chains[0][1]);
  for (const p of few ? chains.slice(0, 4) : chains) add(p[p.length - 1]);
  if (!few) {
    for (const p of chains) if (p[1]) add(p[1]);
    for (const p of chains) for (const k of p) add(k);
  }
  if (!chains.length) for (const k of few ? [...targets].slice(0, 4) : targets) add(k);
  if (keys.size <= 12) for (const k of keys) add(k);
  return { dots, links, named, end: lead + hops * step + 0.9, stars: [], height: 0, view, layers, slots };
}

// A soft round light, drawn once and stamped for every dot.
function sprite(color: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, color); grad.addColorStop(0.25, color + "aa"); grad.addColorStop(0.6, color + "2a"); grad.addColorStop(1, color + "00");
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return c;
}

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));

export function OrbitGraph({ spread, projectName, onSelect, maxHeight = 520, own, total, view: firstView = "paths" }: {
  spread: Spread;
  projectName: string;
  onSelect?: (key: string) => void;
  maxHeight?: number;
  own?: Set<string>; // the project's own workspace packages: drawn, but not counted as packages
  total: number; // packages in the project, for the faint dots
  view?: View;
}) {
  const [wanted, setView] = useState<View>(firstView);
  // Another project can ask for another view to start with.
  const [first, setFirst] = useState(firstView);
  if (first !== firstView) { setFirst(firstView); setView(firstView); }
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const narrow = typeof window !== "undefined" && window.innerWidth < 1000;
  const phone = typeof window !== "undefined" && window.innerWidth < 600;
  const cap = phone ? 5 : narrow ? 7 : 8;
  const chains = useMemo(() => [...spread.paths].sort((a, b) => a.length - b.length).slice(0, cap), [spread, cap]);
  const counted = useMemo(() => {
    const keys = new Set<string>(spread.targets);
    for (const [a, b] of spread.edges) { keys.add(a); keys.add(b); }
    return [...keys].filter((k) => k !== ROOT_KEY && !own?.has(k)).length;
  }, [spread, own]);
  // Without a chain to the project there is nothing to lay out in layers: the rings show it.
  const view: View = wanted === "paths" && !chains.length ? "rings" : wanted;
  const scene = useMemo(() => (view === "disc" ? layout(spread, chains, Math.max(0, total - counted)) : layoutFlat(spread, chains, view, narrow)), [spread, chains, total, counted, view, narrow]);
  const [picked, setPicked] = useState<{ scene: Scene; id: string } | null>(null);
  const pick = picked?.scene === scene ? picked.id : null;
  const pickRef = useRef<string | null>(null);
  useEffect(() => { pickRef.current = pick; }, [pick]);
  const [run, setRun] = useState(0);
  const height = phone ? Math.max(320, Math.min(430, window.innerWidth * 1.02)) : narrow ? 440 : maxHeight;

  const bare = (k: string) => k.replace(/@[^@]+$/, "");
  const nameOf = useMemo(() => {
    const seen = new Map<string, number>();
    for (const k of scene.named) seen.set(bare(k), (seen.get(bare(k)) ?? 0) + 1);
    return (k: string) => (k === ROOT_KEY ? projectName.replace(/^a project that installs .*/, "your project") : k === ACCOUNT ? spread.account ?? "" : (seen.get(bare(k)) ?? 0) > 1 ? k : bare(k));
  }, [scene, projectName, spread.account]);

  useEffect(() => {
    const el = canvas.current, holder = box.current;
    if (!el || !holder) return;
    const g = el.getContext("2d")!;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const lights = { red: sprite(RED), amber: sprite(AMBER), gold: sprite(GOLD), rose: sprite(ROSE), dim: sprite("#7f93b8") };
    const byId = new Map(scene.dots.map((d) => [d.id, d]));
    const namedRank = new Map(scene.named.map((k, i) => [k, i]));
    const labelAlpha = new Map<string, number>();
    const widths = new Map<string, number>();
    let w = 0, h = 0, dpr = 1;
    const size = () => {
      dpr = Math.min(2.5, window.devicePixelRatio || 1);
      w = holder.clientWidth; h = holder.clientHeight;
      el.width = Math.round(w * dpr); el.height = Math.round(h * dpr);
      el.style.width = w + "px"; el.style.height = h + "px";
    };
    size();
    const ro = new ResizeObserver(() => { size(); if (still) draw(scene.end + 5, 0); });
    ro.observe(holder);

    // The camera: the disc turns about its axis and is seen from above at an angle.
    let turn = 0.6, vel = 0, hover: string | null = null, dragging = false, lastX = 0, moved = 0;
    const pitch = phone ? 0.74 : 0.62; // steeper on a phone, so the disc fills a tall box
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const screen = new Map<string, { x: number; y: number; s: number }>();
    let radius = 1, cx = 0, cy = 0, sx = 1, sy = 1;
    const flat = scene.view !== "disc";
    // Paths: curved threads of light, and column headings on a wide screen.
    const curved = scene.view === "paths";
    const heads = curved && !narrow && !!spread.account;
    // The drawing's outline at rest, in units of the disc's radius: what has to fit the box.
    const outline = () => {
      const save = [radius, cx, cy] as const;
      radius = 1; cx = 0; cy = 0;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; const p = project(Math.cos(a) * 1.08, 0, Math.sin(a) * 1.08, 1); x1 = Math.min(x1, p.x); x2 = Math.max(x2, p.x); y1 = Math.min(y1, p.y); y2 = Math.max(y2, p.y); }
      if (spread.account) y1 = Math.min(y1, project(0, scene.height, 0, 1).y);
      [radius, cx, cy] = save;
      return { x1, x2, y1, y2 };
    };
    const fit = () => {
      if (flat) {
        const rings = scene.view === "rings";
        // Room for the names around the drawing.
        const side = rings ? 14 : narrow ? 46 : 70, top = heads ? 52 : 30, bottom = spread.account ? (curved && narrow ? 58 : 34) : 48;
        if (narrow) {
          const want = Math.round(rings ? Math.min(w, 520) : Math.max(300, Math.min(540, Math.round(window.innerHeight * 0.74), (scene.layers - 1) * 92 + top + bottom)));
          if (Math.abs(want - h) > 2) { holder.style.height = want + "px"; h = want; el.height = Math.round(h * dpr); el.style.height = h + "px"; }
        }
        sx = (w - side * 2) / 2; sy = (h - top - bottom) / 2;
        if (rings) sx = sy = Math.min(sx, sy);
        else {
          // A short chain stays compact in the middle instead of stretching across the box.
          const cols = Math.max(1, scene.layers - 1), rows = Math.max(0, (scene.slots ?? 1) - 1);
          if (narrow) { sy = Math.min(sy, cols * 70); sx = Math.min(sx, Math.max(40, rows * 62)); }
          else { sx = Math.min(sx, cols * 135); sy = Math.min(sy, Math.max(36, rows * 46)); }
        }
        cx = w / 2; cy = top + (h - top - bottom) / 2;
        radius = rings ? sx : 230;
        return;
      }
      const o = outline();
      const top = spread.account ? 34 : 14, bottom = 26;
      const byWidth = (w - 12) / (o.x2 - o.x1);
      // On a phone and a tablet the box takes the height the drawing needs: no empty band below it.
      if (narrow) { const want = Math.round(Math.max(260, Math.min(560, (o.y2 - o.y1) * byWidth + top + bottom))); if (Math.abs(want - h) > 2) { holder.style.height = want + "px"; h = want; el.height = Math.round(h * dpr); el.style.height = h + "px"; } }
      radius = Math.min(byWidth, (h - top - bottom) / (o.y2 - o.y1));
      cx = w / 2 - ((o.x1 + o.x2) / 2) * radius;
      cy = top - o.y1 * radius + (h - top - bottom - (o.y2 - o.y1) * radius) / 2;
    };
    const project = (x: number, y: number, z: number, zoom: number) => {
      if (flat) return { x: cx + x * sx, y: cy + z * sy, s: 1 };
      const c = Math.cos(turn), s = Math.sin(turn);
      const x1 = x * c + z * s, z1 = -x * s + z * c;
      const ys = y * cp - z1 * sp, depth = y * sp + z1 * cp;
      const k = 3.4 / (3.4 + depth) * zoom;
      return { x: cx + x1 * k * radius, y: cy - ys * k * radius, s: k };
    };

    const draw = (t: number, dt: number) => {
      fit();
      // The camera starts close and pulls back while the takeover plays.
      const zoom = flat ? 1 : 1 + 0.32 * (1 - ease(t / 2.4));
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      // Rings: one per step away from the project.
      g.lineWidth = 1;
      const rings = scene.view === "paths" ? new Set<number>() : new Set(scene.dots.filter((d) => d.kind !== "account" && d.kind !== "root").map((d) => Math.round(Math.hypot(d.x, d.z) * 12) / 12));
      for (const r of rings) {
        g.beginPath();
        for (let i = 0; i <= 72; i++) { const a = (i / 72) * Math.PI * 2; const p = project(Math.cos(a) * r, 0, Math.sin(a) * r, zoom); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }
        g.strokeStyle = "rgba(148, 163, 184, 0.07)"; g.stroke();
      }

      // The rest of the project.
      const fade = ease(t / 0.8);
      g.globalCompositeOperation = "lighter";
      for (const [x, y, z] of scene.stars) {
        const p = project(x, y, z, zoom);
        const r = 1.1 * p.s;
        g.globalAlpha = 0.34 * fade * Math.min(1, p.s);
        g.fillStyle = "#8fa3c7";
        g.beginPath(); g.arc(p.x, p.y, r, 0, 6.3); g.fill();
      }
      g.globalAlpha = 1;

      screen.clear();
      for (const d of scene.dots) screen.set(d.id, project(d.x, d.y, d.z, zoom));
      const lit = (d: Dot) => ease((t - d.at) / 0.45);

      // What a picked or pointed-at package lights up: its way to the project, and the account's link.
      const focus = hover ?? pickRef.current;
      const trail = new Set<string>();
      if (focus && focus !== ACCOUNT) { let k: string | undefined = focus; while (k && !trail.has(k)) { trail.add(k); k = byId.get(k)?.parent; } }
      const quiet = focus && focus !== ACCOUNT ? 0.28 : 1;

      // Paths: faint column guides with a heading each, from the account to the project.
      if (heads) {
        const cols = new Map<number, { x: number; n: number; kind: Dot["kind"]; exact: boolean }>();
        for (const d of scene.dots) { if (d.layer === undefined) continue; const c = cols.get(d.layer); cols.set(d.layer, { x: screen.get(d.id)!.x, n: (c?.n ?? 0) + 1, kind: d.kind, exact: (c?.exact ?? true) && d.exact !== false }); }
        g.font = `650 10.5px Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`;
        g.textAlign = "center";
        for (const [layer, c] of cols) {
          const label = c.kind === "account" ? "ACCOUNT" : c.kind === "root" ? "YOUR PROJECT" : layer === 1 ? (c.n > 1 ? "DIRECT DEPENDENCIES" : "DIRECT DEPENDENCY") : c.exact ? `${layer} STEPS AWAY` : `UP TO ${layer} STEPS AWAY`;
          const grad = g.createLinearGradient(0, 26, 0, h - 10);
          grad.addColorStop(0, "rgba(148, 163, 184, 0.16)"); grad.addColorStop(1, "rgba(148, 163, 184, 0)");
          g.globalAlpha = fade;
          g.strokeStyle = grad; g.lineWidth = 1; g.setLineDash([2, 5]);
          g.beginPath(); g.moveTo(c.x, 26); g.lineTo(c.x, h - 10); g.stroke();
          g.setLineDash([]);
          g.fillStyle = c.kind === "account" ? "rgba(244, 210, 138, 0.75)" : c.kind === "root" ? "rgba(255, 211, 220, 0.75)" : "rgba(170, 182, 204, 0.7)";
          g.fillText(label, Math.max(60, Math.min(w - 60, c.x)), 18);
        }
        g.globalAlpha = 1;
      }

      // Links.
      const many = scene.links.length > 500;
      if (curved) for (const l of scene.links) {
        const a = screen.get(l.a), b = screen.get(l.b);
        if (!a || !b) continue;
        const on = ease((t - l.at) / 0.6);
        if (on <= 0) continue;
        const beam = l.kind === "beam" || l.kind === "mainbeam";
        const hot = trail.has(l.a) && trail.has(l.b) || (beam && trail.has(l.b));
        const from = beam ? a : b, to = beam ? b : a;
        // A soft S-curve: it leaves and arrives along the direction the picture reads.
        const c1 = narrow ? { x: from.x, y: from.y + (to.y - from.y) * 0.5 } : { x: from.x + (to.x - from.x) * 0.5, y: from.y };
        const c2 = narrow ? { x: to.x, y: to.y - (to.y - from.y) * 0.5 } : { x: to.x - (to.x - from.x) * 0.5, y: to.y };
        const at = (u: number) => { const v = 1 - u; return { x: v * v * v * from.x + 3 * v * v * u * c1.x + 3 * v * u * u * c2.x + u * u * u * to.x, y: v * v * v * from.y + 3 * v * v * u * c1.y + 3 * v * u * u * c2.y + u * u * u * to.y }; };
        const path = new Path2D();
        path.moveTo(from.x, from.y);
        const n = 28;
        let len = 0, last: { x: number; y: number } = from;
        for (let i = 1; i <= n; i++) { const q = at((i / n) * on); path.lineTo(q.x, q.y); len += Math.hypot(q.x - last.x, q.y - last.y); last = q; }
        const color = beam ? GOLD : RED;
        const dim = hot ? 1 : quiet;
        // The glow under the thread, then the thread itself.
        g.globalCompositeOperation = "lighter";
        g.strokeStyle = color;
        g.globalAlpha = (beam ? 0.05 : 0.07) * dim * (hot ? 2.2 : 1); g.lineWidth = beam ? 6 : 9; g.stroke(path);
        g.globalAlpha = (beam ? 0.08 : 0.16) * dim * (hot ? 1.8 : 1); g.lineWidth = beam ? 2.5 : 3.6; g.stroke(path);
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = hot ? 1 : (l.kind === "chain" ? 0.85 : l.kind === "mainbeam" ? 0.7 : 0.25) * quiet;
        g.strokeStyle = beam ? "#f0c66a" : "#ff6b5e";
        g.lineWidth = hot ? 2.2 : beam ? 1.3 : 1.7;
        if (beam) { g.setLineDash([5, 5]); g.lineDashOffset = still ? 0 : -t * 14; }
        g.stroke(path);
        g.setLineDash([]); g.lineDashOffset = 0;
        // An arrowhead halfway says which way the code travels.
        if (l.kind === "chain" && on >= 1) {
          const m = at(0.52), m2 = at(0.56), ang = Math.atan2(m2.y - m.y, m2.x - m.x), q = 6;
          g.fillStyle = "#ff6b5e";
          g.beginPath();
          g.moveTo(m.x + Math.cos(ang) * q, m.y + Math.sin(ang) * q);
          g.lineTo(m.x + Math.cos(ang + 2.5) * q, m.y + Math.sin(ang + 2.5) * q);
          g.lineTo(m.x + Math.cos(ang - 2.5) * q, m.y + Math.sin(ang - 2.5) * q);
          g.closePath(); g.fill();
        }
        // Light running along the thread: a flash at its tip while it grows, then a steady stream.
        if (l.kind === "chain" || l.kind === "mainbeam") {
          g.globalCompositeOperation = "lighter";
          const sprite = beam ? lights.gold : lights.red;
          if (on < 1) {
            const r = 12;
            g.globalAlpha = 0.95 * dim;
            g.drawImage(sprite, last.x - r, last.y - r, r * 2, r * 2);
          } else if (!still) {
            const seed = ((l.a.length * 7 + l.b.length * 13) % 10) / 10;
            const count = Math.max(1, Math.min(3, Math.round(len / 90)));
            for (let i = 0; i < count; i++) {
              const ph = ((t * 70) / Math.max(40, len) + seed + i / count) % 1;
              for (let j = 0; j < 4; j++) {
                const u = ph - j * (9 / Math.max(40, len));
                if (u < 0) continue;
                const q = at(u), r = (beam ? 6 : 7) * (1 - j * 0.2);
                g.globalAlpha = (beam ? 0.55 : 0.8) * dim * (1 - j * 0.24) * Math.min(1, ph * 6, (1 - ph) * 6);
                g.drawImage(sprite, q.x - r, q.y - r, r * 2, r * 2);
              }
              if (!beam) { const q = at(ph); g.globalAlpha = 0.85 * dim * Math.min(1, ph * 6, (1 - ph) * 6); g.fillStyle = "#ffe4dc"; g.beginPath(); g.arc(q.x, q.y, 1.3, 0, 6.3); g.fill(); }
            }
          }
          g.globalCompositeOperation = "source-over";
        }
      }
      else for (const l of scene.links) {
        const a = screen.get(l.a), b = screen.get(l.b);
        if (!a || !b) continue;
        const on = ease((t - l.at) / 0.5);
        if (on <= 0) continue;
        const beam = l.kind === "beam" || l.kind === "mainbeam";
        const hot = trail.has(l.a) && trail.has(l.b) || (beam && trail.has(l.b));
        // A beam grows from the account down; a dependency link from the compromised end up.
        const from = beam ? a : b, to = beam ? b : a;
        const ex = from.x + (to.x - from.x) * on, ey = from.y + (to.y - from.y) * on;
        g.beginPath(); g.moveTo(from.x, from.y); g.lineTo(ex, ey);
        const base = l.kind === "chain" ? 0.62 : l.kind === "mainbeam" ? 0.5 : l.kind === "beam" ? 0.16 : many ? 0.07 : 0.14;
        g.globalAlpha = hot ? 0.95 : base * quiet;
        g.strokeStyle = beam ? GOLD : RED;
        g.lineWidth = hot ? 2.2 : l.kind === "chain" ? 1.6 : l.kind === "mainbeam" ? 1.3 : 0.8;
        if (beam) g.setLineDash([5, 5]); else g.setLineDash([]);
        g.stroke();
        // In the flat views an arrowhead says which way the code travels.
        if (flat && l.kind === "chain" && on >= 1) {
          const ang = Math.atan2(to.y - from.y, to.x - from.x), mx = from.x + (to.x - from.x) * 0.56, my = from.y + (to.y - from.y) * 0.56, q = 6.5;
          g.setLineDash([]);
          g.fillStyle = RED;
          g.globalAlpha = hot ? 1 : 0.9 * quiet;
          g.beginPath();
          g.moveTo(mx + Math.cos(ang) * q, my + Math.sin(ang) * q);
          g.lineTo(mx + Math.cos(ang + 2.5) * q, my + Math.sin(ang + 2.5) * q);
          g.lineTo(mx + Math.cos(ang - 2.5) * q, my + Math.sin(ang - 2.5) * q);
          g.closePath(); g.fill();
        }
        // The flash as the link arrives, and afterwards a light that keeps travelling along it.
        if (l.kind === "chain" || l.kind === "mainbeam") {
          const flash = on < 1 ? 1 : 0;
          const phase = ((t * (beam ? 0.5 : 0.42) + (l.a.length * 7 + l.b.length * 13) % 10 / 10) % 1);
          const px = on < 1 ? ex : from.x + (to.x - from.x) * phase, py = on < 1 ? ey : from.y + (to.y - from.y) * phase;
          if (!still || flash) {
            const r = (flash ? 11 : 6) * Math.min(1.2, a.s);
            g.globalAlpha = (flash ? 0.95 : 0.7) * quiet;
            g.drawImage(beam ? lights.gold : lights.red, px - r, py - r, r * 2, r * 2);
          }
        }
      }
      g.setLineDash([]);

      // Dots, far ones first.
      const order = [...scene.dots].sort((a, b) => screen.get(a.id)!.s - screen.get(b.id)!.s);
      for (const d of order) {
        const p = screen.get(d.id)!;
        const on = lit(d);
        const hot = trail.has(d.id) || focus === d.id;
        const big = d.kind === "account" ? 8.5 : d.kind === "root" ? 8 : d.kind === "target" ? 5.6 : d.direct ? 4.6 : 3.4;
        // In Paths a package that more of the project runs is drawn bigger.
        const weight = curved && d.reach ? 0.85 + 0.5 * Math.min(1, Math.log10(d.reach) / 1.7) : 1;
        const r = big * p.s * (hot ? 1.25 : 1) * Math.max(0.72, Math.min(1.1, radius / 210)) * (scene.dots.length <= 13 ? 1.35 : 1) * weight * (curved ? (scene.dots.length <= 4 ? 1.45 : 1.12) : 1);
        if (on <= 0) {
          // Not reached yet: still one of the faint dots.
          g.globalAlpha = 0.5 * fade; g.fillStyle = "#8fa3c7"; g.beginPath(); g.arc(p.x, p.y, 1.3, 0, 6.3); g.fill();
          continue;
        }
        const pulse = d.kind === "root" ? 1 + 0.9 * Math.max(0, 1 - Math.abs(t - d.at - 0.35) / 0.5) : 1 + 0.7 * Math.max(0, 1 - (t - d.at) / 0.5);
        const breathe = still ? 1 : 1 + 0.07 * Math.sin(t * 1.7 + p.x * 0.05);
        const glow = r * (d.kind === "hit" ? 3 : d.kind === "target" ? 2.7 : 4) * pulse * breathe;
        g.globalAlpha = (hot ? 1 : (d.kind === "target" ? 0.6 : 0.85) * (d.kind === "hit" ? quiet : 1)) * on;
        g.drawImage(d.kind === "account" ? lights.gold : d.kind === "root" ? lights.rose : d.kind === "target" ? lights.amber : lights.red, p.x - glow, p.y - glow, glow * 2, glow * 2);
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = on * (d.kind === "hit" && !hot ? Math.max(0.55, quiet) : 1);
        const color = d.kind === "account" ? GOLD : d.kind === "root" ? ROSE : d.kind === "target" ? AMBER : RED;
        if (curved) {
          // A badge: dark core, coloured rim, bright heart. It pops in when the code arrives.
          const pop = 1 + 0.35 * Math.sin(Math.min(1, (t - d.at) / 0.35) * Math.PI) * (still ? 0 : 1);
          const R = r * 1.25 * pop;
          const shape = (k: number) => {
            g.beginPath();
            if (d.kind === "account") { g.moveTo(p.x, p.y - k * 1.3); g.lineTo(p.x + k * 1.3, p.y); g.lineTo(p.x, p.y + k * 1.3); g.lineTo(p.x - k * 1.3, p.y); g.closePath(); }
            else g.arc(p.x, p.y, k, 0, Math.PI * 2);
          };
          if (d.kind === "root" && !still && t > d.at) {
            // Ripples where the code lands.
            for (let j = 0; j < 2; j++) {
              const ph = ((t - d.at) * 0.45 + j * 0.5) % 1;
              g.globalAlpha = on * 0.4 * (1 - ph);
              g.strokeStyle = ROSE; g.lineWidth = 1.4;
              g.beginPath(); g.arc(p.x, p.y, R + 5 + ph * 30, 0, Math.PI * 2); g.stroke();
            }
            g.globalAlpha = on;
          }
          if (d.kind === "account" && !still) {
            g.strokeStyle = "rgba(227, 176, 75, 0.45)"; g.lineWidth = 1; g.setLineDash([3, 4]); g.lineDashOffset = -t * 8;
            g.beginPath(); g.arc(p.x, p.y, R * 1.3 + 9, 0, Math.PI * 2); g.stroke();
            g.setLineDash([]); g.lineDashOffset = 0;
          }
          // Solid colour, so orange and red read at a glance; a lit top and a dark rim give it depth.
          const fill = g.createRadialGradient(p.x - R * 0.35, p.y - R * 0.4, 0, p.x, p.y, R * 1.1);
          fill.addColorStop(0, d.kind === "account" ? "#ffe3a3" : d.kind === "root" ? "#ffb3c2" : d.kind === "target" ? "#ffc08a" : "#ff9a90");
          fill.addColorStop(0.55, color); fill.addColorStop(1, d.kind === "account" ? "#a87a24" : d.kind === "root" ? "#b3304b" : d.kind === "target" ? "#c4621f" : "#b8322b");
          g.fillStyle = fill; shape(R); g.fill();
          g.strokeStyle = "rgba(7, 11, 20, 0.55)"; g.lineWidth = 1; shape(R); g.stroke();
          g.strokeStyle = "rgba(255, 255, 255, 0.22)"; g.lineWidth = 1; shape(R + 2.5); g.stroke();
          g.fillStyle = "rgba(255,255,255,0.85)"; g.beginPath(); g.arc(p.x - R * 0.3, p.y - R * 0.34, R * 0.2, 0, Math.PI * 2); g.fill();
          g.globalCompositeOperation = "lighter";
          continue;
        }
        g.fillStyle = color;
        g.beginPath();
        if (d.kind === "account") { g.moveTo(p.x, p.y - r * 1.25); g.lineTo(p.x + r * 1.25, p.y); g.lineTo(p.x, p.y + r * 1.25); g.lineTo(p.x - r * 1.25, p.y); g.closePath(); }
        else g.arc(p.x, p.y, r, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.75)";
        g.beginPath(); g.arc(p.x - r * 0.28, p.y - r * 0.3, r * 0.3, 0, Math.PI * 2); g.fill();
        if (d.kind === "root") { g.strokeStyle = "rgba(255, 93, 122, 0.55)"; g.lineWidth = 1.5; g.beginPath(); g.arc(p.x, p.y, r + 5 + 3 * (pulse - 1), 0, Math.PI * 2); g.stroke(); }
        g.globalCompositeOperation = "lighter";
      }
      g.globalCompositeOperation = "source-over";
      g.globalAlpha = 1;

      // Names: whole, never cut. One that would cover another waits until the disc has turned.
      const placed: Array<[number, number, number, number]> = [];
      const wanted = [...scene.named];
      if (focus && !wanted.includes(focus)) wanted.unshift(focus);
      for (const k of trail) if (!wanted.includes(k)) wanted.push(k);
      wanted.sort((a, b) => (a === focus ? -1 : b === focus ? 1 : 0) || (trail.has(b) ? 1 : 0) - (trail.has(a) ? 1 : 0) || (namedRank.get(a) ?? 99) - (namedRank.get(b) ?? 99));
      for (const k of wanted) {
        const d = byId.get(k), p = screen.get(k);
        if (!d || !p) continue;
        const strong = d.kind === "account" || d.kind === "root";
        const fs = strong ? (phone ? 14 : 15) : curved && phone ? 11 : d.kind === "target" || d.direct ? (phone ? 12 : 13) : phone ? 11 : 12;
        g.font = `${strong || d.kind === "target" || d.direct ? 650 : 500} ${fs}px Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`;
        const text = nameOf(k);
        const key = fs + text;
        if (!widths.has(key)) widths.set(key, g.measureText(text).width);
        const tw = widths.get(key)!;
        const gap = curved ? (strong ? 19 : 14) * (scene.dots.length <= 13 ? 1.2 : 1) : (strong ? 13 : 9) * p.s + 4;
        let x = Math.max(4 + tw / 2, Math.min(w - 4 - tw / 2, p.x));
        let y = d.kind === "account" && !(flat && p.y > h * 0.7) ? p.y - gap - fs * 0.35 : p.y + gap + fs * 0.75;
        if (y > h - 4) y = p.y - gap - fs * 0.35;
        let rect: [number, number, number, number] = [x - tw / 2 - 3, y - fs, x + tw / 2 + 3, y + 4];
        const hits = (r: [number, number, number, number]) => placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
        let free = !hits(rect);
        // In Paths a name stays below its dot: if a neighbour's name is in the way, it steps one line further down.
        let stepped = false;
        if (curved && d.kind !== "account" && y > p.y) for (let step = 1; !free && step <= 2; step++) {
          const y2 = y + fs * 1.3 * step;
          const r2: [number, number, number, number] = [rect[0], y2 - fs, rect[2], y2 + 4];
          if (y2 < h - 2 && !hits(r2)) { y = y2; rect = r2; free = true; stepped = true; }
        }
        if (!free && d.kind !== "account") {
          // Try above the dot before giving up.
          const y2 = p.y - gap - fs * 0.35;
          const r2: [number, number, number, number] = [rect[0], y2 - fs, rect[2], y2 + 4];
          if (y2 - fs > 2 && !hits(r2)) { y = y2; rect = r2; free = true; }
        }
        const show = (free || k === focus || scene.view === "paths") && t > d.at ? 1 : 0;
        const a = (labelAlpha.get(k) ?? 0) + (show - (labelAlpha.get(k) ?? 0)) * (still || dt === 0 ? 1 : Math.min(1, dt * 7));
        labelAlpha.set(k, a);
        if (show) placed.push(rect);
        if (a < 0.02) continue;
        g.globalAlpha = a * (focus && !trail.has(k) && k !== focus && !strong ? 0.6 : 1);
        g.textAlign = "center";
        if (curved && stepped) {
          // A name pushed down by a neighbour hangs from its dot on a thin line.
          g.save(); g.globalAlpha *= 0.55; g.strokeStyle = "#aab6cc"; g.lineWidth = 1; g.setLineDash([2, 2]);
          g.beginPath(); g.moveTo(p.x, p.y + 9); g.lineTo(x, y - fs * 0.92); g.stroke(); g.restore();
        }
        if (curved) {
          // A quiet pill behind the name, so a thread running underneath never cuts through it.
          const px = 6, top = y - fs * 0.92, bh = fs * 1.32;
          g.save();
          g.globalAlpha *= 0.88;
          g.fillStyle = "rgba(9, 13, 24, 0.86)";
          g.strokeStyle = d.kind === "account" ? "rgba(227, 176, 75, 0.35)" : d.kind === "root" ? "rgba(255, 93, 122, 0.35)" : k === focus ? "rgba(255, 255, 255, 0.3)" : "rgba(148, 163, 184, 0.14)";
          g.lineWidth = 1;
          g.beginPath();
          const x0 = x - tw / 2 - px, x1 = x + tw / 2 + px, rr = bh / 2;
          g.moveTo(x0 + rr, top); g.lineTo(x1 - rr, top); g.arc(x1 - rr, top + rr, rr, -Math.PI / 2, Math.PI / 2); g.lineTo(x0 + rr, top + bh); g.arc(x0 + rr, top + rr, rr, Math.PI / 2, Math.PI * 1.5); g.closePath();
          g.fill(); g.stroke();
          g.restore();
        }
        g.lineJoin = "round"; g.lineWidth = 4; g.strokeStyle = "rgba(7, 11, 20, 0.92)";
        if (!curved) g.strokeText(text, x, y);
        g.fillStyle = d.kind === "account" ? "#f4d28a" : d.kind === "root" ? "#ffd3dc" : d.kind === "target" ? "#ffd0a8" : "#e8ecf4";
        g.fillText(text, x, y);
        // Say what the two ends are, where the picture has room for words.
        const note = d.kind === "root" ? (/^a project that installs /.test(projectName) || heads ? "" : "your project") : flat && d.kind === "target" && !spread.account ? "poisoned version" : curved && k === focus && d.reach ? `${d.reach.toLocaleString("en")} ${d.reach === 1 ? "package runs" : "packages run"} its code` : "";
        if (note) {
          g.font = `500 ${phone ? 10.5 : 11}px Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`;
          const nw = g.measureText(note).width;
          const nx = Math.max(4 + nw / 2, Math.min(w - 4 - nw / 2, x));
          if (curved) { g.save(); g.fillStyle = "rgba(9, 13, 24, 0.86)"; g.beginPath(); g.rect(nx - nw / 2 - 4, y + 4, nw + 8, 14); g.fill(); g.restore(); }
          else g.strokeText(note, nx, y + 14);
          g.fillStyle = d.kind === "root" ? "#e9a9b6" : "#e0a878";
          g.fillText(note, nx, y + 14);
          placed.push([nx - nw / 2 - 3, y + 2, nx + nw / 2 + 3, y + 18]);
        }
      }
      g.globalAlpha = 1;
    };

    // The clock starts when the drawing is first seen, so a phone reader does not scroll to a finished takeover.
    let frame = 0, t0 = -1, prev = performance.now(), seen = false;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
      if (seen && t0 < 0) t0 = now;
      const t = t0 < 0 ? 0 : (now - t0) / 1000;
      if (!dragging && !flat) { turn += (0.085 + vel) * dt * (hover ? 0.15 : 1); vel *= Math.pow(0.05, dt); }
      if (seen) draw(t, dt);
      frame = requestAnimationFrame(loop);
    };
    if (still) draw(scene.end + 5, 0); else frame = requestAnimationFrame(loop);
    // Off screen, the drawing rests.
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting && e.intersectionRatio >= (t0 < 0 ? Math.min(0.75, (window.innerHeight * 0.8) / Math.max(1, holder.clientHeight)) : 0.2); }, { threshold: [0, 0.2, 0.4, 0.6, 0.75, 1] });
    io.observe(holder);

    const near = (e: PointerEvent): string | null => {
      const b = el.getBoundingClientRect();
      const x = e.clientX - b.left, y = e.clientY - b.top;
      let best: string | null = null, bd = e.pointerType === "mouse" ? 14 : 24;
      for (const d of scene.dots) { const p = screen.get(d.id); if (!p) continue; const dist = Math.hypot(p.x - x, p.y - y); if (dist < bd) { bd = dist; best = d.id; } }
      return best;
    };
    const down = (e: PointerEvent) => { dragging = true; lastX = e.clientX; moved = 0; vel = 0; };
    const move = (e: PointerEvent) => {
      if (dragging) { const dx = e.clientX - lastX; lastX = e.clientX; moved += Math.abs(dx); turn += dx * 0.008; vel = dx * 0.25; if (still) draw(scene.end + 5, 0); }
      if (e.pointerType === "mouse" && !dragging) { const n = near(e); if (n !== hover) { hover = n; el.style.cursor = n && n !== ACCOUNT ? "pointer" : flat ? "default" : "grab"; if (still) draw(scene.end + 5, 0); } }
    };
    const upEv = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (moved > 6) return;
      const n = near(e);
      setPicked(n ? { scene, id: n } : null);
      if (still) window.setTimeout(() => draw(scene.end + 5, 0), 0);
    };
    const leave = () => { hover = null; dragging = false; };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", upEv);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointercancel", leave);
    return () => {
      cancelAnimationFrame(frame); ro.disconnect(); io.disconnect();
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", upEv);
      el.removeEventListener("pointerleave", leave); el.removeEventListener("pointercancel", leave);
    };
  }, [scene, spread.account, nameOf, onSelect, phone, narrow, run]);

  const others = Math.max(0, total - counted);
  const touch = typeof window !== "undefined" && (window.matchMedia?.("(hover: none)").matches ?? false);
  const inPlay = scene.dots.filter((d) => d.kind === "target").length;
  const shown = scene.dots.filter((d) => d.kind !== "root" && d.kind !== "account" && !own?.has(d.id)).length;
  return (
    <div>
      <div ref={box} className="graph orbit" style={{ height }}>
        <canvas ref={canvas} role="img" aria-label={`${counted} of ${plural(total, "package")} light${counted === 1 ? "s" : ""} up${spread.account ? ` when the account ${spread.account} is taken over` : ""}, ${view === "paths" ? "drawn as chains to" : "around"} ${projectName}.`} />
      </div>
      <p className="hint graph-caption">
        {pick && pick !== ACCOUNT && pick !== ROOT_KEY
          ? <><strong>{nameOf(pick) || bare(pick)}</strong>: its way to {projectName} is lit. <button className="link" onClick={() => onSelect?.(pick)}>Open this package</button></>
          : view === "paths"
            ? !spread.account
              ? counted - inPlay === 0 ? <>{bareList(scene.dots.filter((d) => d.kind === "target").map((d) => nameOf(d.id)))}: no other package loads it, only {projectName}.</> : <>{bareList(scene.dots.filter((d) => d.kind === "target").map((d) => nameOf(d.id)))} and {shown - inPlay < counted - inPlay ? `${shown - inPlay} of the ${plural(counted - inPlay, "package")}` : counted - inPlay === 1 ? "the one package" : counted - inPlay === 2 ? "both packages" : `all ${plural(counted - inPlay, "package")}`} that would load it, and {projectName}{shown < counted ? <>: those on the {chains.length > 1 ? `${chains.length} shortest chains` : "shortest chain"} to {projectName}.</> : "."}</>
              : <>{shown < counted ? <>{shown} of the {plural(counted, "affected package")}, on the {chains.length > 1 ? `${chains.length} shortest chains` : "shortest chain"} from {projectName} to {spread.account ? "the account" : "the compromised package"}.</> : <>{counted === 1 ? "The one affected package" : `All ${plural(counted, "affected package")}`}, from {projectName} to {spread.account ? "the account" : "the compromised package"}.</>}</>
            : <>{spread.account
              ? <>{counted === 1 ? "The one affected package is lit" : `All ${plural(counted, "affected package")} are lit`}</>

              : <>{bareList(scene.dots.filter((d) => d.kind === "target").map((d) => nameOf(d.id)))} (orange){counted - inPlay === 0 ? "; no other package runs it" : <> and the {plural2(counted - inPlay)} that would run it (red)</>}</>}{view === "disc" && others > 0 ? <>, among the {others.toLocaleString("en")} others of {projectName}</> : null}{view === "rings" ? <>. Each ring is one step further from {spread.account ? "the account" : "the poisoned package"}</> : null}. {touch ? "Tap" : "Click"} a dot for its name{view === "disc" ? ", drag to turn" : ""}.</>}
        {" "}<button className="link" onClick={() => setRun((n) => n + 1)}>Play again</button>
      </p>
      <p className="hint graph-legend">
        <span className="legend">
          {spread.account && <><span className="legend-item"><i className="dot violet" /> the account</span> <span className="legend-item"><i className="dash" aria-hidden="true">┄</i> can publish</span> </>}
          <span className="legend-item"><i className="dot amber" /> {spread.account ? "a package it can publish" : "the poisoned package"}</span> <span className="legend-item"><i className="dot red" /> would run its code</span> <span className="legend-item"><i className="ringed" aria-hidden="true">◎</i> your project</span>{view !== "disc" ? <> <span className="legend-item"><i className="arrow" aria-hidden="true">➤</i> the way the code travels</span>{view === "paths" && scene.dots.length > 4 ? <> <span className="legend-item"><i className="size-pair" aria-hidden="true"><b /><b /></i> bigger: more packages run it</span></> : null}</> : others > 0 ? <> <span className="legend-item">faint dots: not affected</span></> : null}
        </span>
      </p>
      {/* Paths is the picture; the other two drawings stay one tap away for anyone who wants every package at once. */}
      <details className="hint graph-views" open={view !== "paths" || undefined}>
        <summary>Other drawings</summary>
        <span role="group" aria-label="How the graph is drawn">
          {(["paths", "rings", "disc"] as const).map((v) => (
            <button key={v} type="button" className={view === v ? "view on" : "view"} aria-pressed={view === v} disabled={v === "paths" && !chains.length} onClick={() => setView(v)}>{v === "paths" ? "Paths" : v === "rings" ? "Rings: every package" : "Disc: the whole project"}</button>
          ))}
        </span>
      </details>
    </div>
  );
}
