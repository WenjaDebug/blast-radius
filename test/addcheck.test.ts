import { describe, expect, it } from "vitest";
import { lockfileAfterAdding } from "../src/cli/whatif";

describe("--add: lockfileAfterAdding", () => {
  it("passes only registry package names to npm", () => {
    for (const bad of ["--registry=http://x", "-g", "../evil", "git+https://example.com/x.git", "file:..", "https://example.com/x.tgz", "a b", "@scope", "x@1;rm"]) {
      expect(() => lockfileAfterAdding("nowhere/package-lock.json", [bad])).toThrow(/not an npm package name/);
    }
  });

  it("needs the package.json next to the lockfile", () => {
    for (const good of ["mongoose", "@scope/name", "zod@3", "left-pad@^1.3.0", "react@next"]) {
      expect(() => lockfileAfterAdding("nowhere/package-lock.json", [good])).toThrow(/needs the package.json/);
    }
  });
});
