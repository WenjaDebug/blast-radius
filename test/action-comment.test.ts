import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript module, shipped as is with the action
import { code, formatComment, logLines, readMax } from "../action/comment.mjs";

const diff = (added: unknown[], extra: Record<string, unknown> = {}) => ({
  before: { people: 10, packages: 50 }, after: { people: 10 + added.length, packages: 52 },
  added, removed: [], newSingle: [], ...extra,
});

describe("action comment", () => {
  it("keeps hostile names from shaping the comment", () => {
    const evil = {
      person: "x](https://evil.example)<img src=x onerror=alert(1)>\n::error::boom",
      packages: ["@octocat/pkg", "a|b`c"],
      chain: ["left-pad", "@team/mention **bold**"],
      reach: 3,
    };
    const { body } = formatComment({ diff: diff([evil], { removed: ["@everyone"] }), scope: "prod", lockfile: "package-lock.json", base: "main\n::warning::x", max: undefined });
    // Every name sits in a code span: no mention, no HTML, no link to elsewhere.
    expect(body).not.toMatch(/(^|[^`/])@octocat/);
    expect(body).not.toMatch(/(^|[^`])@everyone/);
    // An account name npm would not accept gets no link, and its text stays literal.
    expect(body).toContain("| `x](https://evil.example)<img src=x onerror=alert(1)> ::error::boom` |");
    expect(body).toContain("[`@octocat/pkg`](https://www.npmjs.com/package/@octocat/pkg)");
    // No line of the comment or the log can start a workflow command.
    for (const line of [...body.split("\n"), ...logLines(diff([evil]))]) expect(line.startsWith("::")).toBe(false);
    // Each table row is one line with four cells.
    const row = body.split("\n").find((l) => l.includes("left-pad"))!;
    expect(row.split(/(?<!\\)\|/).length).toBe(6);
  });

  it("fences backticks inside a name", () => {
    expect(code("a`b")).toBe("``a`b``");
    expect(code("`x")).toBe("`` `x ``");
  });

  it("groups a team on one package into a row and caps long lists", () => {
    const team = ["a", "b"].map((person) => ({ person, packages: ["p"], chain: ["p"], reach: 1 }));
    const many = Array.from({ length: 40 }, (_, i) => ({ person: `u${i}`, packages: [`p${i}`], chain: [`p${i}`], reach: 1 }));
    const one = formatComment({ diff: diff(team), scope: "prod", lockfile: "l", base: "main", max: 1 });
    expect(one.body).toContain("[`a`](https://www.npmjs.com/~a), [`b`](https://www.npmjs.com/~b)");
    expect(one.over).toBe(true);
    const big = formatComment({ diff: diff(many, { removed: many.map((m) => m.person) }), scope: "all", lockfile: "l", base: "main", max: 100 });
    expect(big.body).toContain("And 25 more rows");
    expect(big.body).toContain("and 10 more.");
    expect(big.over).toBe(false);
  });

  it("reads the limit strictly", () => {
    expect(readMax("")).toEqual({ max: undefined });
    expect(readMax(undefined)).toEqual({ max: undefined });
    expect(readMax("3")).toEqual({ max: 3 });
    expect(readMax("0")).toEqual({ max: 0 });
    expect(readMax("three").warning).toMatch(/whole number/);
    expect(readMax("-1").max).toBeUndefined();
  });
  it("shows the release guard with fixed wording and fails above the flag limit", () => {
    const guard = { checked: 41, flagged: [
      { name: "string_decoder", version: "1.4.0", by: "evil\n::error::x", signals: ["key-woke", "dormant", "<script>"], reach: 18 },
    ] };
    const { body, over } = formatComment({ diff: diff([]), scope: "prod", lockfile: "l", base: "main", max: undefined, guard, maxFlagged: 0 });
    expect(body).toContain("Release guard: 1 of 41 new versions released in an unusual way");
    expect(body).toContain("account back after two years or more; first release after two years or more | 18 |");
    expect(body).not.toContain("<script>");
    for (const line of body.split("\n")) expect(line.startsWith("::")).toBe(false);
    expect(over).toBe(true);
    const calm = formatComment({ diff: diff([]), scope: "prod", lockfile: "l", base: "main", max: undefined, guard: { checked: 3, flagged: [] } });
    expect(calm.body).toContain("all 3 new versions were released the way their packages usually are");
    expect(calm.over).toBe(false);
    // A flag on a version that has been on npm for a week: one line, and it does not fail the check.
    const old = formatComment({ diff: diff([]), scope: "prod", lockfile: "l", base: "main", max: undefined, maxFlagged: 0,
      guard: { checked: 5, flagAge: 7, flagged: [{ name: "x", version: "1.0.0", signals: ["dormant"], recent: false }] } });
    expect(old.body).toContain("1 more flag on versions on npm for 7 days or more");
    expect(old.over).toBe(false);
  });
});
