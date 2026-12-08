// Every number the README and docs/small-world.md state, recomputed from
// the committed snapshots on each test run. A changed snapshot or query that
// moves a number fails here until the text says the new one.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_PLATFORM, forPlatform, productionOnly, ROOT_KEY } from "../src/core/lockfile";
import { GraphDb } from "../src/core/graphdb";
import { openNativeStore } from "../src/cli/relate-node";
import { fixPlan } from "../src/core/fixes";
import { installScripts } from "../src/core/install";
import { INCIDENTS } from "../src/data/incidents";
import { exampleGraph } from "../scripts/example-graph";

// The README states the headline numbers; docs/numbers.md carries the worked detail.
const readme = ["../README.md", "../docs/numbers.md"].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
const n = (x: number) => x.toLocaleString("en");

function project(folder: string) {
  const dir = new URL(`../public/examples/${folder}/`, import.meta.url);
  const graph = productionOnly(forPlatform(exampleGraph(dir), DEFAULT_PLATFORM));
  const db = new GraphDb(openNativeStore(":memory:"));
  db.load(graph, JSON.parse(readFileSync(new URL("maintainers.json", dir), "utf8")));
  try { db.addReleases(JSON.parse(readFileSync(new URL("releases.json", dir), "utf8"))); } catch { /* no release facts */ }
  const direct = graph.edges.filter(([a]) => a === ROOT_KEY || graph.packages.some((p) => p.key === a && p.workspace)).length;
  return { db, graph, direct };
}

describe("README: the example", () => {
  const { db } = project("acme-webshop");
  const stats = db.stats();
  const top = db.rankPeople(1)[0];

  it("headline", () => {
    expect(readme).toContain(`(${stats.packages} production packages, ${stats.people} accounts)`);
    expect(readme).toContain(`\`${top.person}\` can publish code that ${top.reach} of the ${stats.packages} production packages run (${Math.round(top.share * 100)}%), through ${top.direct} of the`);
  });

  it("fix plan", () => {
    const plan = fixPlan(db);
    const last = plan.steps[plan.steps.length - 1].accountsAfter;
    const names = plan.steps.map((s) => `\`${s.name}\``);
    expect(readme).toContain(`Replacing ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
    expect(readme).toContain(`takes the count from ${plan.accountsBefore} to ${last} (${Math.round((1 - last / plan.accountsBefore) * 100)}% fewer)`);
  });

  it("the September 2025 replay", () => {
    const r = db.replay(INCIDENTS.find((i) => i.id === "npm-phishing-2025-09")!.packages);
    expect(readme).toContain(`Only ${r.fresh.edges.length} production dependencies accept a malicious version`);
    expect(readme).toContain(`would have run the malware in ${r.fresh.affected.filter((k) => k !== ROOT_KEY).length} packages`);
  });

  it("install scripts and publishing", () => {
    const s = installScripts(db);
    expect(s.packages.map((p) => p.name)).toEqual(["sharp"]);
    const pub = db.publishing();
    expect(readme).toContain(`${pub.direct} of ${pub.packages} production versions came straight from an npm account, ${pub.provenance} with provenance`);
  });
});

describe("README: real projects", () => {
  const rows = [...readme.matchAll(/^\| \[([^\]]+)\]\(https:\/\/wenjadebug\.github\.io\/blast-radius\/\?repo=[^/]+\/([^)]+)\)[^|]*\| ([\d,]+) \| ([\d,]+) \| (\S+), (\d+) \((\d+)%\) \| −(\d+): ([^|]+) \|$/gm)];
  const folders: Record<string, string> = { "uptime-kuma": "uptime-kuma", "node-red": "node-red", "juice-shop": "juice-shop", "jellyfin-web": "jellyfin-web", nest: "nest", outline: "outline", excalidraw: "excalidraw" };

  it("has a row for each of the seven projects", () => expect(rows.length).toBe(7));

  for (const m of rows) {
    const [, label, repo, packages, accounts, person, reach, pct, cut, names] = m;
    it(label, () => {
      const { db } = project(folders[repo]);
      const stats = db.stats();
      const top = db.rankPeople(1)[0];
      expect([n(stats.packages), n(stats.people)]).toEqual([packages, accounts]);
      expect([top.person, String(top.reach), String(Math.round(top.share * 100))]).toEqual([person, reach, pct]);
      const plan = fixPlan(db);
      expect(String(plan.accountsBefore - plan.steps[plan.steps.length - 1].accountsAfter)).toBe(cut);
      expect(plan.steps.map((s) => s.name).join(", ")).toBe(names.trim());
    });
  }

  it("Uptime Kuma's install scripts", () => {
    const s = installScripts(project("uptime-kuma").db);
    expect(readme).toContain(`On Uptime Kuma that is ${new Set(s.packages.map((p) => p.name)).size} packages and ${s.accounts.length} accounts.`);
  });
});

describe("docs/findings.md: real projects", () => {
  const doc = readFileSync(new URL("../docs/findings.md", import.meta.url), "utf8");
  const rows = [...doc.matchAll(/^\| \[([^\]]+)\]\(https:\/\/wenjadebug\.github\.io\/blast-radius\/\?repo=[^/]+\/([^)]+)\)[^|]*\| ([\d,]+) \| ([\d,]+) \| (\S+), (\d+) \((\d+)%\) \| (\S+), (\d+) \| ([\d,]+) \/ ([\d,]+)[^|]*\|/gm)];
  it("has a row for each of the seven projects", () => expect(rows.length).toBe(7));
  for (const m of rows) {
    const [, label, repo, packages, accounts, person, reach, , dep, only, direct, provenance] = m;
    it(label, () => {
      const { db } = project(repo);
      const stats = db.stats();
      const top = db.rankPeople(1)[0];
      const t = db.trustByDirect(500).sort((a, b) => b.only.length - a.only.length)[0];
      const pub = db.publishing();
      expect([n(stats.packages), n(stats.people), top.person, String(top.reach), t.name, String(t.only.length), n(pub.direct), n(pub.provenance)])
        .toEqual([packages, accounts, person, reach, dep, only, direct, provenance]);
    });
  }
});

describe("docs/small-world.md", () => {
  const doc = readFileSync(new URL("../docs/small-world.md", import.meta.url), "utf8");
  const s = JSON.parse(readFileSync(new URL("../data/small-world/summary.json", import.meta.url), "utf8"));
  it("states the numbers of the committed summary", () => {
    expect(s.half.recount).toBe(s.half.covered);
    for (const x of [s.half.covered, s.highImpact.present, s.store.packages, s.over1000, s.over10pct, s.publishing.trusted, s.publishing.provenance, s.theirs.total, s.theirs.trusted, s.publishing.scripts, s.perPackage.noDependencies, s.single.packages, s.single.bare, s.single.accounts]) {
      expect(doc).toContain(n(x));
    }
    expect(doc).toContain(`**${s.half.accounts}** accounts reach ${n(s.half.covered)} of ${n(s.highImpact.present)}`);
    expect(readme).toContain(`**${s.half.accounts} accounts can publish into half of them**`);
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toContain(`${s.half.accounts} accounts can publish into half of its ${n(s.highImpact.present)} high-impact packages`);
    expect(doc).toContain(`${Math.round(s.perPackage.packagesMean)} packages and ${Math.round(s.perPackage.accountsMean)} accounts (median ${s.perPackage.packagesMedian} and ${s.perPackage.accountsMedian}`);
    const page = JSON.parse(readFileSync(new URL("../public/small-world-reach.json", import.meta.url), "utf8"));
    expect(page.highImpact).toBe(s.highImpact.present);
    expect(page.half).toEqual(s.half.steps.map((x: { account: string }) => x.account));
    s.top.forEach((t: { account: string; reach: number }, i: number) => expect(page.accounts[t.account]).toEqual([t.reach, i + 1]));
    s.half.steps.forEach((st: { account: string; covered: number }, i: number) => expect(doc).toContain(`| ${i + 1} | ${st.account} | ${n(st.covered)} |`));
  });
});

describe("README: measured replacements", () => {
  it("states what the committed replacement snapshot measured", () => {
    const alt = JSON.parse(readFileSync(new URL("../public/examples/acme-webshop/alternatives.json", import.meta.url), "utf8")).replacements;
    expect(readme).toContain(`\`${alt.winston.to}\` instead of \`winston\` gives ${alt.winston.after}, but \`${alt.express.to}\` instead of \`express\` gives ${alt.express.after}`);
  });
});

describe("README: the trust diff on Uptime Kuma's history", () => {
  it("counts the lockfile changes that add an account", () => {
    const rows = readFileSync(new URL("../docs/history-uptime-kuma.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const stopped = rows.filter((r) => r.added.length > 0).length;
    expect(readme).toContain(`on Uptime Kuma's last ${rows.length} lockfile changes, it would have stopped ${stopped}`);
  });
});

describe("docs: the pinned commit has what the docs describe", () => {
  it("the pinned commit of the README and docs/cli.md holds the release guard, --offline, org and the offline MCP history", async () => {
    const { execFileSync } = await import("node:child_process");
    const cli = readFileSync(new URL("../docs/cli.md", import.meta.url), "utf8");
    const pins = new Set([...(readme + cli).matchAll(/blast-radius(?:\/tar\.gz\/|@)([0-9a-f]{40})/g)].map((m) => m[1]));
    expect(pins.size).toBe(1);
    const [pin] = pins;
    const has = (path: string) => { try { execFileSync("git", ["cat-file", "-e", `${pin}:${path}`], { stdio: "ignore" }); return true; } catch { return false; } };
    try { execFileSync("git", ["cat-file", "-e", pin], { stdio: "ignore" }); } catch { return; } // a shallow clone does not have it
    expect(has("src/core/guard.ts")).toBe(true);
    const main = execFileSync("git", ["show", `${pin}:src/cli/main.ts`], { encoding: "utf8" });
    for (const flag of ["--max-flagged-releases", "--offline", "--flag-age", "runOrg"]) expect(main).toContain(flag);
    expect(has("src/core/org.ts")).toBe(true);
    expect(execFileSync("git", ["show", `${pin}:src/cli/mcp.ts`], { encoding: "utf8" })).toContain("ctx.history");
  });
});

describe("README: the trust diff statement and its output", () => {
  it("shows the query of src/core/diff.ts and the rows it returns on the example", async () => {
    const { DIFF_QUERIES, loadDiff } = await import("../src/core/diff");
    const { parseLockfile } = await import("../src/core/lockfile");
    const { newRelate } = await import("./relate");
    const top = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const dir = new URL("../public/examples/acme-webshop/", import.meta.url);
    const read = (f: string) => readFileSync(new URL(f, dir), "utf8");
    const graph = (f: string) => productionOnly(forPlatform(parseLockfile(read(f), "acme-webshop"), DEFAULT_PLATFORM));
    const m = JSON.parse(read("maintainers.json"));
    const g = new GraphDb(newRelate());
    loadDiff(g, graph("package-lock.before.json"), graph("package-lock.json"), m, m);
    expect(top).toContain(DIFF_QUERIES.added.replace(/^ {4}/gm, "").trim());
    const rows = g.run<Record<string, unknown>>(DIFF_QUERIES.added);
    expect(top).toContain(`${rows.length} new accounts. The first three:`);
    for (const r of rows.slice(0, 3)) expect(top).toContain(JSON.stringify(r));
  });
});
