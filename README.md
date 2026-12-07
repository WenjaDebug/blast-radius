# Keyholders

[![CI](https://github.com/WenjaDebug/blast-radius/actions/workflows/ci.yml/badge.svg)](https://github.com/WenjaDebug/blast-radius/actions/workflows/ci.yml)

**Who can ship code into your app?** Every npm package you install comes with the accounts that can publish its next version. If one of them is taken over tomorrow, what in your project runs the attacker's code, through which chain, and which change would cut the most of that trust?

Keyholders turns a lockfile into one graph of packages *and the npm accounts that can publish them*, stores it in [Relate](https://relatedb.ai) (Neo4j's embedded graph database, compiled to WebAssembly), and answers with Cypher, entirely in your browser. No account, no API key, no server.

**Live demo: https://wenjadebug.github.io/blast-radius/** · Built for the [Relate by Neo4j Hackathon](https://relate.devpost.com/) (Nov 11 to Dec 11, 2026).

<img src="docs/demo.gif" width="900" alt="The first screen on Node-RED, in motion: 169 npm accounts can publish code that it runs in production. The graph plays out the takeover of one account (the packages it can publish in amber, the 70 packages that would run its code in red), then the replay of the September 2025 phishing, an unused key, the fix plan and the Cypher behind the view.">

As a still image: [docs/first-screen.png](docs/first-screen.png).

## In 60 seconds

1. Open the **[live demo](https://wenjadebug.github.io/blast-radius/)**. A real project, Node-RED, loads by itself from a dated snapshot (385 production packages, 169 accounts), with the account that reaches furthest drawn as a graph.
2. Tap another real project (Uptime Kuma, OWASP Juice Shop, Jellyfin Web, NestJS, Outline, Excalidraw) or the made-up example web shop (175 production packages, 139 accounts), or paste any public GitHub repository, such as `github.com/hoppscotch/hoppscotch`, or just a package name such as `express`: without a lockfile, Keyholders resolves the dependencies the way a fresh `npm install` would. Monorepos get a workspace picker. Or drop your own lockfile (npm, pnpm, Yarn or Bun): it never leaves the browser.
3. Click **Replay a real attack** to run the September 2025 npm phishing on that graph, pick an account in the **Accounts** or **Keys** tab to watch what a takeover would reach, open the **Cypher** tab for the queries behind the view, and use **Ask the graph** at the end of the page for your own Cypher (read-only, with `PROFILE`).

If npm rate-limits the browser, Keyholders keeps going: it waits as npm asks, retries the misses slowly, and fills in from a bundled snapshot of about 10,000 package names, saying how many came from it.

## What other tools see

On Node-RED, the project the demo opens with, and on 22 real npm takeovers since 2018: 10 the release guard was built on and 12 it was not ([backtest](docs/backtest.md)):

| | `npm ls` | `npm audit` | Keyholders |
| --- | --- | --- | --- |
| Accounts that can publish code Node-RED runs in production | not shown | not shown | 169, each with its reach and its chains |
| Accounts that publish none of its 57 direct dependencies, so only the chains show them | not shown | not shown | 87 of the 169 |
| What one taken-over account would reach | not shown | not shown | up to 70 of 385 packages, drawn |
| Accounts whose key has not been used on this code in two years, or ever | not shown | not shown | 114 of the 169 |
| Real takeovers flagged on the day of the malicious release | none | none (an advisory came later) | 7 of the 12 the guard was not built on, 8 of the 10 it was built on; every miss is named |

<details>
<summary>The full comparison, question by question</summary>

| Question | `npm ls` | `npm audit` | Keyholders |
| --- | --- | --- | --- |
| What is installed, and why? | yes | no | yes, as chains in a graph |
| Known vulnerabilities in installed versions | no | yes | no (see Relate's [cookbook recipe](https://relatedb.ai/cookbook/dependency-blast-radius/)) |
| Which accounts can publish code you run, and how far each reaches | no | no | yes |
| Which dependencies to replace to cut the most accounts | no | no | yes |
| Who uploaded the versions you run, with or without provenance | no | no | yes |
| Whether a malicious release would reach you, through which request range | no | only after an advisory exists | yes, for any package and version |
| Which accounts an update adds | no | no | yes (trust diff, CI gate) |
| Which keys have not been used in years, and a new version released in an unusual way | no | no | yes (sleeping keys, release guard) |

</details>

## For judges

| Criterion | Where to look |
| --- | --- |
| Relate and connected context | Relate as WebAssembly in a worker, the native Node.js client, committed `.rl` stores, explicit transactions for a rolled-back takeover, `relate serve` over Bolt, HTTP and MCP. Accounts and packages are one graph. [How it uses Relate](#how-it-uses-relate) |
| Functionality | The [live demo](https://wenjadebug.github.io/blast-radius/), a CLI that runs with one `npx` line, a GitHub Action, an MCP server for coding agents. npm, pnpm and Yarn lockfiles, monorepos. Tests and CI on every push. |
| Usefulness | A [fix plan computed from the graph](#what-it-tells-you): which dependencies to replace to cut the most accounts, recounted by Relate after each step. A [CI gate](docs/cli.md) for updates that add accounts. [Seven real projects](#on-real-projects). |
| Documentation | This page, then [docs/](docs/): [CLI, CI and agents](docs/cli.md), [Relate in depth](docs/relate.md), [findings](docs/findings.md), [small world 2026](docs/small-world.md), [limitations](docs/limitations.md), [agent evaluation](eval/README.md), [AGENTS.md](AGENTS.md). Every number on this page is recomputed from the committed snapshots on each push ([`test/claims.test.ts`](test/claims.test.ts)). |
| Creativity | The people layer on top of the package graph: who can publish, who actually uploaded, which dependency alone brings which accounts, and what a takeover would do, played out in a transaction and rolled back. And the same question for npm as a whole: [9 accounts reach half of its high-impact packages](docs/small-world.md), eight years after the data of Zimmermann et al., who measured it for all of npm. |

## What it tells you

The demo opens on Node-RED: 169 accounts, one of which reaches 70 of 385 production packages; replacing `mqtt`, `node-red-admin` and `got` would cut 44 accounts; 114 keys are unused. Every claim is also worked through on a made-up web shop whose snapshot is small enough to check line by line in the tests (`npm run report acme-webshop`, production, Linux x64):

<details>
<summary><b>The web shop, claim by claim</b> (one account reaches a quarter of production, the fix plan, the 2025 phishing, install scripts, provenance, sleeping keys and the release guard, the 2026 attacks)</summary>

- **One account, almost a quarter of production.** `dougwilson` can publish code that 40 of the 175 production packages run (23%), through 4 of the 18 direct dependencies.
- **The changes that cut the most.** Replacing `next-auth`, `winston` and `express` with something that brings no new accounts takes the count from 139 to 78 (44% fewer). Each step is chosen by one Cypher query over `FIX_VIA` edges (account to the direct dependency it comes in through) and recounted by Relate on the graph without the steps before ([`src/core/fixes.ts`](src/core/fixes.ts)). Replacements are measured, not assumed: `pino` instead of `winston` gives 124, but `fastify` instead of `express` gives 145, more than before. For accounts that come in through many dependencies at once, no small change helps, and Keyholders says so.
- **The September 2025 phishing, replayed the way npm resolves.** Only 6 production requests accept a malicious version; a fresh install in that window would have run the malware in 13 packages through `axios`, `sharp` and `winston`. With a committed lockfile and `npm ci`, nothing.
- **Code that runs at `npm install`.** One production package (`sharp`) has an install script; Keyholders lists who can publish it and prints the `npm approve-scripts` line that lets only it run under [npm 12](https://github.blog/changelog/2026-06-24-upcoming-breaking-changes-for-npm-v12/). On Uptime Kuma that is 6 packages and 9 accounts.
- **Most of what runs was uploaded by hand.** 145 of 175 production versions came straight from an npm account, 30 with provenance.
- **Sleeping keys.** 92 of the 139 accounts have not released any of the shop's packages in two years, or never, and can still publish them; code one of them can publish runs in 132 of the 175 packages. When such a key wakes up, the **release guard** says so, as one Cypher query over every release in the graph: on the day of the attack it flags 8 of the 10 real takeovers it was built on, and 7 of 12 it was not built on, where `npm audit` flagged none. The cost: it flags 2 to 5 in 100 ordinary releases, which in the last 30 lockfile updates of Uptime Kuma meant a flag in 12 of 21 update pull requests (Jellyfin Web: 7 of 29), almost all on versions already a week old. So by default the gate counts only versions less than a week old: then 1 of those 50 updates gets a flag. [The backtest, the misses and the false-alarm rate](docs/backtest.md).
- **2026 attacks, replayed.** axios (March) and ChainDrop (August) on all eight projects: a trust diff would have stopped the axios update; for ChainDrop, built with valid provenance, it stays silent, and only reach is left. [What each kind of check would have said](docs/findings.md#the-2026-attacks-and-what-each-kind-of-check-sees).

</details>

**Beyond one project: the small world in 2026.** Repeating the 2019 measurement of Zimmermann et al. on npm's 17,124 high-impact packages, in one Relate store: **9 accounts can publish into half of them** (a different population: in 2018, 20 maintainers reached more than half of all 676,539 package names, so the two are not a trend). [The study, the method and the caveats](docs/small-world.md).

More, including dev tools and the Shai-Hulud worm, in [docs/findings.md](docs/findings.md).

### On real projects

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

[`stores/projects.rl`](stores/projects.rl) holds five of them in one graph: 37 accounts can publish code that runs in all five ([details](docs/findings.md#on-real-projects)).

## In CI and before an install

```sh
K=https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/52b30441e14e66cd49f94a7075569d6f9a9a65ad   # one pinned commit of this repository
npx -y $K package-lock.json        # or owner/name, or a package name such as express
npx -y $K package-lock.json --diff git:origin/main --max-new-accounts 0
```

No network needed to try it on a clone: `npm run keyholders -- public/examples/node-red/package-lock.json --offline` reads the accounts, publish facts and release history from the snapshot next to the lockfile.

The first line prints the answers and the fix plan and writes the graph to a `.rl` store. The second is a **trust diff**: both lockfiles go into one Relate graph, and the run fails when an update adds an account (on Uptime Kuma's last 30 lockfile changes, it would have stopped 3). The **GitHub Action** keeps one comment per pull request with the new accounts and the chain each comes through; [pull request #1](https://github.com/WenjaDebug/blast-radius/pull/1) shows it live. `--add <package>` answers before `npm install`, `--replace old=new` measures a replacement, `--takeover <account>` plays out a takeover in a transaction and rolls it back, and `--mcp` serves all of it to a coding agent. Everything is in [docs/cli.md](docs/cli.md).

**Many projects at once.** `keyholders org <lockfile> <lockfile> …` puts several projects into one Relate graph, where a shared package is one node. On 29 open-source projects, no account can publish into all of them and six reach 28. [docs/org.md](docs/org.md)

**For coding agents: a hook, not a hint.** [`hooks/pre-install.mjs`](hooks/pre-install.mjs) runs before an agent's shell command. When the command adds a package, it asks the graph first and can stop the install ([setup and details](docs/cli.md)):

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

## How it uses Relate

The browser runs `@relate/relate-wasm` in a Web Worker; the CLI uses the native client and writes single-file stores that `relate serve` puts behind Bolt, HTTP and MCP. The graph answers are Cypher queries, listed in [`src/core/graphdb.ts`](src/core/graphdb.ts), [`guard.ts`](src/core/guard.ts), [`fixes.ts`](src/core/fixes.ts) and [`keys.ts`](src/core/keys.ts), and in the **Cypher** tab on the page. Two inputs are prepared in TypeScript before they go in: semver range checks, and the creation dates of newly added dependencies (young-dependency).

- **Mode.** Embedded twice and served once: in memory in the browser (WASM in a Web Worker), as a single-file `.rl` store written by the native Node.js client in the CLI and in CI, and that same file behind `relate serve` for Bolt, HTTP and MCP.
- **Why this mode.** A lockfile is private, so the database runs where the file already is. Nothing is uploaded, there is no server, and a project's graph loads in under a second. The file store lets anyone query the same graph without running the app.
- **What the graph models.** Packages, the requests between them with their version ranges, and the npm accounts: who can publish the next version, who uploaded the one you run, and when each account last released it.

```
(:Person)-[:MAINTAINS]->(:Package)<-[:DEPENDS_ON {range, kind}]-(:Package)   // can publish the next version
(:Person)-[:PUBLISHED]->(:Package)                                         // uploaded the version you run
(:Person)-[:RELEASED {first, last, releases, attested}]->(:Package)        // release history: is the key in use?
```

| Relate feature | What Keyholders uses it for | Where | Docs |
| --- | --- | --- | --- |
| WASM build in a Web Worker | The whole graph lives in the browser; the lockfile never leaves it | [`src/worker/db.worker.ts`](src/worker/db.worker.ts) | [docs](https://relatedb.ai/docs/guides/embed/browser/) |
| Cypher 25 quantified paths, `ANY SHORTEST` / `ALL SHORTEST` | Blast radius, chains from an account to your app, the account focus view | [`src/core/graphdb.ts`](src/core/graphdb.ts) | [docs](https://relatedb.ai/docs/reference/cypher/patterns/) |
| `CALL (x) { ... }` subqueries, `OPTIONAL CALL`, `EXISTS { ... }` | Ranking every account and every direct dependency in one statement each | [`src/core/graphdb.ts`](src/core/graphdb.ts) | [docs](https://relatedb.ai/docs/reference/cypher/composing-clauses/) |
| Range indexes and a `FULLTEXT` index, `SEARCH ... SCORE AS` | Fast lookups by key and account; the package search box | [`src/core/graphdb.ts`](src/core/graphdb.ts) | [docs](https://relatedb.ai/docs/guides/cypher/full-text-and-hybrid-search/) |
| `PROFILE` | The console shows the executed plan: operators, rows, db hits, time | [`src/App.tsx`](src/App.tsx) | [docs](https://relatedb.ai/docs/reference/cypher/explain-and-profile/) |
| `renderResult`, `isWasmTrap` | Any console result with nodes or paths is drawn as a graph; a trapped instance is replaced | [`src/worker/db.worker.ts`](src/worker/db.worker.ts) | [docs](https://relatedb.ai/docs/reference/api/wasm/) |
| Native Node.js client | The `keyholders` CLI builds the same graph and writes it to a file | [`src/cli/relate-node.ts`](src/cli/relate-node.ts) | [docs](https://relatedb.ai/docs/guides/embed/node/) |
| Single-file `.rl` store | `stores/acme-webshop.rl` and every `<project>.rl` the CLI writes | [`stores/`](stores/) | [docs](https://relatedb.ai/docs/reference/storage/formats/) |
| Read-only open | The committed store is opened read-only by tests and examples | [`test/store.test.ts`](test/store.test.ts) | [docs](https://relatedb.ai/docs/guides/storage/read-only-and-follow/) |
| One graph for two lockfiles: property patterns inside quantified paths (`-[:DEPENDS_ON {after: true}]->+`) | The trust diff: new accounts and the chain each one comes in through | [`src/core/diff.ts`](src/core/diff.ts) | [docs](https://relatedb.ai/docs/reference/cypher/patterns/) |
| `relate serve` over Bolt | The store in Neo4j Browser and any Neo4j driver: [one command and four queries to paste](docs/neo4j-browser.md) | [in docs/relate.md](docs/relate.md#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/bolt/) |
| HTTP Query API | The store from `curl` or any HTTP client | [in docs/relate.md](docs/relate.md#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/http-query-api/) |
| MCP server | A coding agent asks the graph before it adds a dependency | [in docs/relate.md](docs/relate.md#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/mcp/) |
| Explicit transactions (`begin` / `rollback`) in the native client | `--takeover` writes an attack into the graph, answers with Cypher, and rolls it back; the store is unchanged | [`src/core/takeover.ts`](src/core/takeover.ts) | [docs](https://relatedb.ai/docs/guides/embed/node/) |
| Temporal types (`datetime`, `duration`) | Each account's last release as a Relate datetime; one statement marks every key `active`, `asleep` or `never` | [`src/core/keys.ts`](src/core/keys.ts) | [docs](https://relatedb.ai/docs/reference/cypher/) |

The graph model, the key queries, the Neo4j Browser and driver transcripts and why it runs in the browser: [docs/relate.md](docs/relate.md).

## Questions a judge might ask

**Isn't this `npm ls`?** `npm ls` lists packages. It does not know who can publish them, which is the question here; see [what other tools see](#what-other-tools-see).

**Why a graph database for a dependency tree?** Because the question is not about the tree. It joins accounts to packages along chains of any length, `(:Person)-[:MAINTAINS]->(:Package)<-[:DEPENDS_ON]-+(project)`, and then changes the graph and asks again: the trust diff puts two lockfiles in one graph, the fix plan recounts after each removal, the replay follows version ranges, and a takeover is written into the graph and rolled back. One store answers the page, the CLI, CI, Neo4j Browser and coding agents. Plain reachability alone would not need it: that is a short loop in any language, and the [agent evaluation](eval/README.md) reports honestly where the graph helps a coding agent and where it does not.

**Would it have caught the axios takeover?** It detects nothing, by design. On the update that mattered, the trust diff lists the facts: one new package, `plain-crypto-js`, and one new account that can publish it. With `max-new-accounts: 0` the pull request fails, and under npm 12 the new package's install script would not run unless approved.

**Why can the page and the CLI show different numbers?** The example projects carry snapshots of npm's exact write-access lists, so they match the CLI. For a project you paste or drop, the browser can only read the maintainers listed on each package's latest release; the CLI reads npm's exact write-access list. Details in [docs/maintainer-sources.md](docs/maintainer-sources.md).

## Setup

Node.js 22 or newer. No keys, no accounts, no database to start.

```sh
git clone https://github.com/WenjaDebug/blast-radius.git && cd blast-radius
npm install
npm test        # all tests pass, including the check of every number in this README
npm run dev     # the page at http://localhost:5173
```

Other scripts are in [AGENTS.md](AGENTS.md).

## Limitations, in short

For a project you bring yourself, the browser counts the maintainers listed on each package's latest release, the CLI npm's exact write-access list (the browser cannot reach it), so the page can show more accounts than the CLI; the bundled examples use the exact lists. Everything is resolved for one machine (Linux x64). The blast radius is structural: who *would* run a package's code, not whether a version is vulnerable. All of it: [docs/limitations.md](docs/limitations.md).

## Tools and AI use

Relate (`@relate/relate-wasm` 1.5.0, `@relate/relate`, the `relate` CLI), React, Vite, TypeScript, Cytoscape.js, `semver`, `yaml`, `tsx`; data from the public npm registry and GitHub. Built with the help of AI coding assistants, directed and reviewed by the author; the submission description says how.

## License

MIT
