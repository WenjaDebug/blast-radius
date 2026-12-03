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
// Only registry names are passed on; a command with a path, URL or git spec
// is left alone. Nothing is installed: Keyholders resolves a temporary copy.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const PINNED = "npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ac6e6243e36ddcb8c8b6d5e8db7e2b49b0e199f5";
const NPM_NAME = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~<>=| -]+)?$/i;

// The packages a shell command would add, or [] when it adds none.
export function packagesAdded(command) {
  const out = [];
  // Each simple command of a line such as `cd web && npm i -E zod`.
  for (const part of command.split(/&&|\|\||;|\|/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^[A-Z_]+=/.test(words[0])) words.shift(); // FOO=1 npm i x
    const [tool, verb, ...rest] = words;
    const adds =
      (tool === "npm" && ["install", "i", "add", "in", "isntall"].includes(verb)) ||
      (["pnpm", "yarn", "bun"].includes(tool) && verb === "add");
    if (!adds) continue;
    for (const w of rest) {
      if (w.startsWith("-")) continue; // flags: -D, --save-exact, ...
      if (NPM_NAME.test(w)) out.push(w);
    }
  }
  return [...new Set(out)];
}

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
  const packages = packagesAdded(commandFromInput());
  const lockfile = process.env.KEYHOLDERS_LOCKFILE || "package-lock.json";
  if (!packages.length || !existsSync(lockfile)) process.exit(0);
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
