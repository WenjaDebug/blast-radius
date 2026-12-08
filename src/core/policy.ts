// A policy the team can commit, generated from the graph: which direct
// dependencies get updated more slowly, which install scripts may run, and
// the CI rule for new accounts. Dropping a dependency is rarely the first
// thing a team can do; waiting longer for releases that a wide-reaching or a
// lone account can publish, and refusing new accounts without a review, is.
//
// "Slow lane": the direct dependencies that bring in code from one of the
// accounts with the widest reach in this project, or whose own package one
// account alone can publish. Their updates wait 7 days instead of 3, which
// covers every 2025-2026 npm takeover replayed on the page (each malicious
// release was pulled within hours to two days).
import { FIX_QUERIES, FIX_QUERIES_SCOPED } from "./fixes";
import type { GraphDb } from "./graphdb";
import { installScripts } from "./install";
import type { Unattended } from "./keys";
import { advice, type Manager } from "./manager";

export interface SlowLane { name: string; wide: string[]; lone?: string }
export interface Policy {
  wide: string[];
  slow: SlowLane[];
  direct: number;
  scripts: string[];
  days: { all: number; slow: number };
  // Packages nobody released in two years whose every key is asleep (needs the
  // release history): pinned, so a woken key's next release only comes in by a
  // deliberate change. Names installed in more than one version, and direct dependencies, are not pinned here.
  frozen: Array<{ name: string; version: string; accounts: string[] }>;
  manager: Manager;
  // age: the release-age wait in the package manager's own config, when it has one;
  // pins: the exact versions of `frozen`, where this package manager takes them.
  files: { renovate: string; age?: { file: string; text: string }; ci: string; pins?: { file: string; text: string }; scripts?: string };
}

const OWNERS = `
  MATCH (d:Package) WHERE d.key IN $keys
  OPTIONAL MATCH (o:Person)-[:MAINTAINS]->(d)
  RETURN d.key AS key, collect(o.name) AS owners`;

export function policy(db: GraphDb, { prod = false, cli = "keyholders", wideCount = 5, days = { all: 3, slow: 7 }, unattended = [], manager = "npm" }: { prod?: boolean; cli?: string; wideCount?: number; days?: { all: number; slow: number }; unattended?: Unattended[]; manager?: Manager } = {}): Policy {
  const pm = advice(manager);
  const q = prod ? FIX_QUERIES : FIX_QUERIES_SCOPED;
  const rows = db.run<{ key: string; name: string; accounts: string[] }>(q.reach, { prod });
  const wide = db.rankPeople(wideCount).filter((p) => p.reach > 1).map((p) => p.person);
  const owners = new Map(db.run<{ key: string; owners: string[] }>(OWNERS, { keys: rows.map((r) => r.key) }).map((r) => [r.key, r.owners]));
  const byName = new Map<string, SlowLane>();
  for (const r of rows) {
    const hit = wide.filter((w) => r.accounts.includes(w));
    const own = owners.get(r.key) ?? [];
    const lone = own.length === 1 ? own[0] : undefined;
    if (!hit.length && !lone) continue;
    const cur = byName.get(r.name) ?? { name: r.name, wide: [] };
    cur.wide = [...new Set([...cur.wide, ...hit])];
    if (lone) cur.lone = lone;
    byName.set(r.name, cur);
  }
  const slow = [...byName.values()].sort((a, b) => b.wide.length - a.wide.length || a.name.localeCompare(b.name));
  const withScripts = installScripts(db).packages;
  const scripts = [...new Set(withScripts.map((p) => p.name))].sort();
  const versions = new Map<string, Set<string>>();
  for (const u of unattended) versions.set(u.name, (versions.get(u.name) ?? new Set()).add(u.version));
  // A direct dependency is pinned in package.json's own dependencies, not in overrides.
  const directNames = new Set(rows.map((r) => r.name));
  const frozen = unattended.filter((u) => versions.get(u.name)!.size === 1 && !directNames.has(u.name))
    .filter((u, i, a) => a.findIndex((x) => x.name === u.name) === i)
    .map((u) => ({ name: u.name, version: u.version, accounts: u.accounts }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const renovate = {
    $schema: "https://docs.renovatebot.com/renovate-schema.json",
    minimumReleaseAge: `${days.all} days`,
    internalChecksFilter: "strict",
    packageRules: slow.length
      ? [{
          description: `Keyholders: these bring in code from the accounts with the widest reach here (${wide.join(", ")}), or one account alone can publish them`,
          matchPackageNames: slow.map((s) => s.name),
          minimumReleaseAge: `${days.slow} days`,
        }]
      : [],
  };
  if (frozen.length) renovate.packageRules.push({
    description: "Keyholders: nobody released these in two years and every account that can is asleep; a new release needs a person's approval",
    matchPackageNames: frozen.map((f) => f.name),
    dependencyDashboardApproval: true,
  } as never);
  // A pinned GitHub tarball (the page) becomes the Action at the same commit; any other command stays a run step.
  const pinned = /github\.com\/([^/]+\/[^/]+)\/tar\.gz\/([0-9a-f]{40})/.exec(cli);
  const ci = (pinned
    ? [
        "# Keyholders: fail a pull request that adds an account",
        "# (its comment needs permissions: pull-requests: write)",
        `- uses: ${pinned[1]}@${pinned[2]}`,
        "  with:",
        `    lockfile: ${pm.lockfile}`,
        "    max-new-accounts: 0",
        "    max-flagged-releases: 0",
      ]
    : [
        "# Keyholders: fail a pull request that adds an account that can publish code you run",
        `- run: npx --yes ${cli} ${pm.lockfile} --diff "git:origin/\${{ github.base_ref }}" --max-new-accounts 0 --max-flagged-releases 0 --no-store`,
      ]).join("\n");
  const pins = frozen.length ? pm.pinBlock(Object.fromEntries(frozen.map((f) => [f.name, f.version]))) : undefined;
  // Run once and commit: which install scripts may run.
  const allow = withScripts.length ? pm.scripts(withScripts) : undefined;
  const age = pm.age ? { file: pm.age.file, text: pm.age.text(days.all) } : undefined;
  return { wide, slow, direct: rows.length, scripts, days, frozen, manager, files: { renovate: JSON.stringify(renovate, null, 2), age, ci, pins, scripts: allow } };
}
