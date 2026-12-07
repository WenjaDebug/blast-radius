// Writes public/examples/<name>/history.json: who released each package of an
// example, first and last, from npm's full package documents (account names
// only). The page reads it; the CLI fetches the same data live.
//   npx tsx scripts/snapshot-history.ts node-red [more names...]
import { readFileSync, writeFileSync } from "node:fs";
import { fetchLogs, historyFromLogs } from "../src/core/history";

const asOf = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
for (const example of process.argv.slice(2)) {
  const dir = new URL(`../public/examples/${example}/`, import.meta.url);
  const maint: Record<string, unknown> = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
  const names = [...new Set(Object.keys(maint).map((k) => k.slice(0, k.lastIndexOf("@"))))].sort();
  const logs = await fetchLogs(names, { onProgress: (d, t) => { if (d % 100 === 0 || d === t) process.stderr.write(`${example}: ${d}/${t}\n`); } });
  const names2 = historyFromLogs(logs, asOf);
  const missing = names.filter((n) => !names2[n]);
  writeFileSync(new URL("history.json", dir), JSON.stringify({ asOf, names: names2 }) + "\n");
  console.log(`${example}: ${Object.keys(names2).length} of ${names.length} names${missing.length ? `, missing: ${missing.slice(0, 10).join(", ")}` : ""}`);
}
