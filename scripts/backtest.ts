// The backtest of the release guard on real takeovers, and its noise on
// ordinary releases. The guard is one Cypher statement (src/core/guard.ts).
//   npx tsx scripts/backtest.ts fetch            refresh data/backtest/logs.json from npm
//   npx tsx scripts/backtest.ts [-v]             the takeovers the signals were designed on (offline)
//   npx tsx scripts/backtest.ts held-out [-v]    the takeovers held out until the guard was fixed (offline)
//   npx tsx scripts/backtest.ts held-out-2 [-v]  the second held-out set, added after the guard was frozen
//   (fetch adds only names that are not in logs.json yet; fetch --all refreshes every one)
//   npx tsx scripts/backtest.ts noise <example> [from] [to]
//                                                every release of the example's packages in a period,
//                                                writes data/backtest/noise-<example>.json
import { readFileSync, writeFileSync } from "node:fs";
import { fetchLogs, type VersionLog } from "../src/core/history";
import { addedDeps, backtest, backtestSummary, noise, toCompact, type BacktestRow, type CompactLog } from "../src/core/backtest";
import { reasons } from "../src/core/guard";
import { HELD_OUT, HELD_OUT_2, TAKEOVERS } from "../src/data/takeovers";
import { openNativeStore } from "../src/cli/relate-node";

const LOGS = new URL("../data/backtest/logs.json", import.meta.url);
const args = process.argv.slice(2);
const cmd = args.find((a) => !a.startsWith("-")) ?? "";
const verbose = args.includes("-v");
const relate = () => openNativeStore(":memory:");

function table(rows: BacktestRow[]) {
  console.log("| Takeover | Date | Malicious releases | Flagged by the guard | Signals |\n|---|---|--:|--:|---|");
  for (const r of rows) {
    const sig = new Map<string, number>();
    for (const f of r.flags) for (const s of f.signals) sig.set(s, (sig.get(s) ?? 0) + 1);
    console.log(`| ${r.title} | ${r.date} | ${r.releases} | ${r.flagged} | ${[...sig].map(([s, k]) => `${s} ${k}`).join(", ") || "none"}${r.missing ? ` (${r.missing} more release${r.missing > 1 ? "s" : ""} with no time on npm left out)` : ""} |`);
  }
  const all = rows.flatMap((r) => r.flags);
  console.log(`\nReleases: ${all.length}, flagged ${all.filter((f) => f.signals.length).length}. Takeovers with at least one flagged release: ${rows.filter((r) => r.flagged).length} of ${rows.length}.`);
  if (verbose) for (const f of all) console.log(`${f.name}@${f.version} ${f.by ?? "?"} ${f.signals.join(",")} | ${reasons(f).join(" ")}`);
}

// When each dependency package was created, for young-dependency.
async function created(names: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const logs = await fetchLogs(names);
  for (const [n, l] of Object.entries(logs)) if (l.length) out[n] = l[0].at;
  return out;
}
async function youngOf(logs: Record<string, VersionLog>, from: string, to: string): Promise<Record<string, string>> {
  const adds: Array<[string, string, string]> = []; // key, dep, release time
  for (const [name, log] of Object.entries(logs)) {
    for (const e of log) {
      if (e.at < from || e.at >= to || e.v.includes("-")) continue;
      for (const d of addedDeps(log, e.v)) adds.push([`${name}@${e.v}`, d, e.at]);
    }
  }
  const born = await created([...new Set(adds.map(([, d]) => d))]);
  const out: Record<string, string> = {};
  for (const [key, d, at] of adds) {
    const b = born[d];
    if (b && Date.parse(at) - Date.parse(b) < 30 * 86_400_000) out[key] = d;
  }
  return out;
}

if (cmd === "fetch") {
  const all = [...TAKEOVERS, ...HELD_OUT, ...HELD_OUT_2];
  const out: Record<string, CompactLog> = args.includes("--all") ? {} : JSON.parse(readFileSync(LOGS, "utf8"));
  const names = [...new Set(all.flatMap((t) => t.releases.map((r) => r.name)))].filter((n) => !out[n]).sort();
  const logs = await fetchLogs(names);
  for (const name of names) {
    // Keep the history up to the last malicious release of this name: later
    // releases are not what the guard could have known.
    const last = all.flatMap((t) => t.releases.filter((r) => r.name === name).map((r) => logs[name]?.find((e) => e.v === r.version)?.at ?? `${t.date}T23:59:59.999Z`)).sort().pop()!;
    out[name] = toCompact((logs[name] ?? []).filter((e) => e.at <= last));
  }
  writeFileSync(LOGS, JSON.stringify(out) + "\n");
  console.log(`added ${names.length} package histories`);
} else if (cmd === "noise") {
  const [, example, from = "2026-01-01T00:00:00.000Z", to = "2026-12-01T00:00:00.000Z"] = args.filter((a) => !a.startsWith("-"));
  const maint: Record<string, unknown> = JSON.parse(readFileSync(new URL(`../public/examples/${example}/maintainers.json`, import.meta.url), "utf8"));
  const names = [...new Set(Object.keys(maint).map((k) => k.slice(0, k.lastIndexOf("@"))))];
  const logs = await fetchLogs(names);
  const r = noise(logs, from, to, relate, await youngOf(logs, from, to));
  const by: Record<string, number> = {};
  for (const f of r.flagged) for (const s of f.signals) by[s] = (by[s] ?? 0) + 1;
  writeFileSync(new URL(`../data/backtest/noise-${example}.json`, import.meta.url), JSON.stringify({ example, from, to, packages: names.length, releases: r.releases, flagged: r.flagged.length, bySignal: by, list: r.flagged.map((f) => ({ name: f.name, version: f.version, signals: f.signals })) }, null, 1) + "\n");
  console.log(`${example}: ${r.flagged.length} of ${r.releases} releases flagged (${((100 * r.flagged.length) / r.releases).toFixed(1)}%)`, by);
} else {
  const logs: Record<string, CompactLog> = JSON.parse(readFileSync(LOGS, "utf8"));
  const sets = { "held-out": HELD_OUT, "held-out-2": HELD_OUT_2 } as Record<string, typeof TAKEOVERS>;
  const held = sets[cmd] ? `-${cmd}` : "";
  const rows = backtest(sets[cmd] ?? TAKEOVERS, logs, relate);
  table(rows);
  // The page's copy: one line per takeover and the first flagged release's reasons.
  writeFileSync(new URL(`../public/examples/backtest${held}.json`, import.meta.url), JSON.stringify(backtestSummary(rows), null, 1) + "\n");
}
