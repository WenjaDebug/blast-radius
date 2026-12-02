// Trust diff: what an update changes about who can ship code into the app.
// Both sides are Relate graphs; the accounts, their packages and their reach
// come from Cypher on each side, the set difference from here.
import type { GraphDb } from "./graphdb";

export interface AddedAccount { person: string; packages: string[]; reach: number }
export interface TrustDiff {
  before: { packages: number; people: number };
  after: { packages: number; people: number };
  added: AddedAccount[]; // can publish something after the update and nothing before
  removed: string[];
  newSingle: Array<{ name: string; account: string }>; // newly installed packages only one account can publish
}

const ACCOUNTS = `
  MATCH (m:Person)-[:MAINTAINS]->(k:Package)
  RETURN m.name AS person, collect(DISTINCT k.name) AS packages`;

const SINGLE = `
  MATCH (k:Package)<-[:MAINTAINS]-(p:Person)
  WITH k, collect(p.name) AS accounts
  WHERE size(accounts) = 1
  RETURN k.name AS name, accounts[0] AS account`;

export function trustDiff(before: GraphDb, after: GraphDb): TrustDiff {
  const b = new Map(before.run<{ person: string; packages: string[] }>(ACCOUNTS).map((r) => [r.person, r.packages]));
  const a = new Map(after.run<{ person: string; packages: string[] }>(ACCOUNTS).map((r) => [r.person, r.packages]));
  const reach = new Map(after.rankPeople(100000).map((r) => [r.person, r.reach]));
  const added = [...a.keys()]
    .filter((p) => !b.has(p))
    .map((person) => ({ person, packages: [...a.get(person)!].sort(), reach: reach.get(person) ?? 0 }))
    .sort((x, y) => y.reach - x.reach || x.person.localeCompare(y.person));
  const removed = [...b.keys()].filter((p) => !a.has(p)).sort();
  const hadName = new Set(before.run<{ name: string }>("MATCH (k:Package) RETURN DISTINCT k.name AS name").map((r) => r.name));
  const newSingle = after
    .run<{ name: string; account: string }>(SINGLE)
    .filter((r) => !hadName.has(r.name))
    .sort((x, y) => x.name.localeCompare(y.name));
  return { before: before.stats(), after: after.stats(), added, removed, newSingle };
}
