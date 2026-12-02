// Builds the bundled example: reads examples/<name>/package-lock.json, fetches
// maintainers from npm once, and writes examples/<name>/maintainers.json so the
// demo works offline and without hitting the registry.
//
//   npx tsx scripts/snapshot-example.ts acme-webshop
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseLockfile } from "../src/core/lockfile";
import { fetchMaintainers } from "../src/core/npmMeta";

const name = process.argv[2];
if (!name) throw new Error("usage: snapshot-example.ts <example-folder>");
const dir = new URL(`../public/examples/${name}/`, import.meta.url);
const graph = parseLockfile(readFileSync(new URL(existsSync(new URL("pnpm-lock.yaml", dir)) ? "pnpm-lock.yaml" : "package-lock.json", dir), "utf8"));
let last = 0;
const maintainers = await fetchMaintainers(graph.packages, {
  source: "collaborators", // write access today; not available to browsers (no CORS)
  concurrency: 12,
  onProgress: (p) => {
    if (p.done - last >= 100 || p.done === p.total) {
      last = p.done;
      console.log(`${p.done}/${p.total} (failed ${p.failed})`);
    }
  },
});
const sorted = Object.fromEntries(Object.entries(maintainers).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(new URL("maintainers.json", dir), JSON.stringify(sorted, null, 1) + "\n");
writeFileSync(
  new URL("snapshot.json", dir),
  JSON.stringify({ takenAt: new Date().toISOString().slice(0, 10), source: "npm collaborators with write access" }, null, 1) + "\n",
);
console.log("wrote", Object.keys(sorted).length, "entries");
