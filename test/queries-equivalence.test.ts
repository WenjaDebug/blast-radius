// The ranking queries were rewritten for speed (on Kibana's production graph,
// rankPeople took 26 s and trustByDirect 6 s). The
// versions they replaced are kept here as the reference: same graph, same rows.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GraphDb, QUERIES } from "../src/core/graphdb";
import { forPlatform, parseLockfile, productionOnly, ROOT_KEY, type DependencyGraph } from "../src/core/lockfile";
import { newRelate } from "./relate";

const REFERENCE = {
  rankPackages: `
    MATCH (t:Package) WHERE t.key <> '${ROOT_KEY}' AND NOT coalesce(t.workspace, false)
    CALL (t) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t)
      WHERE x <> t AND x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(DISTINCT x) AS dependents
    }
    RETURN t.key AS key, t.name AS name, dependents
    ORDER BY dependents DESC, key
    LIMIT $limit`,
  singlePublisher: `
    MATCH (k:Package)<-[:MAINTAINS]-(p:Person)
    WITH k, collect(p.name) AS accounts
    WHERE size(accounts) = 1
    CALL (k) {
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(k)
      WHERE x <> k AND x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(DISTINCT x) AS dependents
    }
    RETURN k.key AS key, k.name AS name, accounts[0] AS account, dependents
    ORDER BY dependents DESC, key
    LIMIT $limit`,
  rankPeople: `
    MATCH (pkg:Package) WHERE pkg.key <> '${ROOT_KEY}' AND NOT coalesce(pkg.workspace, false)
    WITH count(pkg) AS total
    MATCH (m:Person)
    CALL (m) {
      MATCH (m)-[:MAINTAINS]->(k:Package)
      MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
      WHERE x.key <> '${ROOT_KEY}' AND NOT coalesce(x.workspace, false)
      RETURN count(DISTINCT k) AS packages, count(DISTINCT x) AS reach, collect(DISTINCT x) AS xs
    }
    OPTIONAL CALL (xs) {
      MATCH (e:Package)-[:DEPENDS_ON]->(d:Package) WHERE (e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false) AND d IN xs
      RETURN count(DISTINCT d) AS direct
    }
    RETURN m.name AS person, packages, reach, coalesce(direct, 0) AS direct, toFloat(reach) / total AS share
    ORDER BY reach DESC, person
    LIMIT $limit`,
  trustByDirect: `
    MATCH (e:Package)-[:DEPENDS_ON]->(d:Package) WHERE (e.key = '${ROOT_KEY}' OR coalesce(e.workspace, false)) AND NOT coalesce(d.workspace, false)
    WITH DISTINCT d
    CALL (d) {
      MATCH ANY SHORTEST (d)-[:DEPENDS_ON]->*(k:Package)
      OPTIONAL MATCH (p:Person)-[:MAINTAINS]->(k)
      RETURN count(DISTINCT k) AS packages, collect(DISTINCT p.name) AS accounts
    }
    WITH collect({key: d.key, name: d.name, packages: packages, accounts: accounts}) AS rows
    UNWIND rows AS r
    CALL (r, rows) {
      UNWIND r.accounts AS a
      WITH a WHERE size([o IN rows WHERE a IN o.accounts]) = 1
      RETURN collect(a) AS only
    }
    RETURN r.key AS key, r.name AS name, r.packages AS packages, size(r.accounts) AS accounts, only
    ORDER BY accounts DESC, size(only) DESC, key
    LIMIT $limit`,
};

const sortOnly = (rows: Array<Record<string, unknown>>) => rows.map((r) => (Array.isArray(r.only) ? { ...r, only: [...(r.only as string[])].sort() } : r));

function same(g: DependencyGraph, maintainers: Record<string, { maintainers: string[] }>) {
  const db = new GraphDb(newRelate());
  db.load(g, maintainers);
  for (const name of ["rankPackages", "rankPeople", "trustByDirect", "singlePublisher"] as const) {
    expect(sortOnly(db.run(QUERIES[name], { limit: 100000 })), name).toEqual(sortOnly(db.run(REFERENCE[name], { limit: 100000 })));
  }
  // GraphDb.rankPeople skips accounts that cannot make the top list.
  for (const limit of [1, 3, 10, 100000]) expect(db.rankPeople(limit), `rankPeople(${limit})`).toEqual(db.run(REFERENCE.rankPeople, { limit }));
}

describe("rewritten ranking queries answer exactly as before", () => {
  const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
  const full = forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")));
  const maintainers = JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8"));
  it("on the example, production", () => same(productionOnly(full), maintainers));
  it("on the example, everything", () => same(full, maintainers));

  it("on a random monorepo with cycles and shared accounts", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
    const keys = Array.from({ length: 120 }, (_, i) => `p${i}@1.0.0`);
    const ws = ["ws-a@0.0.0-workspace", "ws-b@0.0.0-workspace"];
    const g: DependencyGraph = {
      projectName: "r",
      packages: [
        { key: ROOT_KEY, name: "r", version: "", license: "", dev: false },
        ...ws.map((key) => ({ key, name: key.split("@")[0], version: "", license: "", dev: false, workspace: true })),
        ...keys.map((key) => ({ key, name: key.split("@")[0], version: "1.0.0", license: "", dev: false })),
      ],
      edges: [
        ...ws.map((w) => [ROOT_KEY, w, "", "workspace"] as DependencyGraph["edges"][number]),
        ...Array.from({ length: 10 }, (_, i) => [i < 5 ? ROOT_KEY : ws[i % 2], keys[i], "^1", "prod"] as DependencyGraph["edges"][number]),
        ...Array.from({ length: 300 }, () => [keys[rnd(120)], keys[rnd(120)], "^1", "prod"] as DependencyGraph["edges"][number]).filter(([a, b]) => a !== b),
      ],
    };
    const m = Object.fromEntries(keys.map((k) => [k, { maintainers: [...new Set([`u${rnd(40)}`, `u${rnd(40)}`])] }]));
    same(g, m);
  });
});
