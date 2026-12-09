# What Keyholders found

## In the example

Numbers from `npm run report acme-webshop`, for one Linux x64 machine, production first.

- **One account, almost a quarter of production.** 175 packages run in production. The account with the largest reach can publish code that 40 of them run (23%), through 4 of the 18 production dependencies. Counting dev tools, another account reaches 169 of 696 packages (24%).
- **One dependency, a sixth of the accounts.** Production trusts 139 npm accounts. `next-auth` (37 packages) brings in 54 of them, and 23 come in through nothing else. `winston` also brings 23 that nothing else does. `next`, with 25 accounts, brings none of its own.
- **The September 2025 phishing, replayed honestly.** A fresh `npm install` without a lockfile during the roughly two hours the bad versions were online would have put the malware into production through `axios`, `sharp` and `winston`: 13 packages would have run it. Only 6 requests in production ask for a version range that includes a malicious release; matching by name alone (worst case) would have claimed 19 packages. With a committed lockfile and `npm ci`, nothing would have changed.
- **Most of what runs was uploaded by hand.** Of the 175 production versions, 145 were uploaded straight from an npm account and 30 carry provenance (27 of them through trusted publishing). `dougwilson` uploaded 22 of the versions you run, `ljharb` another 22. A stolen token for one of those accounts is enough to publish the next one.
- **Not only on our example.** Seven real projects are measured [below](#on-real-projects), and a Docusaurus 3 lockfile (1,278 entries) loads in the browser in about 23 seconds, including the live npm lookups.
- **Dev tools are a separate risk.** Counting dev tools, 15 requests could have pulled the release, reaching 71 packages through 7 direct dependencies such as `jest` and `eslint`. That code runs on developer machines and in CI, which is what the Shai-Hulud worm went after a week later.

## The 2026 attacks, and what each kind of check sees

Two incidents of 2026 replayed on the example and the seven real projects (buttons on the page; numbers from `GraphDb.replay`, verified against npm's record of the release times). Sources: axios, [GitHub advisory GHSA-fw8c-xr5c-95f9](https://github.com/advisories/GHSA-fw8c-xr5c-95f9) and [Datadog Security Labs](https://securitylabs.datadoghq.com/articles/axios-npm-supply-chain-compromise/); ChainDrop, [Microsoft Security](https://www.microsoft.com/en-us/security/blog/2026/08/04/chaindrop-supply-chain-compromise-anatomy-self-propagating-worm/) and [Datadog Security Labs](https://securitylabs.datadoghq.com/articles/npm-worm-compromises-popular-npm-packages/); npm 12 blocking install scripts, [GitHub changelog](https://github.blog/changelog/2026-06-24-upcoming-breaking-changes-for-npm-v12/).

**ChainDrop (4 Aug 2026).** 30 releases of keyv, cacheable, flat-cache, file-entry-cache, cache-manager and their siblings, published between 09:30 and 10:28 UTC and removed the same morning (npm still lists their times). One npm account, jaredwray, can publish all 30 (keyv and cacheable-request list other maintainers too), and the first one was built by the project's own workflow with valid provenance.

| Project | The account reaches it | A fresh install that morning would have pulled a bad release |
|---|---|---|
| acme-webshop (example) | dev tools only (eslint → file-entry-cache → flat-cache → keyv) | no: every range here stays on an older major |
| Excalidraw | dev tools only (eslint 7) | cannot tell: pnpm records no ranges below the project |
| Jellyfin Web | dev tools only (stylelint) | yes, in dev tools: flat-cache 6 → cacheable ^2 |
| OWASP Juice Shop | dev tools only (eslint 9) | no |
| NestJS | dev tools only | yes, in dev tools: @nestjs/microservices → cache-manager ^7 |
| Node-RED | **production** (got → cacheable-request) | **yes, in production**: got 14 asks for cacheable-request ^13.0.12 |
| Outline | dev tools only (@swc/cli → got) | yes, in dev tools |
| Uptime Kuma | **production** (gamedig → got 13 → cacheable-request 10) | no: got 13 stays on cacheable-request 10 |

**What each kind of check would have said**, on the day:

| Check | axios (31 Mar 2026) | ChainDrop (4 Aug 2026) |
|---|---|---|
| `npm audit` | nothing until the advisory, hours later | nothing until the advisory |
| Provenance | missing on 1.14.1 (1.14.0 had it): a signal, if someone looks | **present and valid**: built by the project's own workflow |
| Repository score (OpenSSF Scorecard) | about the repository, not about who can publish | the repository itself was the way in |
| Keyholders trust diff of the update | **1 new package, 1 new account, publish path changed**: the Action with `--max-new-accounts 0` fails the pull request | **nothing new**: same accounts as always. The diff would not have flagged it |
| Keyholders reach | which of your packages the account can publish | which of your packages the account can publish: in Node-RED and Uptime Kuma, production |

Keyholders detects neither attack. It lists facts: who can publish what you run, and what changed in an update. For axios that list was enough to stop the update; for ChainDrop it was not, and what remains is reach: knowing which accounts can publish into production, and holding back updates to their packages for a day (pnpm 11's default release-age policy; npm's `min-release-age`), which would have skipped every release of the first wave.

## On real projects

Measured with the CLI on 2 Dec 2026 (production only, Linux x64, exact npm write-access lists). Each link opens the same snapshot in the live demo, with the same numbers ([`public/examples/`](../public/examples/), built by `scripts/snapshot-projects.ts`). A repository you paste is read live, and there the browser uses each package's latest maintainers, which [counts more accounts](maintainer-sources.md).

| Project | Packages in production | npm accounts | Widest reach of one account | Dependency that alone brings the most accounts | Uploaded straight from an account / with provenance | Time |
| --- | --: | --: | --- | --- | --- | --: |
| [Uptime Kuma](https://wenjadebug.github.io/blast-radius/?repo=louislam/uptime-kuma) | 524 | 350 | isaacs, 79 (15%) | mssql, 21 | 413 / 111 | 17 s |
| [Node-RED](https://wenjadebug.github.io/blast-radius/?repo=node-red/node-red) | 385 | 169 | isaacs, 70 (18%) | mqtt, 23 | 238 / 21 (126 bundled) | 12 s |
| [OWASP Juice Shop](https://wenjadebug.github.io/blast-radius/?repo=juice-shop/juice-shop) | 511 | 388 | ljharb, 83 (16%) | sqlite3, 51 | 436 / 75 | 15 s |
| [Jellyfin Web](https://wenjadebug.github.io/blast-radius/?repo=jellyfin/jellyfin-web) | 296 | 302 | anders.ekdahl, 44 (15%) | pdfjs-dist, 53 | 248 / 47 | 22 s |
| [NestJS](https://wenjadebug.github.io/blast-radius/?repo=nestjs/nest) (monorepo) | 171 | 98 | dougwilson, 50 (29%) | express, 6 | 139 / 32 | 16 s |
| [Outline](https://wenjadebug.github.io/blast-radius/?repo=outline/outline) (Yarn 4) | 1,321 | 726 | isaacs, 224 (17%) | vite-plugin-pwa, 55 | 983 / 338 | 29 s |
| [Excalidraw](https://wenjadebug.github.io/blast-radius/?repo=excalidraw/excalidraw) (pnpm) | 347 | 205 | fb, 74 (21%) | vite-plugin-html, 75 | 340 / 7 | 19 s |

In every one, a single account can publish code that between a seventh and nearly a third of production runs, and one dependency brings in dozens of accounts that nothing else does. Node-RED ships 126 of its 385 production packages inside the `npm` package (bundled dependencies). A new release of one of those changes nothing until npm publishes again, so only npm's accounts count for them: without that rule Node-RED would show 201 accounts, and `isaacs` a reach of 95. A coding agent in our [evaluation](../eval/README.md#what-set-b-showed) pointed this out.

**All five in one graph.** [`stores/projects.rl`](../stores/projects.rl) holds the five projects together (lockfiles at pinned commits, production, Linux x64): 1,446 package versions shared across projects, 834 accounts, and `DEPENDS_ON` edges that list the projects whose lockfile has them, so a path can stay inside one project, and `(:Project)-[:RUNS]->(:Package)` for every package a project runs. Built with `npx tsx scripts/build-projects-store.ts`. **37 accounts can publish code that runs in all five projects:** `MATCH (p:Project) WITH collect(p) AS projects MATCH (m:Person) WHERE all(p IN projects WHERE EXISTS { (p)-[:RUNS]->(:Package)<-[:MAINTAINS]-(m) }) RETURN count(m)`. Where one of them, `isaacs`, gets in:

```cypher
MATCH (m:Person {name: 'isaacs'}), (p:Project)
CALL (m, p) {
  MATCH path = ANY SHORTEST (p)-[e:DEPENDS_ON WHERE p.name IN e.projects]->+(k:Package WHERE NOT p.name IN k.bundledIn)<-[:MAINTAINS]-(m)
  RETURN [n IN nodes(path) WHERE n:Package | n.name] AS chain ORDER BY length(path) LIMIT 1
}
RETURN p.name AS project, chain ORDER BY project
```

| Project | Shortest way in |
| --- | --- |
| jellyfin-web | epubjs → jszip → readable-stream → inherits |
| juice-shop | proxy-agent → lru-cache |
| nest | express → once |
| node-red | json-stringify-safe |
| uptime-kuma | tar |

**Did Shai-Hulud 2.0 travel along these chains?** We asked the people-and-packages graph with the real victim list (795 packages from seven research teams, publish times from npm): could each compromised account have caught the worm by installing an earlier victim through a package it maintains? Only 3 of 106 account groups, no more than with shuffled times. The public graph cannot show how this worm spread (it ran on any machine that installed it, mostly private apps and CI), so no tool can predict its next victim from public data. That is why Keyholders works at install time: who can publish what you are about to run. The data, the Cypher query and the control are in [docs/worm-reach.md](worm-reach.md) and [`stores/shai-hulud-2.rl`](../stores/shai-hulud-2.rl).

