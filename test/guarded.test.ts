import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { GuardedQueries } from "../src/cli/guarded";
import { openNativeStore } from "../src/cli/relate-node";

// 25 layers of 3 packages, each linked to all 3 in the next layer: 3^25 chains
// from the top, so an unbounded path query never finishes.
const dir = mkdtempSync(join(tmpdir(), "guarded-"));
const file = join(dir, "g.rl");
const store = openNativeStore(file);
const rows = Array.from({ length: 25 }, (_, l) => [0, 1, 2].map((i) => `p${l}-${i}`)).flat();
store.execute("UNWIND $rows AS k CREATE (:Package {key: k})", JSON.stringify({ rows }));
const edges = [];
for (let l = 0; l < 24; l++) for (const a of [0, 1, 2]) for (const b of [0, 1, 2]) edges.push([`p${l}-${a}`, `p${l + 1}-${b}`]);
store.execute("UNWIND $edges AS e MATCH (a:Package {key: e[0]}), (b:Package {key: e[1]}) CREATE (a)-[:DEPENDS_ON]->(b)", JSON.stringify({ edges }));
store.checkpoint();
const q = new GuardedQueries(file, 2000);
afterAll(() => { q.close(); rmSync(dir, { recursive: true, force: true }); });

describe("read_cypher with a time limit", () => {
  it("answers ordinary queries", async () => {
    expect(await q.run("MATCH (p:Package) RETURN count(p) AS n")).toEqual([{ n: 75 }]);
  });
  it("stops a runaway query and keeps answering", async () => {
    const started = Date.now();
    await expect(q.run("MATCH path = (:Package {key: 'p0-0'})-[:DEPENDS_ON*]->() RETURN count(path)")).rejects.toThrow(/longer than 2 s/);
    expect(Date.now() - started).toBeLessThan(6000);
    expect(await q.run("MATCH (p:Package {key: 'p24-2'}) RETURN p.key AS k")).toEqual([{ k: "p24-2" }]);
  });
  it("refuses writes because the store is opened read-only", async () => {
    await expect(q.run("CREATE (:Package {key: 'x'})")).rejects.toThrow();
  });
});
