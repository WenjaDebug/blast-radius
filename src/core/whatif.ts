// "What if?": a hypothetical incident for the day of the next attack. The user
// names a package and the malicious version; the replay is the same as for the
// real incidents.
import semver from "semver";
import type { Incident } from "../data/incidents";
import type { PackageNode } from "./lockfile";

// Attackers usually publish the next patch release, which caret and tilde
// ranges accept, so that is the version we suggest.
export function suggestVersion(packages: PackageNode[], name: string): string | null {
  const versions = packages.filter((p) => p.name === name).map((p) => p.version).filter((v) => semver.valid(v));
  if (!versions.length) return null;
  return semver.inc(semver.rsort(versions)[0], "patch");
}

export function whatIfIncident(name: string, version: string): Incident {
  return {
    id: "what-if",
    title: `What if ${name} ${version} were malicious?`,
    date: "",
    summary: `A hypothetical release: someone publishes ${name} ${version} with malware, for example from a hijacked account. This checks which packages in this project would accept it.`,
    window: "hours",
    packages: [{ name, badVersion: version }],
    sources: [],
  };
}
