#!/usr/bin/env node
// A pre-install check for coding agents: before an agent runs
// `npm install <package>` (or `npm i`, `pnpm add`, `yarn add`, `bun add`),
// show which npm accounts the package would add to the project, and stop the
// command when it adds more than you allow.
//
// Wire it as the command hook your agent runs before each shell command. It
// reads the hook's JSON from stdin ({"tool_input": {"command": "..."}}),
// or takes the command as its arguments for a quick try:
//   node hooks/pre-install.mjs npm install mongoose
// Exit 0: allowed (the answer is printed for the agent). Exit 2: blocked
// (the reason goes to stderr, which hook runners pass back to the agent).
//
// Settings, as environment variables:
//   KEYHOLDERS_MAX_NEW_ACCOUNTS  block above this many new accounts (default: never block)
//   KEYHOLDERS_CMD               how to run Keyholders (default: the pinned npx line below)
//   KEYHOLDERS_LOCKFILE          the project's lockfile (default: package-lock.json)
// Only registry names are passed on (an npm: alias is checked as its target).
// A git, URL, tarball or path spec cannot be checked: with a limit set it is
// blocked for the user to decide; without one the hook only says so. Without
// KEYHOLDERS_MAX_NEW_ACCOUNTS the hook is advisory and never blocks.
// Nothing is installed: Keyholders resolves a temporary copy.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const PINNED = "npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/af24f481fd5ebd21fcf8172ef0355db240e5bb28";
const NPM_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~<>=| -]+)?$/i;

// What a shell command would add: registry packages Keyholders can check,
// and specs it cannot (git, URL, tarball, path), which a policy treats as unknown.
export function specsAdded(command) {
  const packages = [];
  const unchecked = [];
  // Quotes dropped so `bash -c "npm i x"` reads like `npm i x`; one simple command at a time.
  for (const part of command.replace(/["'`]/g, " ").split(/&&|\|\||;|\||\n/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    for (let t = 0; t < words.length; t++) {
      const tool = words[t];
      if (!["npm", "pnpm", "yarn", "bun"].includes(tool)) continue;
      let v = t + 1;
      while (v < words.length && words[v].startsWith("-")) v++; // npm --save-dev i x
      const verb = words[v];
      const adds = (tool === "npm" && ["install", "i", "add", "in", "isntall"].includes(verb)) || (tool !== "npm" && verb === "add");
      if (!adds) continue;
      for (const w of words.slice(v + 1)) {
        if (w.startsWith("-")) continue; // flags: -D, --save-exact, ...
        const alias = /^(?:@[^/@]+\/)?[^@]+@npm:(.+)$/.exec(w); // lodash@npm:other-pkg@^1
        const spec = alias ? alias[1] : w;
        if (NPM_NAME.test(spec)) packages.push(spec);
        else unchecked.push(w);
      }
      break;
    }
  }
  return { packages: [...new Set(packages)], unchecked: [...new Set(unchecked)] };
}

export const packagesAdded = (command) => specsAdded(command).packages;

function commandFromInput() {
  if (process.argv.length > 2) return process.argv.slice(2).join(" ");
  try {
    const input = JSON.parse(readFileSync(0, "utf8") || "{}");
    return String(input?.tool_input?.command ?? input?.command ?? "");
  } catch {
    return "";
  }
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop());
if (isMain) {
  const { packages, unchecked } = specsAdded(commandFromInput());
  const lockfile = process.env.KEYHOLDERS_LOCKFILE || "package-lock.json";
  if ((!packages.length && !unchecked.length) || !existsSync(lockfile)) process.exit(0);
  if (unchecked.length) {
    const msg = `Keyholders cannot check ${unchecked.join(", ")}: not a registry package (git, URL, tarball or path), so it cannot say who can publish it.`;
    if (process.env.KEYHOLDERS_MAX_NEW_ACCOUNTS) { process.stderr.write(`${msg} Ask the user before installing it.\n`); process.exit(2); }
    process.stdout.write(`${msg}\n`);
    if (!packages.length) process.exit(0);
  }
  const max = process.env.KEYHOLDERS_MAX_NEW_ACCOUNTS;
  const cmd = (process.env.KEYHOLDERS_CMD || PINNED).split(" ");
  const args = [...cmd.slice(1), lockfile, ...packages.flatMap((p) => ["--add", p]), "--no-store", ...(max ? ["--max-new-accounts", max] : [])];
  const run = spawnSync(cmd[0], args, { encoding: "utf8", timeout: 180_000 });
  const report = (run.stdout || "").trim();
  if (run.status === 1 && max) {
    process.stderr.write(`Keyholders blocked this install: ${packages.join(", ")} would add more than ${max} npm accounts that can publish code this project runs.\n${report}\nAsk the user before installing it.\n`);
    process.exit(2);
  }
  // Allowed, or Keyholders could not answer (offline, no npm): never block on that.
  if (report) process.stdout.write(`Keyholders, before installing ${packages.join(", ")}:\n${report}\n`);
  process.exit(0);
}
