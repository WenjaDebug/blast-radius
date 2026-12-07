// The release guard on a project's real lockfile history: for each of the
// last N commits that changed package-lock.json, every version the commit
// brought in (production and dev) is checked against its package's history
// before that version was released. How often would a team see a flag?
//   npx tsx scripts/guard-history.ts <path to a git clone> [how many changes, default 30] [name]
// Writes data/backtest/prs-<name, default the folder name>.json.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { DEFAULT_PLATFORM, forPlatform, onRegistry, parseLockfile, type DependencyGraph } from "../src/core/lockfile";
import type { VersionLog } from "../src/core/history";
import { GraphDb } from "../src/core/graphdb";
import { guardUpdate, reasons } from "../src/core/guard";
import { openNativeStore } from "../src/cli/relate-node";

const [dir, many = "30", name = basename(dir)] = process.argv.slice(2);
const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 512 << 20 });
const graphOf = (rev: string): DependencyGraph | null => {
  try { return forPlatform(parseLockfile(git("show", `${rev}:package-lock.json`)), DEFAULT_PLATFORM); } catch { return null; }
};
const logs: Record<string, VersionLog> = {};

const out: Array<{ commit: string; date: string; subject: string; newVersions: number; flagged: Array<{ release: string; signals: string[]; reasons: string[]; ageDays: number }> }> = [];
for (const line of git("log", "--first-parent", "--format=%h %ad %s", "--date=short", "-n", many, "--", "package-lock.json").trim().split("\n")) {
  const [commit, date, ...subject] = line.split(" ");
  const when = Date.parse(git("show", "-s", "--format=%cI", commit).trim());
  const after = graphOf(commit), before = graphOf(`${commit}^`);
  if (!after || !before) continue;
  const had = new Set(before.packages.map((p) => p.key));
  const fresh = after.packages.filter((p) => !had.has(p.key) && onRegistry(p) && p.version && !p.workspace);
  const g = new GraphDb(openNativeStore(":memory:"));
  const { flagged: flags } = await guardUpdate(g, after, fresh, logs);
  out.push({ commit, date, subject: subject.join(" "), newVersions: fresh.length, flagged: flags.map((f) => ({ release: `${f.name}@${f.version}`, signals: f.signals, reasons: reasons(f), ageDays: f.at ? Math.floor((when - Date.parse(f.at)) / 86_400_000) : -1 })) });
  console.log(`${commit} ${date} ${fresh.length} new versions, ${flags.length} flagged ${flags.map((f) => `${f.name}@${f.version} [${f.signals.join(",")}]`).join("; ")}`);
}
const prs = out.filter((o) => o.newVersions > 0);
console.log(`\n${prs.length} lockfile changes with new versions; ${prs.filter((o) => o.flagged.length).length} with at least one flag; ${prs.reduce((s, o) => s + o.flagged.length, 0)} flags on ${prs.reduce((s, o) => s + o.newVersions, 0)} new versions.`);
// Attacks are live for hours to days; a flag on a release that has been on
// npm for a week is about history, not about a live attack.
const fresh7 = (o: (typeof out)[number]) => o.flagged.filter((f) => f.ageDays >= 0 && f.ageDays < 7);
console.log(`On releases less than 7 days old at the time of the change: ${prs.filter((o) => fresh7(o).length).length} changes with a flag, ${prs.reduce((s, o) => s + fresh7(o).length, 0)} flags.`);
writeFileSync(new URL(`../data/backtest/prs-${name}.json`, import.meta.url), JSON.stringify(out, null, 1) + "\n");
