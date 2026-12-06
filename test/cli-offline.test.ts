// The CLI with --offline: no network at all (the proxy points nowhere), the
// answers come from the example's snapshot and match the README.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("keyholders --offline", () => {
  it("answers the Node-RED example without npm", () => {
    const dead = "http://127.0.0.1:9";
    const r = spawnSync(process.execPath, ["bin/keyholders.mjs", "public/examples/node-red/package-lock.json", "--offline", "--no-store", "--json"], {
      encoding: "utf8", timeout: 120_000, env: { ...process.env, HTTPS_PROXY: dead, https_proxy: dead, HTTP_PROXY: dead, http_proxy: dead },
    });
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.stats.people).toBe(169);
    expect(out.keys.activity.asleep + out.keys.activity.never).toBe(114);
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    expect(readme).toContain("public/examples/node-red/package-lock.json --offline");
    // The pins for packages nobody tends, as docs/cli.md states them.
    const cli = readFileSync(new URL("../docs/cli.md", import.meta.url), "utf8");
    expect(cli).toContain(`Node-RED: ${out.policy.frozen.length} such packages`);
    expect(JSON.parse(out.policy.files.overrides).overrides[out.policy.frozen[0].name]).toBe(out.policy.frozen[0].version);
  }, 150_000);
});
