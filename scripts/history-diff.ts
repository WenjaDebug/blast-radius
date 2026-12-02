// The trust diff of every lockfile change in a project's git history, to see
// what a CI gate would have done on real updates.
//   npx tsx scripts/history-diff.ts <path to a git clone> [how many changes, default 20]
import { execFileSync } from "node:child_process";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly, type DependencyGraph } from "../src/core/lockfile";
import { fetchMaintainers, type Publishers } from "../src/core/npmMeta";
import { GraphDb } from "../src/core/graphdb";
import { loadDiff, trustDiff } from "../src/core/diff";
import { openNativeStore } from "../src/cli/relate-node";

const [dir, many = "20"] = process.argv.slice(2);
const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 256 << 20 });
const known = new Map<string, Publishers>();
const graphOf = (rev: string): DependencyGraph | null => {
  try { return productionOnly(forPlatform(parseLockfile(git("show", `${rev}:package-lock.json`)), DEFAULT_PLATFORM)); } catch { return null; }
};
const maintainers = (g: DependencyGraph) => fetchMaintainers(g.packages, { source: "collaborators", cache: { get: (k) => known.get(k), set: (k, v) => void known.set(k, v) } });

for (const line of git("log", "--first-parent", "--format=%h %ad %s", "--date=short", "-n", many, "--", "package-lock.json").trim().split("\n")) {
  const [commit, date, ...subject] = line.split(" ");
  const after = graphOf(commit), before = graphOf(`${commit}^`);
  if (!after || !before) continue;
  const both = new GraphDb(openNativeStore(":memory:"));
  loadDiff(both, before, after, await maintainers(before), await maintainers(after));
  const d = trustDiff(both);
  console.log(JSON.stringify({
    commit, date, subject: subject.join(" "),
    packages: [d.before.packages, d.after.packages], accounts: [d.before.people, d.after.people],
    added: d.added.map((a) => ({ person: a.person, reach: a.reach, chain: a.chain })), removed: d.removed.length, newSingle: d.newSingle.map((s) => s.name),
  }));
}
