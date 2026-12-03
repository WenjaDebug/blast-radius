import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript module without types
import { packagesAdded, specsAdded } from "../hooks/pre-install.mjs";

describe("pre-install hook", () => {
  it("finds the registry packages a shell command would add", () => {
    expect(packagesAdded("npm install mongoose")).toEqual(["mongoose"]);
    expect(packagesAdded("cd web && npm i -E zod @tanstack/react-query@5")).toEqual(["zod", "@tanstack/react-query@5"]);
    expect(packagesAdded("pnpm add -D vitest; yarn add left-pad")).toEqual(["vitest", "left-pad"]);
    expect(packagesAdded("NODE_ENV=dev bun add hono")).toEqual(["hono"]);
  });
  it("leaves installs without a new package, paths and git specs alone", () => {
    expect(packagesAdded("npm install")).toEqual([]);
    expect(packagesAdded("npm ci && npm test")).toEqual([]);
    expect(packagesAdded("npm i ./local-pkg github:user/repo https://x.test/a.tgz")).toEqual([]);
    expect(packagesAdded("git add package.json")).toEqual([]);
    expect(specsAdded("npm i ./local-pkg github:user/repo").unchecked).toEqual(["./local-pkg", "github:user/repo"]);
  });
  it("sees through sudo, flags before the verb, bash -c, newlines and npm: aliases", () => {
    expect(packagesAdded("sudo npm i x")).toEqual(["x"]);
    expect(packagesAdded("npm --save-dev i x")).toEqual(["x"]);
    expect(packagesAdded('bash -c "npm i x"')).toEqual(["x"]);
    expect(packagesAdded("npm i a\nnpm i b")).toEqual(["a", "b"]);
    expect(packagesAdded("npm i lodash@npm:evil-pkg")).toEqual(["evil-pkg"]);
    expect(packagesAdded("npm i lodash@npm:@evil/pkg@^1")).toEqual(["@evil/pkg@^1"]);
  });
});
