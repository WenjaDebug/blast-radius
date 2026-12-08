# The numbers, claim by claim

Every number here and in the [README](../README.md) is recomputed from the committed snapshots on each push ([`test/claims.test.ts`](../test/claims.test.ts), [`test/history.test.ts`](../test/history.test.ts)). A changed snapshot or query that moves a number fails the tests until the text says the new one.

## The web shop

The demo opens on Node-RED. Every claim is also worked through on a made-up web shop (175 production packages, 139 accounts) whose snapshot is small enough to check line by line (`npm run report acme-webshop`, production, Linux x64):

- **One account, almost a quarter of production.** `dougwilson` can publish code that 40 of the 175 production packages run (23%), through 4 of the 18 direct dependencies.
- **The changes that cut the most.** Replacing `next-auth`, `winston` and `express` with something that brings no new accounts takes the count from 139 to 78 (44% fewer). Each step is chosen by one Cypher query over `FIX_VIA` edges (account to the direct dependency it comes in through) and recounted by Relate on the graph without the steps before ([`src/core/fixes.ts`](../src/core/fixes.ts)). Replacements are measured, not assumed: `pino` instead of `winston` gives 124, but `fastify` instead of `express` gives 145, more than before. For accounts that come in through many dependencies at once, no small change helps, and Keyholders says so.
- **The September 2025 phishing, replayed the way npm resolves.** Only 6 production dependencies accept a malicious version; a fresh install in that window would have run the malware in 13 packages through `axios`, `sharp` and `winston`. With a committed lockfile and `npm ci`, nothing.
- **Code that runs at `npm install`.** One production package (`sharp`) has an install script; Keyholders lists who can publish it and prints the `npm approve-scripts` line that lets only it run under [npm 12](https://github.blog/changelog/2026-06-24-upcoming-breaking-changes-for-npm-v12/). On Uptime Kuma that is 6 packages and 9 accounts.
- **Most of what runs was uploaded by hand.** 145 of 175 production versions came straight from an npm account, 30 with provenance.
- **Sleeping keys.** 92 of the 139 accounts have not released any of the shop's packages in two years, or never, and can still publish them; code one of them can publish runs in 132 of the 175 packages.
- **2026 attacks, replayed.** axios (March) and ChainDrop (August) on all eight projects: a trust diff would have stopped the axios update; for ChainDrop, built with valid provenance, it stays silent, and only reach is left. [What each kind of check would have said](findings.md#the-2026-attacks-and-what-each-kind-of-check-sees).

## The release guard

When a sleeping key wakes up, or a release arrives in another unusual way, the release guard says so, as one Cypher query over every release in the graph.

- **What you see in practice.** Measured on the last 50 update pull requests of Uptime Kuma and Jellyfin Web. If the gate counts only versions less than a week old, as it does by default, then 1 of those 50 updates gets a flag.
- **What it catches.** On the day of the attack it flags 8 of the 10 real takeovers it was designed from, and 7 of 12 it had never seen, where `npm audit` flagged none. Every miss is named in the backtest.
- **The cost without the age limit.** Counting versions of any age, it flags 2 to 5 in 100 ordinary releases, which on the same 50 pull requests meant: on Uptime Kuma a flag in 12 of 21 update pull requests (Jellyfin Web: 7 of 29), almost all on versions already a week old. That is why the age limit is the default.
- **What the default gives up.** A malicious version that stays on npm unnoticed for more than a week is listed, not counted.

[The backtest, the misses and the false-alarm rate](backtest.md).

## On real projects

Measured with the CLI on 2 Dec 2026 (production, Linux x64, npm's exact write-access lists). Each link opens the same snapshot in the demo.

| Project | Packages | npm accounts | Widest reach of one account | Biggest cut from 3 replacements |
| --- | --: | --: | --- | --- |
| [Uptime Kuma](https://wenjadebug.github.io/blast-radius/?repo=louislam/uptime-kuma) | 524 | 350 | isaacs, 79 (15%) | −61: better-sqlite3, mssql, gamedig |
| [Node-RED](https://wenjadebug.github.io/blast-radius/?repo=node-red/node-red) | 385 | 169 | isaacs, 70 (18%) | −44: mqtt, node-red-admin, got |
| [OWASP Juice Shop](https://wenjadebug.github.io/blast-radius/?repo=juice-shop/juice-shop) | 511 | 388 | ljharb, 83 (16%) | −94: sqlite3, pug, winston |
| [Jellyfin Web](https://wenjadebug.github.io/blast-radius/?repo=jellyfin/jellyfin-web) | 296 | 302 | anders.ekdahl, 44 (15%) | −92: pdfjs-dist, @tanstack/react-query-devtools, sass-embedded |
| [NestJS](https://wenjadebug.github.io/blast-radius/?repo=nestjs/nest) (monorepo) | 171 | 98 | dougwilson, 50 (29%) | −17: express, fastify, fast-json-stringify |
| [Outline](https://wenjadebug.github.io/blast-radius/?repo=outline/outline) (Yarn 4) | 1,321 | 726 | isaacs, 224 (17%) | −100: vite-plugin-pwa, @aws-sdk/lib-storage, @dotenvx/dotenvx |
| [Excalidraw](https://wenjadebug.github.io/blast-radius/?repo=excalidraw/excalidraw) (pnpm) | 347 | 205 | fb, 74 (21%) | −119: vite-plugin-html, firebase, sass |

[`stores/projects.rl`](../stores/projects.rl) holds five of them in one graph: 37 accounts can publish code that runs in all five ([details](findings.md#on-real-projects)).

**Beyond one project: the small world in 2026.** Repeating the 2019 measurement of Zimmermann et al. on npm's 17,124 high-impact packages, in one Relate store: **9 accounts can publish into half of them** (a different population: in 2018, 20 maintainers reached more than half of all 676,539 package names, so the two are not a trend). [The study, the method and the caveats](small-world.md).

## In CI and before an install

The **trust diff** puts both lockfiles into one Relate graph, and the run fails when an update adds an account (on Uptime Kuma's last 30 lockfile changes, it would have stopped 3). The **GitHub Action** keeps one comment per pull request with the new accounts and the chain each comes through; [pull request #1](https://github.com/WenjaDebug/blast-radius/pull/1) shows it live. `--add <package>` answers before `npm install`, `--replace old=new` measures a replacement, `--takeover <account>` plays out a takeover in a transaction and rolls it back, and `--mcp` serves all of it to a coding agent. Everything is in [cli.md](cli.md).

**Many projects at once.** `keyholders org <lockfile> <lockfile> …` puts several projects into one Relate graph, where a shared package is one node. On 29 open-source projects, no account can publish into all of them and six reach 28. [org.md](org.md)

**For coding agents: a hook, not a hint.** [`hooks/pre-install.mjs`](../hooks/pre-install.mjs) runs before an agent's shell command. When the command adds a package, it asks the graph first and can stop the install ([setup and details](cli.md)):

```text
$ cd public/examples/acme-webshop
$ echo '{"tool_input":{"command":"npm install left-pad"}}' | KEYHOLDERS_MAX_NEW_ACCOUNTS=0 node ../../../hooks/pre-install.mjs
Keyholders blocked this install: left-pad would add more than 0 npm accounts that can publish code this project runs.
Keyholders: what npm install left-pad would change for acme-webshop (in production)
Trust diff: 139 -> 141 accounts (2 added, 0 gone), 175 -> 176 packages.
New accounts that can publish code you run:
  + stevemao               can publish left-pad; reach 1
  + westlac                can publish left-pad; reach 1
Ask the user before installing it.                                  (exit code 2)
```

## What other tools see, question by question

| Question | `npm ls` | `npm audit` | Keyholders |
| --- | --- | --- | --- |
| What is installed, and why? | yes | no | yes, as chains in a graph |
| Known vulnerabilities in installed versions | no | yes | no (see Relate's [cookbook recipe](https://relatedb.ai/cookbook/dependency-blast-radius/)) |
| Which accounts can publish code you run, and how far each reaches | no | no | yes |
| Which dependencies to replace to cut the most accounts | no | no | yes |
| Who uploaded the versions you run, with or without provenance | no | no | yes |
| Whether a malicious release would reach you, through which version range | no | only after an advisory exists | yes, for any package and version |
| Which accounts an update adds | no | no | yes (trust diff, CI gate) |
| Which keys have not been used in years, and a new version released in an unusual way | no | no | yes (sleeping keys, release guard) |

## Questions a judge might ask

**Isn't this `npm ls`?** `npm ls` lists packages. It does not know who can publish them, which is the question here.

**Why a graph database for a dependency tree?** Because the question is not about the tree. It joins accounts to packages along chains of any length, `(:Person)-[:MAINTAINS]->(:Package)<-[:DEPENDS_ON]-+(project)`, and then changes the graph and asks again: the trust diff puts two lockfiles in one graph, the fix plan recounts after each removal, the replay follows version ranges, and a takeover is written into the graph and rolled back. One store answers the page, the CLI, CI, Neo4j Browser and coding agents.

**Does the graph make a coding agent more accurate?** No. In our own [agent evaluation](../eval/README.md), an agent with a shell, the lockfile and the npm registry answered about as accurately as the same agent with the graph. Plain reachability is a short loop in any language. The case for Relate is the product: one store behind every surface, questions stated in one line, and "what if" as a write that is rolled back.

**Would it have caught the axios takeover?** It detects nothing, by design. On the update that mattered, the trust diff lists the facts: one new package, `plain-crypto-js`, and one new account that can publish it. With `max-new-accounts: 0` the pull request fails, and under npm 12 the new package's install script would not run unless approved.

**Why can the page and the CLI show different numbers?** The example projects carry snapshots of npm's exact write-access lists, so they match the CLI. For a project you paste or drop, the browser can only read the maintainers listed on each package's latest release; the CLI reads npm's exact write-access list. Details in [maintainer-sources.md](maintainer-sources.md).
