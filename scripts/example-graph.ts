// The lockfile of a folder in public/examples/: package-lock.json,
// pnpm-lock.yaml or yarn.lock (with manifests.json, the package.json files a
// yarn.lock needs, by folder).
import { existsSync, readFileSync } from "node:fs";
import { parseLockfile, type DependencyGraph } from "../src/core/lockfile";

export function exampleGraph(dir: URL): DependencyGraph {
  const file = ["pnpm-lock.yaml", "yarn.lock", "package-lock.json"].find((f) => existsSync(new URL(f, dir))) ?? "package-lock.json";
  const manifests = existsSync(new URL("manifests.json", dir)) ? JSON.parse(readFileSync(new URL("manifests.json", dir), "utf8")) : undefined;
  return parseLockfile(readFileSync(new URL(file, dir), "utf8"), undefined, manifests);
}
