// The page's fallback for npm lookups that fail (rate limits, filters):
// public/examples/accounts-pool.json, the `maintainers` of the latest release of every
// package name in the snapshots and in a list of popular open-source apps,
// as of the date it was built. The page asks npm first and uses this only for
// names npm did not answer, and says how many came from it.
//   npx tsx scripts/build-account-pool.ts
import { readdirSync, writeFileSync } from "node:fs";
import { parseLockfile, ROOT_KEY } from "../src/core/lockfile";
import { fetchMaintainers } from "../src/core/npmMeta";
import { exampleGraph } from "./example-graph";

// Popular apps a judge might paste, pinned to the commit the pool was built from.
export const POOL_REPOS: Array<[repo: string, sha: string, lockfile: string]> = [
  ["hoppscotch/hoppscotch", "f690151d3f262c97305f87ddf141c6c39699b21e", "pnpm-lock.yaml"],
  ["bluesky-social/social-app", "09f5d46c600a1d4acb1ca524baf45276d92d5ad7", "pnpm-lock.yaml"],
  ["actualbudget/actual", "9ca0bbbc9d8c69513831f39719e9dc162150534f", "yarn.lock"],
  ["n8n-io/n8n", "3441d02e2bffce94dbe7f02fe583d889d76bbda3", "pnpm-lock.yaml"],
  ["immich-app/immich", "1bcde409f6148efbc3af0134f201050fcc1ff9cb", "pnpm-lock.yaml"],
  ["mastodon/mastodon", "74760b7b6ae6b9ef77cbd6164d33ce0e52b6ab6d", "yarn.lock"],
  ["calcom/cal.com", "ae027bb70e694e2d2c44569f398d6cbcee0389b1", "yarn.lock"],
  ["directus/directus", "d1ce52c68d5d14a1c1ed3000f95e707231de89ab", "pnpm-lock.yaml"],
  ["strapi/strapi", "ad6cbdb61b1aff0ccb3f7a217e766065f6315b90", "yarn.lock"],
  ["TryGhost/Ghost", "805a9df0f8e1aa855bd0c173150627e8b5a973ef", "pnpm-lock.yaml"],
  ["twentyhq/twenty", "e267e46f8d85793ab6e170435afd4b9985247a46", "yarn.lock"],
  ["documenso/documenso", "c1ab97e729916bab8794be59ac16c0e0598ae0a8", "package-lock.json"],
  ["freeCodeCamp/freeCodeCamp", "6c4bd0f2ed6069e66c2d8c6ad83550822e070aec", "pnpm-lock.yaml"],
  ["grafana/grafana", "6dc715570f6c2d261fb8b4d7e77ea0165efe390e", "pnpm-lock.yaml"],
  ["medusajs/medusa", "9383640d39a2e2e6be121913d2b33ba31a5265c1", "yarn.lock"],
  ["payloadcms/payload", "4f3fde05b3dd69da447e9207bdf138413721627f", "pnpm-lock.yaml"],
  ["umami-software/umami", "4ec811d74d063710dc8f1785b629e8f02fe2c92b", "pnpm-lock.yaml"],
];

const names = new Set<string>();
const add = (g: { packages: Array<{ name: string; workspace?: boolean; key: string }> }) => {
  for (const p of g.packages) if (!p.workspace && p.key !== ROOT_KEY && p.name) names.add(p.name);
};
for (const d of readdirSync(new URL("../public/examples/", import.meta.url), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) add(exampleGraph(new URL(`../public/examples/${d}/`, import.meta.url)));
for (const [repo, sha, file] of POOL_REPOS) {
  const res = await fetch(`https://raw.githubusercontent.com/${repo}/${sha}/${file}`);
  if (!res.ok) throw new Error(`${repo}: HTTP ${res.status}`);
  const text = await res.text();
  let manifests: Record<string, object> | undefined;
  if (file === "yarn.lock") {
    const root = await fetch(`https://raw.githubusercontent.com/${repo}/${sha}/package.json`);
    manifests = { ".": await root.json() };
  }
  const g = parseLockfile(text, repo.split("/")[1], manifests as never);
  const before = names.size;
  add(g);
  console.log(repo, g.packages.length, "packages,", names.size - before, "new names");
}
const list = [...names].sort();
console.log(list.length, "names; asking npm…");
const got = await fetchMaintainers(list.map((name) => ({ key: `${name}@0.0.0`, name, version: "0.0.0", dev: false })) as never, {
  source: "latest",
  onProgress: (p) => { if (p.done % 500 === 0) console.log(p); },
});
const packages: Record<string, string[]> = {};
for (const [key, v] of Object.entries(got)) packages[key.replace(/@0\.0\.0$/, "")] = v.maintainers;
const missing = list.filter((n) => !packages[n]).length;
writeFileSync(
  new URL("../public/examples/accounts-pool.json", import.meta.url),
  JSON.stringify({ takenAt: new Date().toISOString().slice(0, 10), source: "maintainers of each package's latest release on npm", packages }) + "\n",
);
console.log(Object.keys(packages).length, "written,", missing, "not answered");
