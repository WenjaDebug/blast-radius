// Writes a bundled example (resolved for linux x64, like the app) as a single-file Relate store that judges can open
// with the relate CLI or any Relate client:
//
//   npx tsx scripts/build-store.ts acme-webshop
//   relate --database stores/acme-webshop.rl --read-only "MATCH (p:Package) RETURN count(p)"
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { forPlatform, parseLockfile } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { addHistory } from "../src/core/keys";

const name = process.argv[2];
if (!name) throw new Error("usage: build-store.ts <example-folder>");
const dir = new URL(`../public/examples/${name}/`, import.meta.url);
const graph = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
const maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
const releasesFile = new URL("releases.json", dir);
const releases = existsSync(releasesFile) ? JSON.parse(readFileSync(releasesFile, "utf8")) : {};

const outDir = new URL("../stores/", import.meta.url);
mkdirSync(outDir, { recursive: true });
const file = new URL(`${graph.projectName}.rl`, outDir).pathname;
for (const f of [file, file + "-wal", file + ".lock"]) if (existsSync(f)) rmSync(f);

const store = openNativeStore(file);
const g = new GraphDb(store);
g.load(graph, maintainers);
g.addReleases(releases);
// The release history (sleeping keys): RELEASED edges and Person.keyState.
const historyFile = new URL("history.json", dir);
if (existsSync(historyFile)) addHistory(g, JSON.parse(readFileSync(historyFile, "utf8")));
store.checkpoint();
console.log("wrote", file, g.stats());
