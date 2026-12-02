// Adds how each installed version was published (uploader, trusted
// publishing, provenance) to a bundled example: examples/<name>/releases.json.
// Separate from snapshot-example.ts so the maintainer snapshot stays as it is.
//
//   npx tsx scripts/snapshot-releases.ts acme-webshop
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { forPlatform, parseLockfile } from "../src/core/lockfile";
import { fetchReleases } from "../src/core/npmMeta";

const name = process.argv[2];
if (!name) throw new Error("usage: snapshot-releases.ts <example-folder>");
const dir = new URL(`../public/examples/${name}/`, import.meta.url);
const graph = forPlatform(parseLockfile(readFileSync(new URL(existsSync(new URL("pnpm-lock.yaml", dir)) ? "pnpm-lock.yaml" : "package-lock.json", dir), "utf8")));
let last = 0;
const releases = await fetchReleases(graph.packages, {
  onProgress: (p) => {
    if (p.done - last >= 100 || p.done === p.total) {
      last = p.done;
      console.log(`${p.done}/${p.total} (failed ${p.failed})`);
    }
  },
});
const sorted = Object.fromEntries(Object.entries(releases).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(new URL("releases.json", dir), JSON.stringify(sorted, null, 1) + "\n");
const snap = JSON.parse(readFileSync(new URL("snapshot.json", dir), "utf8"));
snap.releasesTakenAt = new Date().toISOString().slice(0, 10);
writeFileSync(new URL("snapshot.json", dir), JSON.stringify(snap, null, 1) + "\n");
console.log("wrote", Object.keys(sorted).length, "entries");
