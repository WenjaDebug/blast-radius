// Snapshots the real projects for the page: public/examples/<id>/ gets the
// lockfile at the pinned commit, npm's write-access lists (maintainers.json),
// how each installed version was published (releases.json) and snapshot.json
// with the repository, commit and date.
//   npx tsx scripts/snapshot-projects.ts
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PROJECTS } from "../src/data/projects";
import { collectManifests } from "../src/core/yarn";

const only = process.argv[2];
for (const p of PROJECTS.filter((x) => !only || x.id === only)) {
  const dir = new URL(`../public/examples/${p.id}/`, import.meta.url);
  mkdirSync(dir, { recursive: true });
  const res = await fetch(`https://raw.githubusercontent.com/${p.repo}/${p.sha}/${p.lockfile}`);
  if (!res.ok) throw new Error(`${p.repo}: HTTP ${res.status}`);
  const text = await res.text();
  writeFileSync(new URL(p.lockfile, dir), text);
  if (p.lockfile === "yarn.lock") {
    const manifests = await collectManifests(text, async (f) => {
      const r = await fetch(`https://raw.githubusercontent.com/${p.repo}/${p.sha}/${f}`);
      return r.ok ? r.text() : undefined;
    });
    writeFileSync(new URL("manifests.json", dir), JSON.stringify(manifests) + "\n");
  }
  for (const script of ["snapshot-example.ts", "snapshot-releases.ts"]) {
    execFileSync("npx", ["tsx", new URL(script, import.meta.url).pathname, p.id], { stdio: "inherit" });
  }
  const snap = JSON.parse(readFileSync(new URL("snapshot.json", dir), "utf8"));
  writeFileSync(new URL("snapshot.json", dir), JSON.stringify({ ...snap, repo: p.repo, commit: p.sha }, null, 1) + "\n");
  console.log(p.id, "done");
}
