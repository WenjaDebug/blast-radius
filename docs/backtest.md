# Sleeping keys and the release guard, tested on real takeovers

Keyholders asks *who* can ship code into your app. This page asks the next question: **how is each of those keys used, and would that have told you anything on the day of a real attack?**

## What is in the graph

For every package you install, npm's public record lists every version ever released, when, and by which account (`_npmUser`), and whether it came with a build record (provenance or trusted publishing). Keyholders reads it and adds it to the Relate graph:

```
(:Person)-[:RELEASED {first, last, releases, attested}]->(:Package)   // the account released this package between first and last
(:Person {keyState, lastRelease})                                     // 'active', 'asleep' or 'never', as of the snapshot date
(:Package {created, lastRelease, releases})
```

`keyState` is set by one Cypher statement with Relate's temporal types (`last < datetime($asOf) - duration({years: 2})`), so the console can ask `MATCH (m:Person {keyState: 'asleep'})-[:MAINTAINS]->(p) RETURN m.name, p.name` directly. Code: [`src/core/history.ts`](../src/core/history.ts), [`src/core/keys.ts`](../src/core/keys.ts).

## Sleeping keys

An account is **asleep** here when it can publish a package you run but has not released any of your packages for two years, and **never** when it has not released any of them at all. Its key still works.

On Node-RED (production, snapshot of 6 Dec 2026): **114 of the 169 accounts** that can publish code Node-RED runs are asleep (78) or have never released any of its packages (36). Code that one of them can publish runs in **207 of the 385 packages**. The CLI prints them by reach, and the packages where *every* key is asleep and nothing was released for two years: the pattern of `coa` and `rc`, whose accounts were taken over in November 2021 after three years of silence.

Asleep *here* does not mean inactive on npm: the account may release other packages every week. The data says only that this key has not been used on your packages.

## The release guard

When an update brings a new version, the guard compares it with its package's own history. Four facts, each checkable on npm, none a verdict:

| Signal | The new version... | Real case |
|---|---|---|
| `provenance-dropped` | came without the build record the release before it on the same line had | axios 1.14.1, nx 21.5.0 |
| `new-uploader` | was uploaded by an account that never released the package before, or first did less than 90 days ago on a package older than two years | event-stream 3.3.6, wrap-ansi 9.0.1 |
| `key-woke` | was uploaded by an account whose last release of this package is two years old or more | chalk 5.6.1 (last by that account: 2017) |
| `dormant` | is the first release after two years or more of silence | coa 2.0.3, rc 1.2.9, is 3.3.1 |

In CI: `keyholders package-lock.json --diff git:origin/main --max-flagged-releases 0`. For a coding agent: the `check_release` MCP tool, and `trust_diff_install` now includes the guard.

## Backtest: ten real takeovers, 2018 to 2026

Each malicious release is checked against the releases of its package *before* the attack, with npm's own record (the attacker's other releases in the same attack are left out of the history). npm removes a malicious version's document, so who uploaded it and whether it had a build record come from the public reports linked in [`src/data/takeovers.ts`](../src/data/takeovers.ts); where no report names the uploader, the two uploader signals cannot fire. Reproduce offline: `npx tsx scripts/backtest.ts -v` (the histories are committed in [`data/backtest/logs.json`](../data/backtest/logs.json); `fetch` refreshes them).

| Takeover | Date | Malicious releases | Flagged by the guard | Signals |
|---|---|--:|--:|---|
| eslint-scope | 2018-07-12 | 2 | 0 | none |
| event-stream | 2018-09-09 | 1 | 1 | new-uploader 1, young-dependency 1 |
| ua-parser-js | 2021-10-22 | 3 | 3 | lines-at-once 2, install-script-added 3 |
| coa and rc | 2021-11-04 | 9 | 9 | dormant 9, lines-at-once 5, install-script-added 9 |
| eslint-config-prettier and is | 2025-07-18 | 11 | 9 | provenance-dropped 5, lines-at-once 3, install-script-added 4, dormant 2 |
| nx (s1ngularity) | 2025-08-26 | 8 | 8 | provenance-dropped 8, lines-at-once 7 |
| chalk, debug and 18 more | 2025-09-08 | 19 | 15 | key-woke 9, dormant 8, new-uploader 6 (1 more release with no time on npm left out) |
| @ctrl/tinycolor (Shai-Hulud) | 2025-09-15 | 2 | 2 | install-script-added 2 |
| axios | 2026-03-31 | 2 | 2 | lines-at-once 1, young-dependency 2, provenance-dropped 1 |
| keyv, cacheable and 28 more (ChainDrop) | 2026-08-04 | 30 | 0 | none |

**The guard would have flagged at least one malicious release in 8 of the 10 takeovers, and 49 of their 87 malicious releases.** For comparison, on the day each release appeared:

| Check | Takeovers it would have flagged on the day |
|---|---|
| `npm audit` | 0 of 10: an advisory comes after someone notices |
| Trust diff (an update adds an account; the existing Keyholders gate) | axios (the new `plain-crypto-js` account) |
| Release guard | 6 of 10 |

What it misses, and why:

- **ua-parser-js** (2021), **eslint-scope** (2018): the maintainer's own, active account published as usual. Nothing in the history was unusual.
- **@ctrl/tinycolor** (Shai-Hulud, 2025): the package had been quiet for 520 days, under the two-year threshold. A one-year threshold would catch it, and flag about 1.5 times as many ordinary releases (measured on Node-RED).
- **ChainDrop** (2026): built and published by the project's own workflow, with valid provenance. No history-based check can see it; only reach and a release-age delay help (see [findings](findings.md#the-2026-attacks-and-what-each-kind-of-check-sees)).

## Noise: how often it flags ordinary releases

Every non-prerelease version released between 1 Jan and 1 Dec 2026 of every package in the example lockfiles (dev tools included), checked the same way (`npx tsx scripts/backtest.ts noise <example>`, results in `data/backtest/`):

| Lockfile | Releases in 2026 | Flagged | Share |
|---|--:|--:|--:|
| Node-RED | 3,124 | 111 | 3.6% |
| Next.js web shop example | 3,646 | 57 | 1.6% |

So roughly one updated version in 30 to 60 gets a line in the pull request. Most flagged releases are harmless (a maintainer returning after a break, a new co-maintainer, a release from a laptop instead of CI). The guard is a reason to look, not a reason to block; `--max-flagged-releases` makes it blocking for teams that want that.

## Limits

- The backtest's attacks are known to us *because* they happened; the thresholds (two years, 90 days) were chosen after seeing the qix and coa cases, so this is not a blind test. The noise measurement is the honest counterweight.
- Uploader names of removed versions come from reports, not from npm.
- npm does not publish when an account gained publish rights, so "new hands" is measured by the first release, not by the grant.
