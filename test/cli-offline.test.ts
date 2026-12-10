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
    // The guard's blind spot, as docs/backtest.md states it.
    const bt = readFileSync(new URL("../docs/backtest.md", import.meta.url), "utf8");
    const sil = out.keys.silent.summary;
    expect(bt).toContain(`of the **${sil.pairs}** pairs of an account and a package it can publish, **${sil.silentPairs}** are silent in this sense, held by ${sil.accounts} accounts; code from those ${sil.packages} packages runs in **${sil.silentReach} of ${out.keys.activity.packages}** packages`);
    // The pins for packages nobody tends, as docs/cli.md states them.
    const cli = readFileSync(new URL("../docs/cli.md", import.meta.url), "utf8");
    expect(cli).toContain(`Node-RED: ${out.policy.frozen.length} such packages`);
    expect(out.policy.files.pins.file).toBe("package.json (overrides)");
    expect(JSON.parse(out.policy.files.pins.text).overrides[out.policy.frozen[0].name]).toBe(out.policy.frozen[0].version);
  }, 150_000);

  it("serves sleeping keys over MCP from the snapshot, without npm", () => {
    const dead = "http://127.0.0.1:9";
    const msgs = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "sleeping_keys", arguments: {} } },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "simulate_takeover", arguments: { account: "qix" } } },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "without_packages", arguments: { packages: ["mqtt", "no-such-package-here"] } } },
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "simulate_takeover", arguments: { accounts: ["no-such-account-here"] } } },
    ].map((m) => JSON.stringify(m)).join("\n") + "\n";
    const r = spawnSync(process.execPath, ["bin/keyholders.mjs", "public/examples/node-red/package-lock.json", "--offline", "--mcp"], {
      input: msgs, encoding: "utf8", timeout: 120_000, env: { ...process.env, HTTPS_PROXY: dead, https_proxy: dead, HTTP_PROXY: dead, http_proxy: dead },
    });
    const reply = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === 2);
    expect(reply, r.stderr).toBeTruthy();
    const keys = JSON.parse(reply.result.content[0].text);
    expect(keys.asOf).toBe(JSON.parse(readFileSync("public/examples/node-red/history.json", "utf8")).asOf);
    expect(keys.asleep + keys.never).toBe(114);
    // A misspelt argument is an error, not an empty answer.
    const wrong = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === 3);
    expect(wrong.result.isError).toBe(true);
    expect(wrong.result.content[0].text).toMatch(/unknown argument account; missing accounts/);
    // A bare name stands for every installed version of it.
    const w = JSON.parse(r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === 4).result.content[0].text);
    expect(w.removed.some((k: string) => k.startsWith("mqtt@"))).toBe(true);
    expect(w.notInstalled).toEqual(["no-such-package-here"]);
    // An account that publishes nothing here is an error, as in account_routes.
    expect(r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === 5).result.isError).toBe(true);
  }, 150_000);
});
