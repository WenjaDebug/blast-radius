import { describe, expect, it } from "vitest";
import { fetchMaintainers, RateGate } from "../src/core/npmMeta";

const pkg = (name: string) => ({ key: `${name}@1.0.0`, name, version: "1.0.0", dev: false });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const latest = (name: string) => ({ maintainers: [{ name: `owner-of-${name}` }], license: "MIT" });

describe("npm lookups under pressure", () => {
  it("waits as told by a 429 and then gets the answer", async () => {
    let calls = 0;
    const fetchImpl = (async (url: string) => {
      calls++;
      if (calls === 1) return json({}, 429, { "retry-after": "0" });
      return json(latest(String(url).split("/")[3]));
    }) as typeof fetch;
    const got = await fetchMaintainers([pkg("a")], { fetchImpl });
    expect(got["a@1.0.0"].maintainers).toEqual(["owner-of-a"]);
  });

  it("holds every worker while npm asks to wait", async () => {
    const waits: number[] = [];
    const gate = new RateGate(20_000, async (ms) => void waits.push(ms));
    gate.hold("5", 0);
    await gate.ready();
    expect(waits[0]).toBeGreaterThan(4000);
    gate.hold("3600", 0); // capped
    await gate.ready();
    expect(waits[1]).toBeLessThanOrEqual(20_000);
  });

  it("stops asking a registry that never answers, and fills in from the fallback", async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls++; throw new TypeError("Failed to fetch"); }) as typeof fetch;
    const names = Array.from({ length: 200 }, (_, i) => `p${i}`);
    const progress: number[] = [];
    const got = await fetchMaintainers(names.map(pkg), {
      fetchImpl,
      fallback: async (missing) => Object.fromEntries(missing.filter((n) => n !== "p7").map((n) => [n, { maintainers: [`old-${n}`] }])),
      onProgress: (p) => progress.push(p.failed),
    });
    expect(calls).toBeLessThan(60); // not 200 packages times two tries
    expect(Object.keys(got)).toHaveLength(199);
    expect(got["p0@1.0.0"].maintainers).toEqual(["old-p0"]);
    expect(progress.at(-1)).toBe(1);
  }, 20_000);

  it("gives names that failed in the crowd a second, slower try", async () => {
    const seen = new Map<string, number>();
    const fetchImpl = (async (url: string) => {
      const name = String(url).split("/")[3];
      seen.set(name, (seen.get(name) ?? 0) + 1);
      if (name === "flaky" && seen.get(name)! <= 2) throw new TypeError("reset");
      return json(latest(name));
    }) as typeof fetch;
    const got = await fetchMaintainers(["a", "b", "flaky"].map(pkg), { fetchImpl });
    expect(got["flaky@1.0.0"].maintainers).toEqual(["owner-of-flaky"]);
  }, 20_000);
});

describe("npm asking to wait for minutes", () => {
  it("stops asking and uses the fallback instead of waiting", async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls++; return json({}, 429, { "retry-after": "490" }); }) as typeof fetch;
    const got = await fetchMaintainers(["a", "b", "c"].map(pkg), {
      fetchImpl,
      gate: new RateGate(20_000, async () => {}),
      fallback: async (names) => Object.fromEntries(names.map((n) => [n, { maintainers: ["old"] }])),
    });
    expect(calls).toBeLessThanOrEqual(3);
    expect(Object.keys(got)).toHaveLength(3);
  });
});

describe("saying why the count stands still", () => {
  it("reports npm's wait and the slow second pass, and caps that pass", async () => {
    const seen = new Map<string, number>();
    const fetchImpl = (async (url: string) => {
      const name = String(url).split("/")[3];
      seen.set(name, (seen.get(name) ?? 0) + 1);
      if (name.startsWith("slow")) return json({}, 404);
      return json(latest(name));
    }) as typeof fetch;
    const reports: Array<{ retry?: { done: number; total: number }; waitMs?: number }> = [];
    const gate = new RateGate(20_000, async () => {});
    const got = await fetchMaintainers(["a", "b", "slow1", "slow2"].map(pkg), {
      fetchImpl,
      gate,
      slowPassMs: 0,
      fallback: async (names) => Object.fromEntries(names.map((n) => [n, { maintainers: ["old"] }])),
      onProgress: (p) => reports.push({ retry: p.retry, waitMs: p.waitMs }),
    });
    expect(reports.some((r) => r.retry?.total === 2)).toBe(true);
    expect(seen.get("slow1")).toBe(1); // the capped pass asked no more
    expect(got["slow2@1.0.0"].maintainers).toEqual(["old"]);
    gate.hold("8", 0);
    expect(reports.at(-1)!.waitMs).toBeGreaterThan(7000);
  });
});
