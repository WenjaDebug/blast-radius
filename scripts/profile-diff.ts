// Prints the trust diff query of the example (the web shop before and after
// it added next-auth), its rows and the plan Relate executed (PROFILE).
// Run: npx tsx scripts/profile-diff.ts
import { readFileSync } from "node:fs";
import { DEFAULT_PLATFORM, forPlatform, parseLockfile, productionOnly } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { DIFF_QUERIES, loadDiff } from "../src/core/diff";
import { newRelate } from "../test/relate";

const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir), "utf8");
const graph = (f: string) => productionOnly(forPlatform(parseLockfile(read(f), "acme-webshop"), DEFAULT_PLATFORM));
const maintainers = JSON.parse(read("maintainers.json"));

const g = new GraphDb(newRelate());
loadDiff(g, graph("package-lock.before.json"), graph("package-lock.json"), maintainers, maintainers);

type Plan = { operator: string; actual?: { rows?: number; db_hits?: number }; children?: Plan[] };
const env = JSON.parse(g.raw(`PROFILE ${DIFF_QUERIES.added}`));
if (env.error) throw new Error(env.error);

console.log(DIFF_QUERIES.added.replace(/^ {4}/gm, "").trim());
console.log(`\n${env.rows.length} new accounts. The first three:`);
for (const r of env.rows.slice(0, 3)) console.log(" ", JSON.stringify(r));
console.log("\noperator, rows, db hits");
const walk = (n: Plan, depth: number) => {
  if ((n.actual?.rows ?? 0) || (n.actual?.db_hits ?? 0)) console.log(`${"  ".repeat(depth)}${n.operator}  ${n.actual?.rows ?? 0}  ${n.actual?.db_hits ?? 0}`);
  for (const c of n.children ?? []) walk(c, depth + 1);
};
walk(env.plan.root, 0);
