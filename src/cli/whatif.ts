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
  const bad = specs.find((s) => !SPEC.test(s));
  if (bad) throw new Error(`not an npm package name: ${bad}`);
  const dir = dirname(resolve(lockfile));
  if (!existsSync(join(dir, "package.json"))) throw new Error(`--add needs the package.json next to ${lockfile}`);
  const tmp = mkdtempSync(join(tmpdir(), "keyholders-add-"));
  try {
    copyFileSync(join(dir, "package.json"), join(tmp, "package.json"));
    copyFileSync(resolve(lockfile), join(tmp, "package-lock.json"));
    if (existsSync(join(dir, ".npmrc"))) copyFileSync(join(dir, ".npmrc"), join(tmp, ".npmrc"));
    try {
      execFileSync("npm", ["install", ...specs, "--package-lock-only", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: tmp, stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" });
    } catch (e) {
      throw new Error(`npm could not resolve ${specs.join(" ")}: ${String((e as { stderr?: string }).stderr ?? (e as Error).message).trim().split("\n").slice(-3).join(" ")}`);
    }
    return readFileSync(join(tmp, "package-lock.json"), "utf8");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
