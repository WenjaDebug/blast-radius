import { describe, expect, it } from "vitest";
import { fetchRepoLockfile, parseRepoInput, RepoError } from "../src/core/github";

describe("parseRepoInput", () => {
  it("reads the usual ways to name a repository", () => {
    for (const s of ["louislam/uptime-kuma", "github.com/louislam/uptime-kuma", "https://github.com/louislam/uptime-kuma", "https://github.com/louislam/uptime-kuma.git", " https://www.github.com/louislam/uptime-kuma/ ", "https://github.com/louislam/uptime-kuma?tab=readme"]) {
      expect(parseRepoInput(s)).toEqual({ owner: "louislam", repo: "uptime-kuma", ref: "HEAD", dir: "" });
    }
  });

  it("reads a folder, a file and a raw link", () => {
    expect(parseRepoInput("https://github.com/Kong/insomnia/tree/develop/packages/insomnia")).toEqual({ owner: "Kong", repo: "insomnia", ref: "develop", dir: "packages/insomnia" });
    expect(parseRepoInput("https://github.com/a/b/blob/main/apps/web/package-lock.json")).toEqual({ owner: "a", repo: "b", ref: "main", dir: "apps/web", file: "package-lock.json" });
    expect(parseRepoInput("https://raw.githubusercontent.com/a/b/HEAD/package-lock.json")).toEqual({ owner: "a", repo: "b", ref: "HEAD", dir: "", file: "package-lock.json" });
  });

  it("reads a link to a package.json as its folder", () => {
    expect(parseRepoInput("https://github.com/expressjs/body-parser/blob/master/package.json")).toEqual({ owner: "expressjs", repo: "body-parser", ref: "master", dir: "" });
    expect(parseRepoInput("https://github.com/a/b/blob/main/apps/web/package.json")).toEqual({ owner: "a", repo: "b", ref: "main", dir: "apps/web" });
    expect(parseRepoInput("https://raw.githubusercontent.com/a/b/HEAD/apps/web/package.json")).toEqual({ owner: "a", repo: "b", ref: "HEAD", dir: "apps/web" });
  });

  it("refuses what is not a repository", () => {
    for (const s of ["", "uptime-kuma", "https://gitlab.com/a/b/c/d", "a b/c", "github.com/a/b/issues/3"]) expect(parseRepoInput(s)).toBeNull();
  });
});

// A fake raw.githubusercontent.com that serves the given paths.
const host = (files: Record<string, string>) => (async (url: string) => {
  const path = url.replace("https://raw.githubusercontent.com/", "");
  return path in files ? new Response(files[path]) : new Response("404: Not Found", { status: 404 });
}) as unknown as typeof fetch;

describe("fetchRepoLockfile", () => {
  it("fetches package-lock.json from the default branch", async () => {
    const got = await fetchRepoLockfile("o/r", host({ "o/r/HEAD/package-lock.json": "{}" }));
    expect(got).toEqual({ text: "{}", url: "https://raw.githubusercontent.com/o/r/HEAD/package-lock.json", label: "o/r", home: "https://github.com/o/r" });
  });

  it("falls back to npm-shrinkwrap.json", async () => {
    const got = await fetchRepoLockfile("o/r", host({ "o/r/HEAD/npm-shrinkwrap.json": "{}" }));
    expect(got.url).toMatch(/npm-shrinkwrap\.json$/);
  });

  it("reads pnpm-lock.yaml when there is no package-lock.json", async () => {
    const got = await fetchRepoLockfile("o/r", host({ "o/r/HEAD/pnpm-lock.yaml": "lockfileVersion: '9.0'", "o/r/HEAD/package.json": "{}" }));
    expect(got.url).toMatch(/pnpm-lock\.yaml$/);
  });

  it("reads yarn.lock with the package.json files it needs", async () => {
    const berry = "__metadata:\n  version: 8\n\n\"a@workspace:packages/a\":\n  version: 0.0.0-use.local\n  resolution: \"a@workspace:packages/a\"\n";
    const got = await fetchRepoLockfile("o/r", host({ "o/r/HEAD/yarn.lock": berry, "o/r/HEAD/package.json": '{"name":"r"}', "o/r/HEAD/packages/a/package.json": '{"name":"a"}' }));
    expect(got.url).toMatch(/yarn\.lock$/);
    expect(got.manifests).toEqual({ ".": { name: "r" }, "packages/a": { name: "a" } });
  });

  it("lists Yarn 1 workspaces through the repository's file tree", async () => {
    const files: Record<string, string> = {
      "o/r/HEAD/yarn.lock": "# yarn lockfile v1\n",
      "o/r/HEAD/package.json": '{"workspaces":["packages/*"]}',
      "o/r/HEAD/packages/a/package.json": '{"name":"a"}',
    };
    const f = (async (url: string) => {
      if (url.startsWith("https://api.github.com/repos/o/r/git/trees/HEAD")) return new Response(JSON.stringify({ tree: [{ path: "packages/a/package.json" }, { path: "README.md" }] }));
      return host(files)(url);
    }) as unknown as typeof fetch;
    expect(Object.keys((await fetchRepoLockfile("o/r", f)).manifests!)).toEqual([".", "packages/a"]);
  });

  it("names the package manager when the lockfile is one it cannot read", async () => {
    await expect(fetchRepoLockfile("o/r", host({ "o/r/HEAD/bun.lockb": "" }))).rejects.toThrow(/uses Bun/);
  });

  it("says when there is a package.json but no lockfile", async () => {
    await expect(fetchRepoLockfile("o/r", host({ "o/r/HEAD/package.json": "{}" }))).rejects.toThrow(/commits no lockfile/);
  });

  it("says when nothing is there", async () => {
    await expect(fetchRepoLockfile("o/r", host({}))).rejects.toThrow(/public and spelled right/);
    await expect(fetchRepoLockfile("not a repo", host({}))).rejects.toBeInstanceOf(RepoError);
  });

  it("looks in the folder that was linked", async () => {
    const got = await fetchRepoLockfile("https://github.com/o/r/tree/main/apps/web", host({ "o/r/main/apps/web/package-lock.json": "{}" }));
    expect(got.label).toBe("o/r/apps/web (main)");
  });

  it("explains an unreachable GitHub", async () => {
    const down = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
    await expect(fetchRepoLockfile("o/r", down)).rejects.toThrow(/Could not reach raw\.githubusercontent\.com/);
  });
});
