import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// The lockfile npm would write for `npm install <specs>`, without installing
// anything: a copy of the project in a temporary folder, lockfile only, no
// install scripts.
// A registry package name with an optional version or tag, nothing else: no
// options, paths, URLs or git specs reach npm from here.
const SPEC = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@[A-Za-z0-9.^~<>=|*+ -]+)?$/;

export function lockfileAfterAdding(lockfile: string, specs: string[]): string {
  return lockfileAfterChange(lockfile, { add: specs, remove: [] });
}

// The same for a replacement: `npm uninstall <remove>` first (lockfile only),
// then `npm install <add>`. An empty add means "use what Node has built in".
export function lockfileAfterChange(lockfile: string, change: { add: string[]; remove: string[] }): string {
  const specs = change.add;
  const bad = [...specs, ...change.remove].find((s) => !SPEC.test(s));
  if (bad) throw new Error(`not an npm package name: ${bad}`);
  const dir = dirname(resolve(lockfile));
  if (!existsSync(join(dir, "package.json"))) throw new Error(`--add needs the package.json next to ${lockfile}`);
  const tmp = mkdtempSync(join(tmpdir(), "keyholders-add-"));
  try {
    copyFileSync(join(dir, "package.json"), join(tmp, "package.json"));
    copyFileSync(resolve(lockfile), join(tmp, "package-lock.json"));
    if (existsSync(join(dir, ".npmrc"))) copyFileSync(join(dir, ".npmrc"), join(tmp, ".npmrc"));
    const run = (verb: string, names: string[], extra: string[]) =>
      execFileSync("npm", [verb, ...names, "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund", ...extra], { cwd: tmp, stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
    const npm = (extra: string[]) => {
      if (change.remove.length) run("uninstall", change.remove, extra);
      if (specs.length) run("install", specs, extra);
    };
    const what = [...change.remove.map((r) => `-${r}`), ...specs].join(" ");
    try {
      npm([]);
    } catch (first) {
      // Many real projects only install with peer-dependency conflicts
      // ignored (their own lockfile was made that way); try that once.
      if (!/ERESOLVE/.test(stderrOf(first))) throw new Error(`npm could not resolve ${what}: ${npmReason(first)}`);
      process.stderr.write("npm reported a peer-dependency conflict (ERESOLVE); resolving again with --legacy-peer-deps.\n");
      try {
        npm(["--legacy-peer-deps"]);
      } catch (second) {
        throw new Error(`npm could not resolve ${what}, even with --legacy-peer-deps: ${npmReason(second)}`);
      }
    }
    return readFileSync(join(tmp, "package-lock.json"), "utf8");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const stderrOf = (e: unknown) => String((e as { stderr?: string }).stderr ?? (e as Error).message ?? "");

// npm's own explanation, without its log paths (they name the home folder).
function npmReason(e: unknown): string {
  const lines = stderrOf(e).split("\n").map((l) => l.replace(/^npm (error|ERR!)\s*/, "").trim()).filter(Boolean);
  const useful = lines.filter((l) => !/(\/|\\)(\.npm|_logs|_cacache)|complete log|A complete log|^For a full report|^Fix the upstream|^this command with --force|^to accept an incorrect/i.test(l));
  return useful.slice(0, 4).join("; ") || "unknown npm error";
}
