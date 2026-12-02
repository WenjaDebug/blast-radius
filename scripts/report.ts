// Prints the headline numbers for an example, e.g. for the README and the demo story.
//   npx tsx scripts/report.ts react-express
import { readFileSync } from "node:fs";
import { parseLockfile } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { newRelate } from "../test/relate";

const dir = new URL(`../public/examples/${process.argv[2]}/`, import.meta.url);
const graph = parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8"));
const maint = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
const g = new GraphDb(newRelate());
let t = performance.now(); g.load(graph, maint); console.log("load ms", Math.round(performance.now() - t));
console.log("stats", g.stats());
t = performance.now(); console.log("top packages", g.rankPackages(5), Math.round(performance.now() - t), "ms");
t = performance.now(); const people = g.rankPeople(8); console.log("top people", people, Math.round(performance.now() - t), "ms");
console.log("why picocolors", g.why("picocolors@1.1.1", 2));
console.log("licenses", g.licenses().slice(0, 8));
