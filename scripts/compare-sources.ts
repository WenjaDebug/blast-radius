// How far apart are the two answers to "who can publish this package"?
// The browser can only read the maintainers of each package's latest release;
// the CLI reads npm's exact write-access list (collaborators). This compares
// them name by name on the lockfiles in eval/repos.json plus two more.
//   npx tsx scripts/compare-sources.ts
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly } from "../src/core/lockfile";
import { fetchMaintainers } from "../src/core/npmMeta";

const repos = [
  ...JSON.parse(readFileSync(new URL("../eval/repos.json", import.meta.url), "utf8")),
  { id: "jellyfin-web", repo: "jellyfin/jellyfin-web", sha: "6d967b1e8b1662bcbe03d27c41f391dd3288fcae" },
  { id: "nest", repo: "nestjs/nest", sha: "61580e2bd747fe8af8679443c27d856863701d25" },
] as Array<{ id: string; repo: string; sha: string }>;

const rows: string[] = [];
const totals = { names: 0, same: 0, onlyLatest: 0, onlyCollab: 0 };
for (const r of repos) {
  const res = await fetch(`https://raw.githubusercontent.com/${r.repo}/${r.sha}/package-lock.json`);
  const graph = productionOnly(forPlatform(parseLockfile(await res.text()), DEFAULT_PLATFORM));
  const [latest, collab] = await Promise.all([fetchMaintainers(graph.packages, { source: "latest" }), fetchMaintainers(graph.packages, { source: "collaborators" })]);
  const byName = (m: typeof latest) => new Map(graph.packages.filter((p) => m[p.key]).map((p) => [p.name, new Set(m[p.key].maintainers)]));
  const L = byName(latest), C = byName(collab);
  const names = [...L.keys()].filter((n) => C.has(n));
  let same = 0;
  const accL = new Set<string>(), accC = new Set<string>();
  for (const n of names) {
    const a = L.get(n)!, b = C.get(n)!;
    a.forEach((x) => accL.add(x)); b.forEach((x) => accC.add(x));
    if (a.size === b.size && [...a].every((x) => b.has(x))) same++;
  }
  const onlyL = [...accL].filter((x) => !accC.has(x)).length, onlyC = [...accC].filter((x) => !accL.has(x)).length;
  totals.names += names.length; totals.same += same; totals.onlyLatest += onlyL; totals.onlyCollab += onlyC;
  rows.push(`| ${r.repo} | ${names.length} | ${same} (${Math.round((100 * same) / names.length)}%) | ${accL.size} | ${accC.size} | ${onlyL} | ${onlyC} |`);
  console.log(rows.at(-1));
}
const out = [
  "# Maintainers of the latest release vs. npm's write-access list",
  "",
  `Measured ${new Date().toISOString().slice(0, 10)} with \`npx tsx scripts/compare-sources.ts\` on production packages (Linux x64) of five public lockfiles. The browser can only read \`maintainers\` of \`registry.npmjs.org/<name>/latest\`; the command line reads \`/-/package/<name>/collaborators\`, the exact list of accounts with write access today.`,
  "",
  "| Project | Package names | Same list | Accounts (latest) | Accounts (write access) | Only in latest | Only in write access |",
  "| --- | --: | --: | --: | --: | --: | --: |",
  ...rows,
  `| **All** | ${totals.names} | ${totals.same} (${Math.round((100 * totals.same) / totals.names)}%) | | | ${totals.onlyLatest} | ${totals.onlyCollab} |`,
  "",
  "\"Only in latest\": listed on the latest release but without write access today (removed since). \"Only in write access\": can publish today but not listed on the latest release (added since, or a team or automation account).",
];
writeFileSync(new URL("../docs/maintainer-sources.md", import.meta.url), out.join("\n") + "\n");
