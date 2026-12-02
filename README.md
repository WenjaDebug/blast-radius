# Keyholders

**Who can ship code into your app?** Every npm package you install comes with the accounts that can publish its next version. If one of them is taken over tomorrow, what in your project runs the attacker's code, and through which chain?

Keyholders turns a `package-lock.json` into a graph of packages *and the accounts that can publish them*, stores it in [Relate](https://relatedb.ai) (Neo4j's embedded graph database, compiled to WebAssembly), and answers that question with Cypher, entirely in your browser.

> Built for the [Relate by Neo4j Hackathon](https://relate.devpost.com/) (Nov 11 to Dec 11, 2026).

<img src="docs/replay.png" width="800" alt="Replay of the September 2025 npm phishing on the example web shop: three direct dependencies (axios, sharp, winston) carry the malware from four compromised packages (amber) into 13 packages that run it (red).">

## For judges

| Criterion | Where to look |
| --- | --- |
| Relate and connected context | [How it uses Relate](#how-it-uses-relate): Relate as WebAssembly in a worker, the native Node.js client, a committed `.rl` store, and `relate serve` (Bolt, HTTP, MCP) on that store. Accounts and packages are one graph: `MAINTAINS`, `PUBLISHED`, `DEPENDS_ON {range}`. |
| Functionality | The [live demo](https://wenjadebug.github.io/blast-radius/) (no install), [the CLI](#from-the-command-line) (`npx`, no clone), 87 tests in `test/`, CI on every push. Reads npm, pnpm and Yarn lockfiles. |
| Usefulness | Any public GitHub project by link, [five real projects](#on-real-projects) one tap away, [what `npm ls` and `npm audit` cannot see](#what-npm-ls-and-npm-audit-cannot-see), a trust diff for updates that can fail CI, and the defence that would have stopped the September 2025 attack. |
| Agent evaluation | [eval/](eval/README.md): fixed questions on 3 real lockfiles, the same agent with the graph over MCP vs. with the lockfile, npm CLI and registry. Honest result: both are accurate (set A 30/30 vs. 27/30; set B, written afterwards and committed before it ran, 13/14 each). The graph is faster where maintainer data is needed, because it already holds it, and it lets an agent without a shell or network answer at all. One graph run was lost to a runaway query, so `--mcp` now limits every query; the baseline taught us about bundled dependencies. Prompts, truth (computed without Relate) and all transcripts are committed; [what the graph is and is not good for](eval/README.md#in-short-what-the-graph-is-and-is-not-good-for). |
| Documentation | This file, [AGENTS.md](AGENTS.md) for coding agents, [docs/mcp-agent.md](docs/mcp-agent.md) (an agent answering over MCP), every query in [`src/core/graphdb.ts`](src/core/graphdb.ts) and behind "Show the Cypher" on the page. |
| Creativity | The people layer: who can publish, who actually uploaded, which dependency brings in accounts nothing else does. |

## Try it in 30 seconds

1. Open the live demo: **https://wenjadebug.github.io/blast-radius/**
2. The example loads by itself: a lockfile that npm resolved for a typical Next.js web shop (a made-up `package.json` with 18 production and 12 dev dependencies, real packages from the npm registry). Resolved for one Linux x64 machine, that is 698 packages, 177 of which run in production.
3. Tap one of the seven real projects under the box (Uptime Kuma, Node-RED, OWASP Juice Shop, Jellyfin Web, NestJS, Outline, which uses Yarn, and Excalidraw, which uses pnpm). Each opens a dated snapshot in about 3 seconds: the lockfile at a pinned commit and npm's exact publish rights as of 2 Dec 2026, so the page shows the numbers in the [table below](#on-real-projects); **Load today's version live** reads the current one instead. Or paste any public GitHub repository (`github.com/owner/name`): the browser fetches the committed `package-lock.json`, `pnpm-lock.yaml` or `yarn.lock` (with the `package.json` files Yarn needs) from GitHub and asks npm who can publish each package (about 25 seconds for 1,000 packages, with a count and a Cancel button). Monorepos with workspaces work, and a picker counts one workspace instead of all of them (Vite: 14 production packages and 16 accounts for the `vite` package, instead of everything its 299 workspaces of tests and playgrounds pull in); for a lockfile in a subfolder, paste the link to that folder. A link like `?repo=louislam/uptime-kuma` opens a project directly.
4. Click **The phished maintainer (September 2025)** to replay a real attack on it, click the account name in the headline, or click any package to see the red spread through everything that would run its code. Switch between **Production** and **Everything, with dev tools** at the top.
5. Under the replay button, type a package and a version (**Or the next one: what if debug 4.4.4 were malicious?**) to check a release that has not happened yet.
6. At the bottom, **Ask the graph yourself**: run your own Cypher on the same in-browser graph, or tap one of six examples. Results come back as a table or drawn as a graph, and **PROFILE** shows how Relate ran the query. The console is read-only.

To check your own project, drop its `package-lock.json` (npm 7 or newer) onto the page. Your lockfile never leaves the browser. Only public package names and versions are sent to the npm registry to look up maintainers.

No account, no API key, no server.

## From the command line

The same answers without a browser, with the native Relate client. No clone needed (Node.js 22 or newer):

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd package-lock.json   # your lockfile
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd louislam/uptime-kuma  # or a public GitHub project
```

The command fetches one commit of this repository as a tarball from GitHub (no git or SSH needed, so it also works behind a firewall that blocks them). Pin a commit, as above, never the bare repository: a tool you run in CI next to your repository's token should not change under you, for the same reason you commit a lockfile. What you trust by running it: 9 packages and 12 npm accounts (the Relate client, `tsx`, `semver`, `yaml` and what they bring), which is Keyholders' answer about itself; CI checks it on every change (below).

```text
Keyholders: acme-webshop (package-lock.json)
177 packages in production, 140 npm accounts can publish one of them.

If one account were taken over: dougwilson can publish code that 40 of 177 packages run (23%), through 4 of your 18 direct dependencies.
...
Wrote the graph to acme-webshop.rl (all 698 packages; Package.dev marks dev tools). Ask it yourself:
  relate --database acme-webshop.rl --read-only "MATCH (:Person {name: 'dougwilson'})-[:MAINTAINS]->(p:Package) RETURN p.name, p.version ORDER BY p.name"
Or let a coding agent ask it over MCP (read-only):
  relate serve --mcp stdio --database acme-webshop.rl --read-only
```

The CLI asks npm for the exact write-access list of each package (the browser cannot, see [Limitations](#limitations)), writes the whole graph to a single-file Relate store, and prints the command that serves it to a coding agent over MCP, so the agent can ask "who could ship code into this app?" before it adds a dependency.

**Trust diff, for updates and CI.** `--diff` compares with an earlier lockfile, a file or a git revision, and `--max-new-accounts` fails the run when an update brings in more accounts than you allow. Both lockfiles go into one Relate graph, with `before` and `after` flags on packages and edges and shared `Person` nodes, so the new accounts and the chain each one comes in through are one Cypher query ([`src/core/diff.ts`](src/core/diff.ts)). On the example, before and after it added `next-auth`:

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd public/examples/acme-webshop/package-lock.json \
  --diff public/examples/acme-webshop/package-lock.before.json --max-new-accounts 0 --no-store
```

```text
Trust diff: 117 -> 140 accounts (23 added, 0 gone), 163 -> 177 packages.
New accounts that can publish code you run:
  + panva                  can publish @panva/hkdf, jose, oidc-token-hash and 1 more; reach 5
    comes in through next-auth -> @panva/hkdf
  + aaronabramov           can publish pretty-format; reach 4
    comes in through next-auth -> preact-render-to-string -> pretty-format
  ...
keyholders: 23 new accounts, more than the allowed 0.   (exit code 1)
```

In GitHub Actions, the Keyholders action keeps one comment on each pull request with the accounts it adds and the chain each one comes in through, and fails the check above your limit:

```yaml
on: pull_request
permissions:
  contents: read
  pull-requests: write   # for the comment
jobs:
  keyholders:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262  # v4.4.0
      - uses: WenjaDebug/blast-radius@2f3201e69cdcf8301ebc08fd50efe076c8e16ed2
        with:
          lockfile: package-lock.json   # or pnpm-lock.yaml, yarn.lock
          max-new-accounts: 0           # leave empty to report only
```

The comment for the example's `next-auth` update starts like this (the same table goes to the job summary):

| Accounts | Can publish | Packages that would run their code | Comes in through |
| --- | --- | --: | --- |
| panva | @panva/hkdf, jose, oidc-token-hash and 1 more | 5 | next-auth → @panva/hkdf |
| aaronabramov, cpojer, openjs-operations, rickhanlonii, simenb | pretty-format | 4 | next-auth → preact-render-to-string → pretty-format |

It runs on this repository: [pull request #1](https://github.com/WenjaDebug/blast-radius/pull/1) adds `mongoose` to Keyholders' own dependencies (a demonstration, left open), and the action answers with 32 new accounts and a failed check:

[![The Keyholders comment on pull request #1](docs/img/pr-comment.png)](https://github.com/WenjaDebug/blast-radius/pull/1)

*The comment's text as posted by the bot. The live comment, with the failed check, is on [pull request #1](https://github.com/WenjaDebug/blast-radius/pull/1).*

Accounts that can publish the same packages share a row, and the comment shows at most 15 rows. If Keyholders cannot answer (the npm registry is down, say), the action warns and passes; `fail-on-error: true` blocks the pull request instead.

Without the action, the same check is one line after `actions/checkout` (with `fetch-depth: 0`) and `actions/setup-node` (Node 22):

```yaml
- run: npx --yes https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd package-lock.json --diff "git:origin/${{ github.base_ref }}" --max-new-accounts 0 --no-store
```

Does it fire on every update? On Uptime Kuma's last 30 lockfile changes, `--max-new-accounts 0` would have stopped 3: a dependency update that brought in `ssh2` (16 accounts), a branch merge (39) and a new feature (15); the 27 others added no account. `--max-new-reach 10` (fail only when a new account could reach more than 10 packages) would have stopped just the merge ([details](docs/ci-gate.md)).

Keyholders runs the action on itself ([`trust-diff.yml`](.github/workflows/trust-diff.yml)): a pull request that adds an account gets the comment and a failed check. `--json` prints everything as JSON, `--dev` counts dev tools, `--workspace <name>` counts one package of a monorepo instead of all of them, `--help` lists the rest. In the browser, **What did an update change?** does the same against a branch, tag or commit of the project.

### Before a coding agent installs a package

Agents add dependencies on their own. Keyholders can answer, before the install, which accounts it would add:

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd package-lock.json --add mongoose --max-new-accounts 0
```

```text
Keyholders: what npm install mongoose would change for acme-webshop (in production)
Trust diff: 140 -> 161 accounts (21 added, 0 gone), 177 -> 195 packages.
New accounts that can publish code you run:
  + domenic                can publish tr46, webidl-conversions, whatwg-url; reach 6
    comes in through mongoose -> mongodb -> mongodb-connection-string-url -> whatwg-url
  ...
keyholders: 21 new accounts, more than the allowed 0.   (exit code 1)
```

npm resolves the new lockfile in a temporary copy of the project (`--package-lock-only --ignore-scripts`): nothing is installed, no install script runs, and only registry package names are passed on.

For an agent that speaks MCP, `--mcp` serves the project's graph over stdio with four tools: `trust_diff_install` (the same answer as `--add`, as JSON), `simulate_takeover` (below), `get_schema` and `read_cypher` (read-only Cypher on the graph, as with `relate serve --mcp`):

```json
{ "mcpServers": { "keyholders": { "command": "npx", "args": ["--yes", "https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd", "package-lock.json", "--mcp"] } } }
```

One line in the project's agent instructions (`AGENTS.md` or similar) makes it part of the routine: *"Before `npm install <package>`, call `trust_diff_install` and show me the accounts it would add."*

### Play out a takeover, then roll it back

`--takeover <account>` asks what an attacker could do with an account today. Inside one explicit Relate transaction it writes the attack into the graph: a new patch release of every package the account can publish (one per release line you have, as `(:Package {malicious: true})` nodes `PUBLISHED` by the account), and a `DEPENDS_ON` edge from every request whose version range accepts one (the one step that is not Cypher: semver). Ordinary Cypher then answers the questions on the changed graph, and the transaction is rolled back:

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/3769c618b8128e8690ad2f626c3a6c1a99705bdd package-lock.json --takeover dougwilson
```

```text
Takeover of dougwilson, simulated in a Relate transaction and rolled back:
  The attacker publishes 36 new patch releases, one for each release line of the 36 packages you have that the account can publish. With your lockfile and `npm ci`, none of them would be installed.
  A fresh install or an update would take 31 of them into production, and 4 more production packages depend on those, through 4 of your direct dependencies: axios, cors, express, next-auth.
  Counting dev tools, a fresh install would run 31 of the new releases, install scripts included, on developer machines and in CI.
  Shortest chains:
    cors@2.8.7 (new)
    cors -> vary@1.1.3 (new)
    express -> accepts@1.3.9 (new)
  Nothing was kept: 1,073 nodes and 3,751 relationships before, 1,073 and 3,751 after the rollback.
```

It runs on the `.rl` file the command writes, so "nothing was kept" is about the file you get: no `malicious` node and no `takenOver` account is left in it. Five of dougwilson's packages are not taken: something asks for an exact version. The same simulation is the `simulate_takeover` MCP tool. The queries are in [`src/core/takeover.ts`](src/core/takeover.ts).

## What it found in the example

Numbers from `npm run report acme-webshop`, for one Linux x64 machine, production first.

- **One account, almost a quarter of production.** 177 packages run in production. The account with the largest reach can publish code that 40 of them run (23%), through 4 of the 18 production dependencies. Counting dev tools, another account reaches 169 of 698 packages (24%).
- **One dependency, a sixth of the accounts.** Production trusts 140 npm accounts. `next-auth` (37 packages) brings in 54 of them, and 23 come in through nothing else. `winston` also brings 23 that nothing else does. `next`, with 25 accounts, brings none of its own.
- **The September 2025 phishing, replayed honestly.** A fresh `npm install` without a lockfile during the roughly two hours the bad versions were online would have put the malware into production through `axios`, `sharp` and `winston`: 13 packages would have run it. Only 6 requests in production ask for a version range that includes a malicious release; matching by name alone (worst case) would have claimed 19 packages. With a committed lockfile and `npm ci`, nothing would have changed.
- **Most of what runs was uploaded by hand.** Of the 177 production versions, 145 were uploaded straight from an npm account and 32 carry provenance (29 of them through trusted publishing). `dougwilson` uploaded 22 of the versions you run, `ljharb` another 22. A stolen token for one of those accounts is enough to publish the next one.
- **Not only on our example.** Five real projects are measured [below](#on-real-projects), and a Docusaurus 3 lockfile (1,278 entries) loads in the browser in about 23 seconds, including the live npm lookups.
- **Dev tools are a separate risk.** Counting dev tools, 15 requests could have pulled the release, reaching 71 packages through 7 direct dependencies such as `jest` and `eslint`. That code runs on developer machines and in CI, which is what the Shai-Hulud worm went after a week later.

## On real projects

Measured with the CLI on 2 Dec 2026 (production only, Linux x64, exact npm write-access lists). Each link opens the same snapshot in the live demo, with the same numbers ([`public/examples/`](public/examples/), built by `scripts/snapshot-projects.ts`). A repository you paste is read live, and there the browser uses each package's latest maintainers, which [counts more accounts](docs/maintainer-sources.md).

| Project | Packages in production | npm accounts | Widest reach of one account | Dependency that alone brings the most accounts | Uploaded straight from an account / with provenance | Time |
| --- | --: | --: | --- | --- | --- | --: |
| [Uptime Kuma](https://wenjadebug.github.io/blast-radius/?repo=louislam/uptime-kuma) | 524 | 350 | isaacs, 79 (15%) | mssql, 21 | 413 / 111 | 17 s |
| [Node-RED](https://wenjadebug.github.io/blast-radius/?repo=node-red/node-red) | 390 | 171 | isaacs, 70 (18%) | mqtt, 23 | 239 / 25 (126 bundled) | 12 s |
| [OWASP Juice Shop](https://wenjadebug.github.io/blast-radius/?repo=juice-shop/juice-shop) | 511 | 388 | ljharb, 83 (16%) | sqlite3, 51 | 436 / 75 | 15 s |
| [Jellyfin Web](https://wenjadebug.github.io/blast-radius/?repo=jellyfin/jellyfin-web) | 300 | 308 | anders.ekdahl, 44 (15%) | pdfjs-dist, 53 | 252 / 47 | 22 s |
| [NestJS](https://wenjadebug.github.io/blast-radius/?repo=nestjs/nest) (monorepo) | 171 | 98 | dougwilson, 50 (29%) | express, 6 | 139 / 32 | 16 s |
| [Outline](https://wenjadebug.github.io/blast-radius/?repo=outline/outline) (Yarn 4) | 1,326 | 728 | isaacs, 224 (17%) | vite-plugin-pwa, 55 | 984 / 342 | 29 s |
| [Excalidraw](https://wenjadebug.github.io/blast-radius/?repo=excalidraw/excalidraw) (pnpm) | 347 | 205 | fb, 74 (21%) | vite-plugin-html, 75 | 340 / 7 | 19 s |

In every one, a single account can publish code that between a seventh and nearly a third of production runs, and one dependency brings in dozens of accounts that nothing else does. Node-RED ships 126 of its 390 production packages inside the `npm` package (bundled dependencies). A new release of one of those changes nothing until npm publishes again, so only npm's accounts count for them: without that rule Node-RED would show 203 accounts, and `isaacs` a reach of 95. A coding agent in our [evaluation](eval/README.md#what-set-b-showed) pointed this out.

**All five in one graph.** [`stores/projects.rl`](stores/projects.rl) holds the five projects together (lockfiles at pinned commits, production, Linux x64): 1,446 package versions shared across projects, 834 accounts, and `DEPENDS_ON` edges that list the projects whose lockfile has them, so a path can stay inside one project. Built with `npx tsx scripts/build-projects-store.ts`. **37 accounts can publish code that runs in all five projects.** Where one of them, `isaacs`, gets in:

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

**Did Shai-Hulud 2.0 travel along these chains?** We asked the people-and-packages graph with the real victim list (795 packages from seven research teams, publish times from npm): could each compromised account have caught the worm by installing an earlier victim through a package it maintains? Only 3 of 106 account groups, no more than with shuffled times. The public graph cannot show how this worm spread (it ran on any machine that installed it, mostly private apps and CI), so no tool can predict its next victim from public data. That is why Keyholders works at install time: who can publish what you are about to run. The data, the Cypher query and the control are in [docs/worm-reach.md](docs/worm-reach.md) and [`stores/shai-hulud-2.rl`](stores/shai-hulud-2.rl).

## What npm ls and npm audit cannot see

| Question | `npm ls` | `npm audit` | Keyholders |
| --- | --- | --- | --- |
| What is installed, and why? | yes | no | yes, as chains in a graph |
| Known vulnerabilities in installed versions | no | yes | no (see Relate's [cookbook recipe](https://relatedb.ai/cookbook/dependency-blast-radius/)) |
| Which accounts can publish code you run, and how far each reaches | no | no | yes |
| Which dependency brings in accounts nothing else does | no | no | yes |
| Who uploaded the versions you run, with or without provenance | no | no | yes |
| Whether a malicious release would reach you, through which request range | no | only after an advisory exists | yes, for any package and version, before an advisory |
| Which accounts an update adds | no | no | yes (trust diff, CI gate) |

## Use case

Supply-chain attacks rarely hit the package you chose. They hit something four levels down:

- **2016, left-pad:** one unpublished 11-line package broke thousands of builds.
- **2024, xz-utils:** a maintainer account built up over years shipped a backdoor.
- **2025, npm phishing:** one phished maintainer account pushed malware into `chalk`, `debug` and other packages with billions of weekly downloads.

`npm ls` tells you what is installed. It does not tell you **who** you are trusting, or which single account could reach your app through which path. That is a graph question, and Keyholders answers it:

| Question | How |
| --- | --- |
| If package X is compromised, what runs its code? | Reverse traversal over `DEPENDS_ON` from X |
| Why is X even installed? | All shortest paths from your project to X |
| Which packages have the biggest blast radius? | One traversal per package inside `CALL (t) { ... }` |
| Which npm accounts does the project trust most? | `Person -[:MAINTAINS]-> Package <-[:DEPENDS_ON*0..]- Package` |
| Which direct dependency makes us trust the most accounts, and which accounts come only through it? | Per direct dependency, accounts maintaining anything below it (`DEPENDS_ON*0..` then `MAINTAINS`); then keep the accounts that appear in only one list |
| Would a real incident have reached us? | Requests (`DEPENDS_ON.range`) that accept the bad version, then reverse traversal from the requesting packages |
| What if the next release of X were malicious? | The same replay for a version you type; the next patch release is suggested, because caret and tilde ranges accept it |
| How did the versions you run reach npm, and who uploaded them? | `PUBLISHED` per account, `provenance` per package, then reach per account inside `CALL (ks) { ... }` |
| Which packages hang on a single account? | `MAINTAINS` collected per package, kept when there is one, then reach per package inside `CALL (k) { ... }` |
| Is package X in my project at all? | A `FULLTEXT` index on `Package.name`, queried with the `SEARCH` clause |

### What is new here

Relate's own cookbook has a recipe for the package half of this, [Trace how vulnerabilities reach your app](https://relatedb.ai/cookbook/dependency-blast-radius/): dependency graphs from deps.dev, known vulnerabilities from OSV, and which dependency reaches the most of them. Keyholders starts from the same kind of graph and adds the part that recipe leaves out:

- **The accounts.** `(:Person)-[:MAINTAINS]->(:Package)` from the npm registry, so the questions are about who can publish, not only what is installed: how many accounts a project trusts, which single account reaches the most of it, which dependency brings in accounts nothing else does.
- **Your real lockfile, in your browser.** The graph is built from a `package-lock.json` (yours, or any public GitHub repository's), resolved for one machine, with production and dev tools apart. Nothing is uploaded.
- **Attacks replayed the way npm resolves.** A compromised release only reaches you through a version range that accepts it, so the replay checks every `DEPENDS_ON.range`, not just package names.

## How it uses Relate

### Mode

- **In memory, in the browser:** `@relate/relate-wasm` runs in a dedicated Web Worker (`src/worker/db.worker.ts`). It holds two graphs, everything in the lockfile and only what runs in production, and the toggle switches between them.
- **Single file, for inspection:** the example graph is committed as `stores/acme-webshop.rl`, written by the native Node.js client (`@relate/relate`). A test checks that it gives the same answers as the WASM build.

### Relate features used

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
| `relate serve` over Bolt | The store in Neo4j Browser and any Neo4j driver | [below](#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/bolt/) |
| HTTP Query API | The store from `curl` or any HTTP client | [below](#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/http-query-api/) |
| MCP server | A coding agent asks the graph before it adds a dependency | [below](#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/mcp/) |
| Explicit transactions (`begin` / `rollback`) in the native client | `--takeover` writes an attack into the graph, answers with Cypher, and rolls it back; the store is unchanged | [`src/core/takeover.ts`](src/core/takeover.ts) | [docs](https://relatedb.ai/docs/guides/embed/node/) |
| A CI gate | `keyholders --diff git:origin/main --max-new-accounts 0` fails a pull request that adds accounts | [`src/cli/main.ts`](src/cli/main.ts) | [docs](https://relatedb.ai/docs/guides/agents/use-in-ci/) |

A 5 s watchdog terminates the worker on a runaway console query and reloads the graph, so the page never hangs.

### Why this mode

A lockfile is private, so the database runs where the file already is: in the user's browser. Nothing is uploaded, there is no server to run or pay for, and the whole graph (hundreds of packages, a few thousand edges) loads in well under a second. The single-file store lets judges and users query the same graph from the command line without running the app.

### What the graph models

```
(:Package {key, name, version, license, dev, workspace, bundled, provenance, trusted})-[:DEPENDS_ON {range, kind}]->(:Package)
(:Package)-[:BUNDLES]->(:Package {bundled: true})   // ships it inside its own tarball
(:Person {name})-[:MAINTAINS]->(:Package)   // can publish the next version
(:Person {name})-[:PUBLISHED]->(:Package)   // uploaded the version you run
```

- The project itself is the `Package` with key `<root>`. Packages are keyed by `name@version`.
- `range` is the version range the dependent asked for (`^4.3.1`), `kind` is `prod`, `optional`, `peer` or `dev` (dev only on the project's own edges).
- A `Person` is an npm account (some are bots). `MAINTAINS`: it can publish the package's next version. `PUBLISHED`: it uploaded the installed version (`_npmUser` in npm's record of that version). A version published through npm's trusted publishing has no `PUBLISHED` edge, because a CI workflow published it, not an account.
- `BUNDLES`: the lockfile marks the package `inBundle`, so it ships inside the bundler's tarball. A new release of it does not reach the project until the bundler publishes again, so a bundled package has no `MAINTAINS` edges: the bundler's accounts are the ones that can change it.
- `provenance`: the installed version has a signed, public record of the repository and workflow that built it. `trusted`: it was published through trusted publishing. Both are facts, not verdicts.

All Cypher lives in [`src/core/graphdb.ts`](src/core/graphdb.ts). Every number on the page comes from a Cypher query; the only step outside Cypher is checking a version against a semver range in the incident replay. The blast radius of one package:

```cypher
MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t:Package {key: $key})
RETURN count(DISTINCT x) AS affected
```

Ranking every account by how much it could reach:

```cypher
MATCH (m:Person)
CALL (m) {
  MATCH (m)-[:MAINTAINS]->(k:Package)
  MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k)
  RETURN count(DISTINCT k) AS packages, count(DISTINCT x) AS affected
}
RETURN m.name AS person, packages, affected
ORDER BY affected DESC
```

The readable graph: for each direct dependency that brings the danger in, one shortest chain down to a compromised package:

```cypher
MATCH (:Package {key: '<root>'})-[:DEPENDS_ON]->(d:Package)
CALL (d) {
  MATCH p = ANY SHORTEST (d)-[:DEPENDS_ON]->*(t:Package)
  WHERE t.key IN $keys
  RETURN [n IN nodes(p) | n.key] AS path
  ORDER BY length(p), path LIMIT 1
}
RETURN path
```

### Where the data lives

- **Your lockfile:** only in your browser's memory, inside the worker. Closing the tab removes it.
- **Maintainers for your lockfile:** looked up live from the public npm registry (package names only).
- **A public repository:** its `package-lock.json` is fetched from raw.githubusercontent.com straight into the browser; the address bar keeps `?repo=owner/name` so the result can be shared.
- **Publish facts:** who uploaded each installed version and whether it has provenance, from npm's record of that version. The browser keeps npm's answers in `localStorage` (a day for maintainers, a month for versions) so a second visit is fast.
- **The example:** `public/examples/acme-webshop/` holds the lockfile, an earlier lockfile for the trust diff, a snapshot of npm's write-access lists and of the publish facts (`snapshot.json` has the dates). `stores/acme-webshop.rl` holds the same graph as a Relate store.
- **Incidents:** `src/data/incidents.ts`, with the bad versions and sources.

## Setup and run

Requires Node.js 22 or newer.

```sh
git clone https://github.com/WenjaDebug/blast-radius.git
cd blast-radius
npm install
npm run dev        # http://localhost:5173
npm test           # parser and query tests, run Relate in Node
```

Other scripts:

- `npm run keyholders -- <lockfile | owner/name>` runs the command-line tool from the clone (see [From the command line](#from-the-command-line)).
- `npm run report acme-webshop` prints the headline numbers for a bundled example.
- `npm run store acme-webshop` rebuilds `stores/acme-webshop.rl` from the example and its snapshots.
- `npm run snapshot <example>` refreshes `public/examples/<example>/maintainers.json` from the npm registry.

## The same graph in the Neo4j ecosystem

The example graph is committed as a single-file Relate store, [`stores/acme-webshop.rl`](stores/acme-webshop.rl) (698 packages for Linux x64, 1,625 dependency links, 363 accounts). Open it with the [relate CLI](https://relatedb.ai/docs/get-started/install):

```sh
relate --database stores/acme-webshop.rl --read-only \
  "MATCH (m:Person {name: 'qix'})-[:MAINTAINS]->(p:Package) RETURN p.name, p.version ORDER BY p.name, p.version"
```

Each installed version is its own `Package` node, so a name can appear more than once.

`relate serve` puts the same file behind Neo4j's own protocols. Checked with relate 1.5.0 on macOS, store opened read-only:

**Bolt, with the stock `neo4j-driver` 6.3.2** (`relate serve --bolt 7687 --database stores/acme-webshop.rl --read-only`). The driver reports the server as `Relate/1.5.0`, Bolt 5.4:

```text
> MATCH (t:Package {name: 'debug'})
  CALL (t) { MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t) RETURN count(DISTINCT x) AS dependents }
  RETURN t.key AS copy, dependents ORDER BY copy
{"copy":"debug@2.6.9","dependents":6}
{"copy":"debug@3.2.7","dependents":6}
{"copy":"debug@4.4.3","dependents":63}

> CREATE (:Package {name: 'evil'})
rejected: Neo.ClientError.Statement.SemanticError
semantic error: WriteOnReadOnlyAccessDatabase: No write operations are allowed on this database.
```

**HTTP Query API v2** (`relate serve --http 7474 ...`), the same request shape as Neo4j's:

```sh
curl -u "<user>:<token>" -H 'Content-Type: application/json' -X POST http://127.0.0.1:7474/db/neo4j/query/v2 \
  -d '{"statement":"MATCH (p:Person)-[:MAINTAINS]->(:Package {name: \"debug\"}) RETURN DISTINCT p.name AS account"}'
# {"data":{"fields":["account"],"values":[["qix"],["tootallnate"]]}, ...}
```

**MCP, for coding agents** (`relate serve --mcp stdio --database stores/acme-webshop.rl --read-only`): the server offers `get_schema` and `read_cypher` and refuses writes. Asked "if debug were compromised, which packages would run its code, and through which direct dependencies?", a coding agent read the schema, sent four `MATCH` statements and answered: in production through `express` and `axios`, plus four dev tools, the same as the app. The full run, with every statement, is in [docs/mcp-agent.md](docs/mcp-agent.md).

`relate serve` writes a generated credential next to the store (`*.auth-token`); it is in `.gitignore`.

Rebuild it with `npm run store acme-webshop`.

## Tools and AI use

Disclosed as required by the hackathon rules:

- **Relate** (`@relate/relate-wasm` 1.5.0, `@relate/relate` for the `.rl` store, the `relate` CLI for serving it), Cypher, WebAssembly, Web Workers.
- **Frontend:** React, Vite, TypeScript, Cytoscape.js, `semver` (version ranges in the incident replay).
- **Data:** the public npm registry (maintainers, licenses, and who published each installed version) and raw.githubusercontent.com (lockfiles of public repositories).
- **Command line:** `tsx` runs the TypeScript CLI without a build step.
- **AI:** Built with the help of AI coding assistants, directed and reviewed by the author. The submission description says how.

## Limitations

- npm (`package-lock.json`, `npm-shrinkwrap.json`), pnpm (`pnpm-lock.yaml`, lockfile versions 6 to 9) and Yarn (`yarn.lock`, Yarn 1 and Yarn 2 or newer); no Bun yet. Each is checked against npm: the same `package.json` resolved by npm gives the same production packages (pnpm: Vite; Yarn: webpack and prettier with Yarn 1, webpack again with Yarn 4). A `yarn.lock` does not say which dependencies are dev tools, so Keyholders reads the `package.json` files next to it (on GitHub and with the CLI automatically; when you drop a `yarn.lock` on the page, drop its `package.json` with it). Yarn 1 records neither platforms nor peer dependencies: a native build's platform is read from its name (`@esbuild/linux-x64`), and a package installed only as a peer is missing (2 of 800 packages for prettier, both dev tools). pnpm does not record the version range each package asks for, only the project's own, so for a pnpm project the attack replay counts every request for a package as accepting the bad version (the worst case), and `--add` needs a `package-lock.json` (for pnpm and Yarn, add the package in a copy and compare with `--diff`).
- "Maintainer" means an npm account that can publish the package. The bundled example uses a snapshot of npm's write-access list (`public/examples/*/snapshot.json` has the date). For an uploaded lockfile or a repository the browser asks npm live and uses the maintainers listed on each package's latest release, because npm's exact write-access endpoint does not allow browser requests; the command-line tool runs in Node and uses that exact endpoint. On five real lockfiles the two lists were identical for 86% of package names, and the browser's lists named 18% to 55% more accounts in total, mostly people listed on the latest release who are not in today's write-access list ([measurement](docs/maintainer-sources.md)). The page's account counts are therefore usually higher than the command line's. Neither is a measure of trust or of who wrote the code.
- Who published a version (`_npmUser`) and whether it has provenance come from npm's record of that exact version. Older versions often have neither, so a low provenance count says more about the age of a lockfile than about its maintainers.
- Workspaces (npm, pnpm, Yarn) are supported: each workspace counts as part of your project, and what it asks for counts as a direct dependency. Bun lockfiles are named and refused.
- Peer dependencies count as dependencies (a Babel plugin runs inside `@babel/core`).
- The blast radius is structural: it shows who *would* run a package's code, not whether a given version is vulnerable.
- The incident replay assumes a fresh resolve without a lockfile in the attack window, where npm picks the newest version a range allows (the malicious releases were the newest). It does not know which installs actually happened.
- The production view uses npm's own `dev` and `devOptional` flags from the lockfile.
- Everything is resolved for one machine, Linux x64 with glibc (a typical server or CI runner): platform builds for other systems, such as sharp's dozen native packages, are left out, because one machine installs only its own.

- The console is read-only: statements with a writing clause are refused, and if a write gets through anyway (a procedure, say), Relate's write counters show it and the graph is reloaded. A statement that runs longer than 5 seconds is stopped.

## License

MIT
