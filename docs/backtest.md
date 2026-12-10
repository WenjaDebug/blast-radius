# Sleeping keys and the release guard, tested on real takeovers

Keyholders asks *who* can ship code into your app. This page asks the next question: **how is each of those keys used, and would that have told you anything on the day of a real attack?**

## What is in the graph

For every package you install, npm's public record lists every version ever released, when, and by which account (`_npmUser`), and whether it came with a build record (provenance or trusted publishing). Keyholders reads it and adds it to the Relate graph:

```
(:Person)-[:RELEASED {first, last, releases, attested}]->(:Package)   // the account released this package between first and last
(:Person {keyState, lastRelease})                                     // 'active', 'asleep' or 'never', as of the snapshot date
(:Package {created, lastRelease, releases})
```

`keyState` is set by one Cypher statement with Relate's temporal types (`last < datetime($asOf) - duration({years: 2})`), so the console can ask `MATCH (m:Person {keyState: 'asleep'})-[:MAINTAINS]->(p) RETURN m.name, p.name` directly. The page's graph holds production packages only; the committed `stores/node-red.rl` also holds dev tools, so the same query counts more there. Code: [`src/core/history.ts`](../src/core/history.ts), [`src/core/keys.ts`](../src/core/keys.ts).

## Sleeping keys

An account is **asleep** here when it can publish a package you run but has not released any of your packages for two years, and **never** when it has not released any of them at all. Its key still works.

On Node-RED (production, snapshot of 6 Dec 2026): **114 of the 169 accounts** that can publish code Node-RED runs are asleep (78) or have never released any of its packages (36). Code that one of them can publish runs in **207 of the 385 packages**. The CLI prints them by reach, and the packages where *every* key is asleep and nothing was released for two years: the pattern of `coa` and `rc`, whose accounts were taken over in November 2021 after three years of silence.

Asleep *here* does not mean inactive on npm: the account may release other packages every week. The data says only that this key has not been used on your packages.

## The release guard

When an update brings a new version, the guard compares it with its package's own history. Since 6 Dec 2026 this runs **in Relate**: every release of the package becomes a node, uploaded by an account, in the same database as the project's graph, so the uploader is the same `Person` node as the keyholder and each flag says how many of your packages run the release.

```
(:Person)-[:UPLOADED]->(:Release {name, version, line, at, attested, pre, script, youngDep, multi, bad, candidate})
```

One Cypher statement ([`GUARD_QUERY` in src/core/guard.ts](../src/core/guard.ts)) answers it: `CALL` subqueries for the releases before the candidate (all of them, the same line, the same uploader, other lines in the last three hours), Relate's temporal types for every threshold (`c.at - duration({years: 2})`, `duration({hours: 3})`), `EXISTS {}` for "has this package done this before", and `ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)` for the reach. Seven facts, each checkable on npm, none a verdict:

| Signal | The new version... | Real case |
|---|---|---|
| `provenance-dropped` | came without the provenance the release before it on the same line had | axios 1.14.1, nx 21.5.0, @rspack/core 1.1.7 |
| `new-uploader` | was uploaded by an account that never released the package before, or first did less than 90 days ago on a package older than two years | event-stream 3.3.6, vant 4.9.11 |
| `key-woke` | was uploaded by an account whose last release of this package is two years old or more | chalk 5.6.1, xrpl 4.2.1 |
| `dormant` | is the first release after two years or more of silence | coa 2.0.3, rc 1.2.9 |
| `lines-at-once` | came within three hours of a release on another line (major, or 0.minor) of the same package, and the package had never done that before | ua-parser-js 0.7.29 / 0.8.0 / 1.0.0, rand-user-agent |
| `install-script-added` | runs a script at install that the release before it on its line did not | ua-parser-js, coa, @ctrl/tinycolor, vant |
| `young-dependency` | adds a dependency whose package is less than 30 days old | axios (plain-crypto-js, one day old), event-stream (flatmap-stream) |

Where to use it:

- CLI: `keyholders package-lock.json --diff git:origin/main --max-flagged-releases 0` prints each flagged version with its facts and its reach.
- GitHub Action: the pull request comment gets a "Release guard" table; the `max-flagged-releases` input makes it a failing check.
- Coding agent: the `check_release` MCP tool for one version before installing it; `trust_diff_install` includes the guard for everything an install would bring.

## Backtest: ten real takeovers, 2018 to 2026

Each malicious release is checked against the releases of its package *before* the attack, with npm's own record (the attacker's other releases in the same attack are left out of the history). npm removes a malicious version's document, so who uploaded it, whether it had a build record and whether it ran an install script come from the public reports linked in [`src/data/takeovers.ts`](../src/data/takeovers.ts); where no report names the uploader, the uploader signals cannot fire, and a removed version counts as having no build record. Reproduce offline: `npx tsx scripts/backtest.ts -v` (the histories are committed in [`data/backtest/logs.json`](../data/backtest/logs.json); `fetch` refreshes them).

| Takeover | Date | Malicious releases | Flagged by the guard | Signals |
|---|---|--:|--:|---|
| eslint-scope | 2018-07-12 | 2 | 0 | none |
| event-stream | 2018-09-09 | 1 | 1 | new-uploader 1, young-dependency 1 |
| ua-parser-js | 2021-10-22 | 3 | 3 | lines-at-once 2, install-script-added 3 |
| coa and rc | 2021-11-04 | 9 | 9 | dormant 9, lines-at-once 1, install-script-added 9 |
| eslint-config-prettier and is | 2025-07-18 | 11 | 9 | provenance-dropped 5, install-script-added 4, dormant 2 |
| nx (s1ngularity) | 2025-08-26 | 8 | 8 | provenance-dropped 8 |
| chalk, debug and 18 more | 2025-09-08 | 19 | 15 | key-woke 9, dormant 8, new-uploader 6 (1 more release with no time on npm left out) |
| @ctrl/tinycolor (Shai-Hulud) | 2025-09-15 | 2 | 2 | install-script-added 2 |
| axios | 2026-03-31 | 2 | 2 | lines-at-once 1, young-dependency 2, provenance-dropped 1 |
| keyv, cacheable and 28 more (ChainDrop) | 2026-08-04 | 30 | 0 | none |

**The guard flags at least one malicious release in 8 of the 10 takeovers, and 49 of their 87 malicious releases.** The first version (four signals: provenance, new uploader, key woke, dormant) flagged 6 of 10 and 41 of 87; the three later signals were added after looking at its misses (ua-parser-js, tinycolor), so on these ten cases the guard is fitted, not tested.

## Held-out: eight takeovers it was not built on

To test it on cases it was not fitted to, eight more takeovers were listed with their sources, their histories fetched, and the three new signals and every threshold written down, all in one commit (5b17922), and only then scored for the first time: `HELD_OUT` in [`src/data/takeovers.ts`](../src/data/takeovers.ts). Git cannot prove that order, since list and guard landed together; what it does show is that no threshold changed between that commit and the table below. Run: `npx tsx scripts/backtest.ts held-out`.

| Takeover | Date | Malicious releases | Flagged by the guard | Signals |
|---|---|--:|--:|---|
| @lottiefiles/lottie-player | 2024-10-30 | 3 | 0 | none |
| @solana/web3.js | 2024-12-03 | 2 | 0 | none |
| @rspack/core and @rspack/cli | 2024-12-19 | 2 | 2 | provenance-dropped 2, install-script-added 2 |
| vant | 2024-12-19 | 10 | 10 | new-uploader 10, install-script-added 10 |
| xrpl | 2025-04-21 | 5 | 5 | key-woke 5 |
| rand-user-agent | 2025-05-05 | 3 | 1 | lines-at-once 1 |
| @react-native-aria (gluestack) | 2025-06-06 | 7 | 0 | none |
| duckdb | 2025-09-09 | 4 | 1 | new-uploader 1 |

**5 of 8 held-out takeovers flagged, 19 of their 36 malicious releases.** One change came after this run, and it only removes flags: `lines-at-once` now needs "the package had never done that before" (v3), because without it the signal flagged one ordinary release in ten (307 of 3,118 on Node-RED). With the change, both tables above are unchanged and noise fell to the numbers below.

## Second held-out set: after the guard was frozen

The first held-out set and the guard landed in one commit, so git cannot show which came first. For a cleaner test the guard was frozen at commit 5e0adf3, and only then four more takeovers were listed (`HELD_OUT_2`, commit 4cc0183) and their histories fetched; the next run was the first on them. Honestly: all of this happened within an hour, so the commit times prove the order only as far as you trust us; the list, its sources and the frozen guard are all in the history for anyone to rerun. The reports name the packages and the day; the versions are the ones npm removed that were released in that window (npm keeps their time), which we looked up in npm's record before the run. Run: `npx tsx scripts/backtest.ts held-out-2`.

| Takeover | Date | Malicious releases | Flagged by the guard | Signals |
|---|---|--:|--:|---|
| @ledgerhq/connect-kit | 2023-12-14 | 3 | 0 | none |
| posthog, Postman, Zapier, ENS (Shai-Hulud 2.0) | 2025-11-24 | 11 | 11 | provenance-dropped 1, install-script-added 11, lines-at-once 1 |
| node-ipc | 2026-05-14 | 3 | 0 | none |
| @antv/g2, g6, x6 and 5 more (Mini Shai-Hulud) | 2026-05-19 | 16 | 10 | provenance-dropped 2, new-uploader 10 |

**2 of 4 takeovers flagged, 21 of 33 releases.** Together with the first held-out set: **7 of 12 takeovers it was not built on, 40 of 69 releases.** The misses are instructive: node-ipc's last release was 21 months earlier, under the two-year threshold, and the package had released several lines at once before (2022), so neither `dormant` nor `lines-at-once` fires; Ledger's three releases came from an account whose name no report gives, on a package that released often. On @antv, the guard flags the five packages `atool` had never released and misses the three it released regularly.

What it misses, and why:

- **eslint-scope, lottie-player, @solana/web3.js, gluestack, Ledger**: a stolen token of an account that releases the package regularly, used the way that account always did (no build record before either, no new install script). Nothing in the history is unusual. A release-age delay is the defence here.
- **ChainDrop** (2026): built and published by the project's own workflow, with valid provenance. No history-based check can see it; only reach and a release-age delay help (see [findings](findings.md#the-2026-attacks-and-what-each-kind-of-check-sees)).
- **rand-user-agent, duckdb**: only the first release of the attack is flagged; the others came on lines or packages with no history of their own to compare with.

For comparison, on the day each release appeared, out of all 22 takeovers:

| Check | Takeovers it would have flagged on the day |
|---|---|
| `npm audit` | 0 of 22: an advisory comes after someone notices |
| Trust diff alone (the update adds an account) | axios, event-stream: the attacker's new package brought a new account |
| Release guard | 15 of 22 (7 of the 12 it was not built on) |
| A release-age delay of 7 days (`min-release-age`, pnpm `minimumReleaseAge`) | most: the reports say most of these releases were removed within hours or days (event-stream's stayed for two months). It does not tell you *why* a release is unusual |

The guard and a delay are complementary: the delay keeps fresh releases out, the guard tells you which updates to read before you let them in.

## The guard's blind spot, mapped in advance

The guard flags a release that breaks a package's history. So it cannot see a stolen key used the way its owner uses it: an account that released the package in the last two years, on a package that is in use and never had a build record to lose. That is a property of the graph you have today, so Keyholders lists it before anything happens (`silentSummary` and `silent` in [`src/core/keys.ts`](../src/core/keys.ts), one Cypher statement each; the CLI prints it under the sleeping keys, the page under "Where a stolen key would go unnoticed").

On Node-RED (production, history as of 6 Dec 2026): of the **527** pairs of an account and a package it can publish, **104** are silent in this sense, held by 38 accounts; code from those 99 packages runs in **166 of 385** packages. `qix` leads, through `debug` and `color-convert`.

The real case: in September 2025 the guard flags 15 of the phished `qix` account's 19 releases (npm keeps no upload time for the 20th, so it is left out), and misses exactly `debug`, `color`, `color-convert` and `color-string`: the packages that account had released within two years. They were silent pairs on the day. For those, the defence is a release-age delay and a person reading the update, and this list says which packages and accounts need it.

## Noise: how often it flags ordinary releases

Every non-prerelease version released between 1 Jan and 1 Dec 2026 of every package in the example lockfiles (dev tools included), checked the same way (`npx tsx scripts/backtest.ts noise <example>`, results in `data/backtest/`):

| Lockfile | Releases in 2026 | Flagged, 4 signals (v1) | Flagged, 7 signals (v3) |
|---|--:|--:|--:|
| Node-RED | 3,118 | 111 (3.6%) | 151 (4.8%) |
| Next.js web shop example | 3,641 | 57 (1.6%) | 84 (2.3%) |

On Node-RED the 151 flags are new-uploader 58, key-woke 45, dormant 45, lines-at-once 36, young-dependency 10, provenance-dropped 5 (one release can have several).

## Per pull request: real lockfile updates

The question a team asks is "how many of my update pull requests get a flag?". `scripts/guard-history.ts` replays the last 30 commits that changed `package-lock.json` in a real repository and runs the guard on every version each one brought in, as the CI step would have that day:

| Repository | Updates with new versions | With at least one flag | Flags / new versions | Flags on versions less than 7 days old |
|---|--:|--:|--:|--:|
| Uptime Kuma (Sep to Dec 2026) | 21 | 12 | 45 / 944 | 1 |
| Jellyfin Web (Oct to Nov 2026) | 29 | 7 | 30 / 333 | 0 |

Results: `data/backtest/prs-*.json`. So a project that takes large batched updates sees a flag in about half of them, one that takes Renovate's one-package updates in about a quarter. Almost every flag (74 of 75) is on a version that had already been on npm for a week or more, past the hours to days in which attacks are live and removed. That is why the CLI and the Action count and detail only flags on versions released in the last 7 days (`--flag-age`, default 7; `--flag-age 0` counts all) and list older ones in one line each: on these 50 updates, 1 would then have shown a flag. Every attack in the backtest is checked on its own day, so this default changes none of the tables above; it does mean a malicious version that stays undetected on npm for more than a week (event-stream's did) is only listed, not counted. Pair the guard with a release-age delay.

## Limits

- The training ten shaped the signals; only the twelve held-out cases are a test, and twelve is a small sample. The noise and per-PR measurements are the honest counterweight.
- Uploader names, build records and install scripts of removed versions come from reports, not from npm.
- npm does not publish when an account gained publish rights, so "new hands" is measured by the first release, not by the grant.
- A flag is a fact about a release, never about the person behind the account.
