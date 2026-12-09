import { describe, expect, it } from "vitest";
import { count, noun } from "../src/core/plural";
import { formatComment } from "../action/comment.mjs";

describe("counted nouns", () => {
  it("never says 1 packages", () => {
    expect(count(1, "package")).toBe("1 package");
    expect(count(0, "package")).toBe("0 packages");
    expect(count(1234, "account")).toBe("1,234 accounts");
    expect(count(2, "copy", "copies")).toBe("2 copies");
    expect(noun(1, "package runs", "packages run")).toBe("package runs");
  });
  it("the pull request comment agrees with one account and one package", () => {
    const { body } = formatComment({ diff: { added: [], removed: [], newSingle: [], before: { people: 1, packages: 1 }, after: { people: 1, packages: 1 } }, scope: "prod", lockfile: "package-lock.json", base: "main" });
    expect(body).toContain("1 → 1 account, 1 → 1 package");
    expect(body).not.toMatch(/\b1 (accounts|packages)\b/);
  });
});
