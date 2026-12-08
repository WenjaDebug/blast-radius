// Release history: parsing npm's documents, the release guard, sleeping keys
// in the graph, and the backtest on real takeovers (offline, from the
// committed data/backtest/logs.json).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkRelease, historyOf, logFromPackument, type VersionLog } from "../src/core/history";
import { backtest, fromCompact, type CompactLog } from "../src/core/backtest";
import { TAKEOVERS } from "../src/data/takeovers";
import { GraphDb } from "../src/core/graphdb";
import { addHistory, keyActivity, personKey, sleepingKeys, unattended } from "../src/core/keys";
import { newRelate } from "./relate";

const logs: Record<string, CompactLog> = JSON.parse(readFileSync(new URL("../data/backtest/logs.json", import.meta.url), "utf8"));
const log = (name: string): VersionLog => fromCompact(logs[name]);

describe("logFromPackument", () => {
  it("keeps account names, trusted publishing, provenance and removed versions", () => {
    const l = logFromPackument({
      time: { created: "2020-01-01T00:00:00.000Z", modified: "x", "1.0.0": "2020-01-01T00:00:00.000Z", "1.0.1": "2021-01-01T00:00:00.000Z", "1.0.2": "2022-01-01T00:00:00.000Z", "1.0.3": "2023-01-01T00:00:00.000Z" },
      versions: {
        "1.0.0": { _npmUser: { name: "alice", email: "a@example.org" } },
        "1.0.1": { _npmUser: { name: "GitHub Actions", trustedPublisher: { id: "github" } }, dist: { attestations: { provenance: {} } } },
        "1.0.2": { _npmUser: { name: "bob" }, dist: { attestations: { provenance: {} } } },
      },
    });
    expect(l).toEqual([
      { v: "1.0.0", at: "2020-01-01T00:00:00.000Z", by: "alice", attested: false },
      { v: "1.0.1", at: "2021-01-01T00:00:00.000Z", attested: true },
      { v: "1.0.2", at: "2022-01-01T00:00:00.000Z", by: "bob", attested: true },
      { v: "1.0.3", at: "2023-01-01T00:00:00.000Z", attested: false, removed: true },
    ]);
    expect(JSON.stringify(l)).not.toContain("@");
    const h = historyOf(l, "2022-06-01T00:00:00.000Z");
    expect(h.releases).toBe(3);
    expect(Object.keys(h.keys)).toEqual(["alice", "bob"]);
  });
});

describe("release guard on real takeovers", () => {
  it("axios 1.14.1: the build record the release before had is gone", () => {
    const c = checkRelease("axios", log("axios"), "1.14.1", { by: "jasonsaayman", attested: false });
    expect(c.signals).toEqual(["provenance-dropped"]);
    expect(c.reasons[0]).toContain("1.14.0");
  });
  it("chalk 5.6.1: an account that had not released chalk since 2017", () => {
    expect(checkRelease("chalk", log("chalk"), "5.6.1", { by: "qix", attested: false }).signals).toEqual(["key-woke"]);
  });
  it("rc 1.2.9: the first release in more than three years", () => {
    const l = log("rc").filter((e) => !["1.3.9", "2.3.9"].includes(e.v));
    expect(checkRelease("rc", l, "1.2.9", { attested: false }).signals).toEqual(["dormant"]);
  });
  it("event-stream 3.3.6: new hands on an old package", () => {
    expect(checkRelease("event-stream", log("event-stream"), "3.3.6", { by: "right9ctrl", attested: false }).signals).toEqual(["new-uploader"]);
  });
  it("ChainDrop: built with valid provenance by the usual workflow, so nothing", () => {
    expect(checkRelease("keyv", log("keyv"), "6.0.0", { attested: true }).signals).toEqual([]);
  });
  it("the table in docs/backtest.md", () => {
    const rows = backtest(TAKEOVERS, logs, newRelate);
    const all = rows.flatMap((r) => r.flags);
    const doc = readFileSync(new URL("../docs/backtest.md", import.meta.url), "utf8");
    const flagged = all.filter((f) => f.signals.length).length;
    const hit = rows.filter((r) => r.flagged).length;
    expect(doc).toContain(`${hit} of the ${rows.length} takeovers`);
    expect(doc).toContain(`${flagged} of their ${all.length} malicious releases`);
    for (const r of rows) expect(doc).toContain(`| ${r.title} | ${r.date} | ${r.releases} | ${r.flagged} |`);
  });
});

describe("sleeping keys in the graph", () => {
  const g = new GraphDb(newRelate());
  g.load(
    {
      projectName: "t",
      packages: [
        { key: "<root>", name: "t", version: "1.0.0", dev: false },
        { key: "a@1.0.0", name: "a", version: "1.0.0", dev: false },
        { key: "b@1.0.0", name: "b", version: "1.0.0", dev: false },
        { key: "c@1.0.0", name: "c", version: "1.0.0", dev: false },
      ],
      edges: [["<root>", "a@1.0.0"], ["a@1.0.0", "b@1.0.0"], ["<root>", "c@1.0.0"]],
    } as never,
    { "a@1.0.0": { maintainers: ["awake"] }, "b@1.0.0": { maintainers: ["sleepy", "nobody"] }, "c@1.0.0": { maintainers: ["awake"] } },
  );
  const asOf = "2026-12-01T00:00:00.000Z";
  addHistory(g, {
    asOf,
    names: {
      a: { created: "2020-01-01T00:00:00.000Z", lastRelease: "2026-06-01T00:00:00.000Z", releases: 3, attested: 0, keys: { awake: { first: "2020-01-01T00:00:00.000Z", last: "2026-06-01T00:00:00.000Z", releases: 3, attested: 0 } } },
      b: { created: "2015-01-01T00:00:00.000Z", lastRelease: "2018-01-01T00:00:00.000Z", releases: 2, attested: 0, keys: { sleepy: { first: "2015-01-01T00:00:00.000Z", last: "2018-01-01T00:00:00.000Z", releases: 2, attested: 0 } } },
    },
  });
  it("classifies keys with Relate's temporal functions", () => {
    expect(keyActivity(g, asOf)).toEqual({ asOf, accounts: 3, active: 1, asleep: 1, never: 1, sleepingReach: 2, packages: 3 });
    expect(personKey(g, "sleepy")).toEqual({ state: "asleep", last: "2018-01-01T00:00:00Z", released: ["b"] });
  });
  it("ranks sleeping keys and finds unattended packages", () => {
    expect(sleepingKeys(g).map((s) => [s.person, s.state, s.reach])).toEqual([["nobody", "never", 2], ["sleepy", "asleep", 2]]);
    expect(unattended(g, asOf).map((u) => [u.name, u.accounts, u.dependents])).toEqual([["b", ["nobody", "sleepy"], 1]]);
  });
});

describe("the page's copy of the backtest", () => {
  it("matches the computed backtest", async () => {
    const { backtestSummary } = await import("../src/core/backtest");
    const page = JSON.parse(readFileSync(new URL("../public/examples/backtest.json", import.meta.url), "utf8"));
    expect(page).toEqual(backtestSummary(backtest(TAKEOVERS, logs, newRelate)));
  });
  it("matches the computed held-out backtest", async () => {
    const { backtestSummary } = await import("../src/core/backtest");
    const { HELD_OUT } = await import("../src/data/takeovers");
    const page = JSON.parse(readFileSync(new URL("../public/examples/backtest-held-out.json", import.meta.url), "utf8"));
    expect(page).toEqual(backtestSummary(backtest(HELD_OUT, logs, newRelate)));
    const { HELD_OUT_2 } = await import("../src/data/takeovers");
    const page2 = JSON.parse(readFileSync(new URL("../public/examples/backtest-held-out-2.json", import.meta.url), "utf8"));
    expect(page2).toEqual(backtestSummary(backtest(HELD_OUT_2, logs, newRelate)));
  });
});

describe("README: sleeping keys on the example", () => {
  it("states the numbers the snapshot gives", async () => {
    const { forPlatform, parseLockfile, productionOnly } = await import("../src/core/lockfile");
    const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
    const g = new GraphDb(newRelate());
    g.load(productionOnly(forPlatform(parseLockfile(readFileSync(new URL("package-lock.json", dir), "utf8")))), JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8")));
    const snap = JSON.parse(readFileSync(new URL("history.json", dir), "utf8"));
    addHistory(g, snap);
    const a = keyActivity(g, snap.asOf);
    const top = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const readme = top + readFileSync(new URL("../docs/numbers.md", import.meta.url), "utf8");
    expect(readme).toContain(`${a.asleep + a.never} of the ${a.accounts} accounts have not released any of the shop's packages in two years`);
    expect(readme).toContain(`runs in ${a.sleepingReach} of the ${a.packages} packages`);
  });
});

describe("the guard in Cypher agrees with the reference in TypeScript", () => {
  it("on the four history signals, for every malicious release of the backtest", () => {
    const four = new Set(["provenance-dropped", "new-uploader", "key-woke", "dormant"]);
    for (const t of TAKEOVERS) {
      const row = backtest([t], logs, newRelate)[0];
      const bad = new Set(t.releases.map((r) => `${r.name}@${r.version}`));
      for (const f of row.flags) {
        const r = t.releases.find((x) => x.name === f.name && x.version === f.version)!;
        const l = log(f.name).filter((e) => e.v === f.version || !bad.has(`${f.name}@${e.v}`));
        const ts = checkRelease(f.name, l, f.version, { by: r.by, attested: r.attested ?? false }).signals;
        expect([...f.signals].filter((s) => four.has(s)).sort(), `${f.name}@${f.version}`).toEqual([...ts].sort());
      }
    }
  });
});

describe("README: the release guard's numbers", () => {
  it("states the backtest, the held-out run, the noise and the per-update rate the data give", async () => {
    const { HELD_OUT } = await import("../src/data/takeovers");
    const top = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const readme = top + readFileSync(new URL("../docs/numbers.md", import.meta.url), "utf8");
    const hits = (rows: ReturnType<typeof backtest>) => rows.filter((r) => r.flagged).length;
    const train = backtest(TAKEOVERS, logs, newRelate);
    const { HELD_OUT_2 } = await import("../src/data/takeovers");
    const held = [...backtest(HELD_OUT, logs, newRelate), ...backtest(HELD_OUT_2, logs, newRelate)];
    expect(readme).toContain(`it flags ${hits(train)} of the ${train.length} real takeovers it was designed from, and ${hits(held)} of ${held.length} it had never seen`);
    const data = (f: string) => JSON.parse(readFileSync(new URL(`../data/backtest/${f}.json`, import.meta.url), "utf8"));
    const rates = ["noise-node-red", "noise-acme-webshop"].map((f) => (100 * data(f).flagged) / data(f).releases);
    expect(Math.floor(Math.min(...rates))).toBe(2);
    expect(Math.ceil(Math.max(...rates))).toBe(5);
    expect(readme).toContain("it flags 2 to 5 in 100 ordinary releases");
    const prs = (f: string) => data(f).filter((o: { newVersions: number }) => o.newVersions > 0);
    const withFlag = (f: string) => prs(f).filter((o: { flagged: unknown[] }) => o.flagged.length).length;
    const young = (f: string) => prs(f).filter((o: { flagged: Array<{ ageDays: number }> }) => o.flagged.some((x) => x.ageDays >= 0 && x.ageDays < 7)).length;
    expect(readme).toContain(`then ${young("prs-uptime-kuma") + young("prs-jellyfin-web")} of those ${prs("prs-uptime-kuma").length + prs("prs-jellyfin-web").length} updates gets a flag`);
    // The README leads with the default setting and gives the catch next to it.
    expect(top).toContain(`${young("prs-uptime-kuma") + young("prs-jellyfin-web")} flag in ${prs("prs-uptime-kuma").length + prs("prs-jellyfin-web").length} real update pull requests`);
    expect(top).toContain(`${hits(held)} of the ${held.length} it had never seen, ${hits(train)} of the ${train.length} it was designed from`);
    expect(readme).toContain(`a flag in ${withFlag("prs-uptime-kuma")} of ${prs("prs-uptime-kuma").length} update pull requests (Jellyfin Web: ${withFlag("prs-jellyfin-web")} of ${prs("prs-jellyfin-web").length})`);
  });
});
