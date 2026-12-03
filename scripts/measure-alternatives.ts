// Measures the well-known alternatives (src/data/alternatives.ts) for the
// example's direct dependencies with the CLI's --replace (npm resolves the
// lockfile; nothing is installed) and writes
// public/examples/acme-webshop/alternatives.json, which the page shows next to
// the fix plan. Account lists come from npm today, so the counts can differ
// slightly from the snapshot the page uses.
//   npx tsx scripts/measure-alternatives.ts
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { ALTERNATIVES } from "../src/data/alternatives";

const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
const lock = JSON.parse(readFileSync(new URL("package-lock.json", dir), "utf8"));
const direct = Object.keys(lock.packages[""].dependencies ?? {});
const cli = new URL("../src/cli/main.ts", import.meta.url).pathname;
const out: Record<string, { to: string; before: number; after: number; added: number; removed: number; newSingle: string[] }> = {};
for (const name of direct.filter((d) => ALTERNATIVES[d])) {
  const to = ALTERNATIVES[name].to;
  const json = execFileSync("npx", ["tsx", cli, "package-lock.json", "--replace", `${name}=${to}`, "--json"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const d = JSON.parse(json).diff;
  out[name] = { to, before: d.before.people, after: d.after.people, added: d.added.length, removed: d.removed.length, newSingle: d.newSingle.map((x: { name: string }) => x.name) };
  console.log(name, "->", to || "(built in)", out[name]);
}
writeFileSync(new URL("alternatives.json", dir), JSON.stringify({ takenAt: new Date().toISOString().slice(0, 10), scope: "production", replacements: out }, null, 1) + "\n");
