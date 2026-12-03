// "Small world, 2026", step 1: the npm packages npm calls high-impact (a
// million or more downloads a week, or 500 or more dependents; the list of
// the npm-high-impact package) and everything their latest releases depend
// on, with the accounts listed on each latest release. One request per name
// (/<name>/latest, a few kilobytes), shared rate gate, answers cached in
// the output file so a run can be resumed.
//   npx tsx scripts/small-world/fetch.ts <high-impact names file> <out.jsonl>
// The names file is one name per line. The output has no e-mail addresses.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { RateGate } from "../../src/core/npmMeta";

const [listFile, out] = process.argv.slice(2);
if (!listFile || !out) throw new Error("usage: fetch.ts <names file> <out.jsonl>");
const top = readFileSync(listFile, "utf8").split("\n").map((s) => s.trim()).filter(Boolean);

export interface Row {
  name: string;
  version?: string;
  deps?: string[];
  maintainers?: string[];
  trusted?: boolean;
  provenance?: boolean;
  installScript?: boolean;
  publishedBy?: string; // the account that uploaded it, when not trusted publishing
  missing?: true;
}

const done = new Map<string, Row>();
if (existsSync(out)) for (const l of readFileSync(out, "utf8").split("\n")) if (l) { const r = JSON.parse(l) as Row; done.set(r.name, r); }
const gate = new RateGate(60_000);
let asked = 0;

async function get(name: string): Promise<Row> {
  for (let attempt = 0; attempt < 6; attempt++) {
    await gate.ready();
    try {
      const res = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2F")}/latest`);
      if (res.status === 429 || res.status >= 500) { gate.hold(res.headers.get("retry-after"), attempt); continue; }
      if (!res.ok) return { name, missing: true };
      const d = (await res.json()) as {
        version: string; dependencies?: Record<string, string>; maintainers?: Array<{ name?: string } | string>;
        scripts?: Record<string, string>; _npmUser?: { name?: string; trustedPublisher?: unknown }; dist?: { attestations?: { provenance?: unknown } };
      };
      const s = d.scripts ?? {};
      const trusted = !!d._npmUser?.trustedPublisher;
      return {
        name,
        version: d.version,
        deps: Object.keys(d.dependencies ?? {}).filter((k) => !/^(file|git|link|workspace):/.test(d.dependencies![k])),
        maintainers: [...new Set((d.maintainers ?? []).map((m) => (typeof m === "string" ? m.replace(/\s*<.*$/, "") : m.name ?? "")).filter(Boolean))],
        trusted,
        provenance: !!d.dist?.attestations?.provenance,
        installScript: !!(s.preinstall || s.install || s.postinstall),
        ...(!trusted && d._npmUser?.name ? { publishedBy: d._npmUser.name } : {}),
      };
    } catch {
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw new Error(`npm did not answer for ${name}`);
}

let queue = [...new Set(top)];
while (queue.length) {
  const todo = queue.filter((n) => !done.has(n));
  console.log(`${todo.length} names to ask (${done.size} known)`);
  for (let i = 0; i < todo.length; i += 8) {
    const rows = await Promise.all(todo.slice(i, i + 8).map(get));
    for (const r of rows) { done.set(r.name, r); appendFileSync(out, JSON.stringify(r) + "\n"); }
    asked += rows.length;
    if (asked % 800 < 8) console.log(`  ${asked} asked, ${done.size} known`);
  }
  queue = [...new Set([...done.values()].flatMap((r) => r.deps ?? []))].filter((n) => !done.has(n));
}
console.log(`done: ${done.size} names, ${[...done.values()].filter((r) => r.missing).length} missing`);
