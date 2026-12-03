# Small world, 2026: nine accounts reach half of npm's high-impact packages

In 2019, Zimmermann et al. measured how few npm accounts could put code into most of npm ("Small World with High Risks", USENIX Security 2019, [paper](https://www.usenix.org/conference/usenixsecurity19/presentation/zimmerman)). Their data ends in April 2018. Since then npm added provenance (2023), trusted publishing (2025), revoked classic tokens ([December 2025](https://github.blog/changelog/2025-12-09-npm-classic-tokens-revoked-session-based-auth-and-cli-token-management-now-available/)) and blocked dependency install scripts by default ([npm 12](https://github.blog/changelog/2026-06-24-upcoming-breaking-changes-for-npm-v12/), July 2026). Did the small world get bigger?

We rebuilt their measurement with the same definitions on the packages that matter most today, in one Relate store, on 3 December 2026.

| | Zimmermann et al. (start of 2018) | Keyholders (3 Dec 2026) |
|---|---|---|
| Packages | all 676,539 package names | npm's 17,124 **high-impact** packages (a million downloads a week, or 500 dependents) and everything they depend on: 21,926 names |
| Accounts that reach half of them, greedy | **20** maintainers reach more than half of the ecosystem | **9** accounts reach 8,676 of 17,124 (50.7%) |
| Accounts that each reach more than 1,000 | 391 reached more than 10,000 (of 676,539) | 94 reach more than 1,000 (of 17,124); 19 reach more than a tenth |
| Installing one package brings, on average | 79 packages and 39 maintainers ("popular packages rely on only 20") | 19 packages and 23 accounts (median 2 and 5; 6,215 have no dependencies at all) |

**The same method.** Package names as nodes, `dependencies` of each package as edges (dev dependencies excluded), the accounts listed on a package as the ones who can publish it, and an account's reach as every package that depends on one of its packages, directly or through a chain (their Definitions 3.1 to 3.8). The "half" is found the way they found it: greedily, adding the account that reaches the most packages not yet reached (their Def. 3.8, maximum coverage; greedy is an approximation, as they say). After the greedy step, Relate recounts what the nine accounts reach with one query, and the recount is the number in the table: 8,676.

**Not the same population.** Their "half of the ecosystem" is half of all package names, including the long tail nobody installs. Ours is half of the 17,124 packages npm itself calls high-impact, so the two numbers are not a trend line. What they share is the shape: a handful of accounts reach most of what is installed, and it has not changed in eight years.

## The nine accounts

| Step | Account | High-impact packages reached, together |
|---|---|---|
| 1 | sindresorhus | 3,352 |
| 2 | types | 5,327 |
| 3 | microsoft1es | 6,324 |
| 4 | isaacs | 7,026 |
| 5 | hzoo | 7,431 |
| 6 | ljharb | 7,811 |
| 7 | mathias | 8,158 |
| 8 | jonschlinkert | 8,425 |
| 9 | tootallnate | 8,676 |

`types` and `microsoft1es` are automation accounts (the DefinitelyTyped publisher and a Microsoft release account). A stolen token of a bot counts the same as a phished person. Naming an account here says nothing about the people behind it: it says where a single takeover would reach furthest, which is why these accounts deserve the strongest protection npm offers.

## One account alone

8,127 of the 17,124 high-impact packages (47%) list a single account that can publish them, spread over 2,660 accounts; 6,717 of those were last released straight from that account rather than through trusted publishing. For them, one phished login or one leaked token is the whole defence. (Zimmermann et al. counted 2.83 maintainers on average for the top 5,000 packages over their lifetime; this counts the accounts listed today.)

## Did trusted publishing change it?

Partly. The latest release of 4,782 of the 17,124 high-impact packages (28%) came through trusted publishing, 4,937 with provenance. Of the 2,955 packages the nine accounts can publish, 183 (6%) were last released through trusted publishing; the rest were uploaded straight from an account. A package released through trusted publishing can still be published from an account unless its maintainers also turn off token publishing, and ChainDrop (August 2026, [Microsoft's analysis](https://www.microsoft.com/en-us/security/blog/2026/08/04/chaindrop-supply-chain-compromise-anatomy-self-propagating-worm/), [replay](findings.md#the-2026-attacks-and-what-each-kind-of-check-sees)) showed that a release built by the project's own workflow, with valid provenance, can still be malicious. 171 high-impact packages run an install script, which npm 12 now blocks by default.

## Reproduce it

```sh
npx tsx scripts/small-world/build.ts          # builds small-world-2026.rl from the committed data, about a minute
```

The data is committed in [`data/small-world/`](../data/small-world/): the high-impact names (the `top` list of the `npm-high-impact` package, version 1.13.0, 8 June 2026), and for each of the 24,781 names npm was asked about, its latest version, its `dependencies`, the accounts listed on it, and how it was published (`rows.jsonl.gz`, no e-mail addresses). [`scripts/small-world/fetch.ts`](../scripts/small-world/fetch.ts) asked npm for them on 3 December 2026 (one request per name, `/<name>/latest`); 214 high-impact names and 2,641 dependencies have no release on npm today (unpublished, or removed spam) and are left out. [`summary.json`](../data/small-world/summary.json) holds every number on this page, and the live demo shows each account's reach across npm next to its reach in your project ([`public/small-world-reach.json`](../public/small-world-reach.json), accounts that reach 50 or more).

Then ask the store yourself, for example who reaches the most of what `sindresorhus` does not:

```sh
relate --database small-world-2026.rl --read-only "MATCH (p:Person {name: 'ljharb'})-[:MAINTAINS]->(k) MATCH ANY SHORTEST (h:Package)-[:DEPENDS_ON]->*(k) WHERE h.highImpact RETURN count(DISTINCT h)"
```

**Limits.** Latest releases only, by name, the way the 2019 study counted (an installed project resolves ranges and may run older versions; the rest of Keyholders works on exact lockfiles). The accounts are the ones listed on each package's latest release, as the browser sees them; npm's exact write-access lists can differ slightly ([maintainer sources](maintainer-sources.md)). `optionalDependencies` and peer dependencies are left out, as in the paper.
