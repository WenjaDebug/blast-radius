// What a team types depends on its package manager: which lockfile it commits,
// how CI installs from it, where a release-age wait is set, where a version is
// pinned, and how install scripts are allowed. One table, so the policy, the
// CLI and the page give the same advice for the lockfile that was loaded.
// Versions are the first release that has the setting (checked 7 Dec 2026):
//   npm: min-release-age in .npmrc (11.10), approve-scripts (12)
//   pnpm: minimumReleaseAge in pnpm-workspace.yaml, minutes (10.16); allowBuilds (11)
//   Yarn 2+: npmMinimalAgeGate in .yarnrc.yml, minutes (4.10); dependenciesMeta built
//   Bun: [install] minimumReleaseAge in bunfig.toml, seconds (1.3); trustedDependencies
export type Manager = "npm" | "pnpm" | "yarn" | "yarn1" | "bun";

export interface ManagerAdvice {
  name: string; // as people write it
  lockfile: string;
  frozen: string; // install exactly the lockfile, in CI and deploys
  age?: { file: string; text: (days: number) => string; since: string }; // a release-age wait, when the manager has one
  pin: string; // where an exact version of a transitive package is set
  pinBlock: (pins: Record<string, string>) => { file: string; text: string };
  scripts: (pkgs: Array<{ name: string; version: string }>) => string; // allow only these install scripts
}

const json = (o: unknown) => JSON.stringify(o, null, 2);
const uniq = (xs: string[]) => [...new Set(xs)].sort();

export const MANAGERS: Record<Manager, ManagerAdvice> = {
  npm: {
    name: "npm", lockfile: "package-lock.json", frozen: "npm ci",
    age: { file: ".npmrc", since: "npm 11.10 or newer", text: (d) => `# Keyholders: skip versions younger than ${d} days (npm 11.10 or newer)\nmin-release-age=${d}` },
    pin: "an `overrides` entry in package.json",
    pinBlock: (pins) => ({ file: "package.json (overrides)", text: json({ overrides: pins }) }),
    scripts: (pkgs) => `npm approve-scripts ${uniq(pkgs.map((p) => p.name)).join(" ")}   # npm 12 runs no other dependency install script`,
  },
  pnpm: {
    name: "pnpm", lockfile: "pnpm-lock.yaml", frozen: "pnpm install --frozen-lockfile",
    age: { file: "pnpm-workspace.yaml", since: "pnpm 10.16 or newer", text: (d) => `# Keyholders: skip versions younger than ${d} days (pnpm 10.16 or newer; minutes)\nminimumReleaseAge: ${d * 1440}` },
    pin: "an `overrides` entry in pnpm-workspace.yaml",
    pinBlock: (pins) => ({ file: "pnpm-workspace.yaml (overrides)", text: ["overrides:", ...Object.entries(pins).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`)].join("\n") }),
    scripts: (pkgs) => `# pnpm-workspace.yaml (pnpm 11 runs no other dependency install script)\nallowBuilds:\n${uniq(pkgs.map((p) => `${p.name}@${p.version}`)).map((x) => `  ${JSON.stringify(x)}: true`).join("\n")}`,
  },
  yarn: {
    name: "Yarn", lockfile: "yarn.lock", frozen: "yarn install --immutable",
    age: { file: ".yarnrc.yml", since: "Yarn 4.10 or newer", text: (d) => `# Keyholders: skip versions younger than ${d} days (Yarn 4.10 or newer; minutes)\nnpmMinimalAgeGate: ${d * 1440}` },
    pin: "a `resolutions` entry in package.json",
    pinBlock: (pins) => ({ file: "package.json (resolutions)", text: json({ resolutions: pins }) }),
    scripts: (pkgs) => `# .yarnrc.yml: enableScripts: false, then in package.json:\n${json({ dependenciesMeta: Object.fromEntries(uniq(pkgs.map((p) => p.name)).map((x) => [x, { built: true }])) })}`,
  },
  yarn1: {
    name: "Yarn 1", lockfile: "yarn.lock", frozen: "yarn install --frozen-lockfile",
    pin: "a `resolutions` entry in package.json",
    pinBlock: (pins) => ({ file: "package.json (resolutions)", text: json({ resolutions: pins }) }),
    scripts: (pkgs) => `# Yarn 1 runs every install script unless you pass --ignore-scripts; these are the ones that need to run:\n# ${uniq(pkgs.map((p) => p.name)).join(" ")}`,
  },
  bun: {
    name: "Bun", lockfile: "bun.lock", frozen: "bun install --frozen-lockfile",
    age: { file: "bunfig.toml", since: "Bun 1.3 or newer", text: (d) => `# Keyholders: skip versions younger than ${d} days (Bun 1.3 or newer; seconds)\n[install]\nminimumReleaseAge = ${d * 86400}` },
    pin: "an `overrides` entry in package.json",
    pinBlock: (pins) => ({ file: "package.json (overrides)", text: json({ overrides: pins }) }),
    scripts: (pkgs) => `# package.json: Bun runs install scripts only for these\n${json({ trustedDependencies: uniq(pkgs.map((p) => p.name)) })}`,
  },
};

export const advice = (m: Manager | undefined) => MANAGERS[m ?? "npm"];
