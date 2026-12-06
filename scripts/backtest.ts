// The backtest of the release guard on real takeovers, and its noise on
// ordinary releases.
//   npx tsx scripts/backtest.ts fetch          refresh data/backtest/logs.json from npm
//   npx tsx scripts/backtest.ts                print the table (offline, from the committed logs)
//   npx tsx scripts/backtest.ts noise <example> [from] [to]
//                                              every release of the example's packages in a period,
//                                              writes data/backtest/noise-<example>.json
import { readFileSync, writeFileSync } from "node:fs";
import { fetchLogs, SIGNAL_TEXT } from "../src/core/history";
import { backtest, backtestSummary, noise, toCompact, type CompactLog } from "../src/core/backtest";
import { TAKEOVERS } from "../src/data/takeovers";

const LOGS = new URL("../data/backtest/logs.json", import.meta.url);
const [cmd, ...rest] = process.argv.slice(2);

if (cmd === "fetch") {
  const names = [...new Set(TAKEOVERS.flatMap((t) => t.releases.map((r) => r.name)))].sort();
  const logs = await fetchLogs(names);
  const out: Record<string, CompactLog> = {};
  for (const name of names) {
    // Keep the history up to the last malicious release of this name: later
    // releases are not what the guard could have known.
    const last = TAKEOVERS.flatMap((t) => t.releases.filter((r) => r.name === name).map((r) => logs[name]?.find((e) => e.v === r.version)?.at ?? `${t.date}T23:59:59.999Z`)).sort().pop()!;
    out[name] = toCompact((logs[name] ?? []).filter((e) => e.at <= last));
  }
  writeFileSync(LOGS, JSON.stringify(out) + "\n");
  console.log(`wrote ${names.length} package histories`);
} else if (cmd === "noise") {
  const [example, from = "2026-01-01T00:00:00.000Z", to = "2026-12-01T00:00:00.000Z"] = rest;
  const maint: Record<string, unknown> = JSON.parse(readFileSync(new URL(`../public/examples/${example}/maintainers.json`, import.meta.url), "utf8"));
  const names = [...new Set(Object.keys(maint).map((k) => k.slice(0, k.lastIndexOf("@"))))];
  const logs = await fetchLogs(names);
  const r = noise(logs, from, to);
  const by: Record<string, number> = {};
  for (const c of r.flagged) for (const s of c.signals) by[s] = (by[s] ?? 0) + 1;
  writeFileSync(new URL(`../data/backtest/noise-${example}.json`, import.meta.url), JSON.stringify({ example, from, to, packages: names.length, releases: r.releases, flagged: r.flagged.length, bySignal: by, list: r.flagged.map((c) => ({ name: c.name, version: c.version, signals: c.signals })) }, null, 1) + "\n");
  console.log(`${example}: ${r.flagged.length} of ${r.releases} releases flagged (${((100 * r.flagged.length) / r.releases).toFixed(1)}%)`, by);
} else {
  const logs: Record<string, CompactLog> = JSON.parse(readFileSync(LOGS, "utf8"));
  const rows = backtest(TAKEOVERS, logs);
  console.log("| Takeover | Date | Malicious releases | Flagged by the guard | Signals |\n|---|---|--:|--:|---|");
  for (const r of rows) {
    const sig = new Map<string, number>();
    for (const c of r.checks) for (const s of c.signals) sig.set(s, (sig.get(s) ?? 0) + 1);
    console.log(`| ${r.title} | ${r.date} | ${r.releases} | ${r.flagged} | ${[...sig].map(([s, k]) => `${s} ${k}`).join(", ") || "none"}${r.missing ? ` (${r.missing} more release${r.missing > 1 ? "s" : ""} with no time on npm left out)` : ""} |`);
  }
  const all = rows.flatMap((r) => r.checks);
  // The page's copy: one line per takeover and the first flagged release's reasons.
  writeFileSync(new URL("../public/examples/backtest.json", import.meta.url), JSON.stringify(backtestSummary(rows), null, 1) + "\n");
  console.log(`\nReleases: ${all.length}, flagged ${all.filter((c) => c.signals.length).length}. Takeovers with at least one flagged release: ${rows.filter((r) => r.flagged).length} of ${rows.length}.`);
  if ([cmd, ...rest].includes("-v")) for (const c of all) console.log(`${c.name}@${c.version} ${c.by ?? "?"} ${c.signals.join(",")} | ${c.reasons.join(" ")}`);
  void SIGNAL_TEXT;
}
