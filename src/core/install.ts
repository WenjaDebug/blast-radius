// Code that runs at `npm install`, before your app even starts: packages
// whose lockfile entry says they have an install script (npm's
// hasInstallScript, older pnpm's requiresBuild), the accounts that can publish
// them, and the shortest chain each comes in through. A takeover of one of
// those accounts runs on every machine that installs the project: laptops and
// CI, not only production. npm 12 blocks dependency install scripts unless
// they are approved (`npm approve-scripts <pkg>`); this is the list to review.
import { ROOT_KEY } from "./lockfile";
import type { GraphDb } from "./graphdb";

export const INSTALL_QUERIES = {
  known: `MATCH (k:Package) WHERE k.installScript IS NOT NULL RETURN count(k) > 0 AS known`,
  scripts: `
    MATCH (k:Package {installScript: true}) WHERE NOT coalesce(k.bundled, false)
    OPTIONAL MATCH (m:Person)-[:MAINTAINS]->(k)
    WITH k, collect(m.name) AS accounts
    CALL (k) {
      MATCH p = ANY SHORTEST (:Package {key: '${ROOT_KEY}'})-[:DEPENDS_ON]->+(k)
      RETURN [n IN nodes(p)[1..] | n.name] AS chain
    }
    RETURN k.name AS name, k.version AS version, k.dev AS dev, accounts, chain
    ORDER BY name, version`,
};

export interface InstallScript { name: string; version: string; dev: boolean; accounts: string[]; chain: string[] }
export interface InstallScripts { known: boolean; packages: InstallScript[]; accounts: string[] }

export function installScripts(db: GraphDb): InstallScripts {
  const known = db.run<{ known: boolean }>(INSTALL_QUERIES.known)[0]?.known ?? false;
  if (!known) return { known, packages: [], accounts: [] };
  const packages = db.run<InstallScript>(INSTALL_QUERIES.scripts).map((p) => ({ ...p, accounts: [...p.accounts].sort() }));
  return { known, packages, accounts: [...new Set(packages.flatMap((p) => p.accounts))].sort() };
}
