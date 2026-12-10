# Keyholders on the command line, in CI and for coding agents

The same answers without a browser, with the native Relate client. No clone needed (Node.js 22 or newer):

```sh
K=https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5   # one pinned commit of this repository
npx -y $K package-lock.json     # your lockfile
npx -y $K louislam/uptime-kuma  # or a public GitHub project
npx -y $K express               # or a package name, before you add it
```

The command fetches one commit of this repository as a tarball from GitHub (no git or SSH needed, so it also works behind a firewall that blocks them). Pin a commit, as above, never the bare repository: a tool you run in CI next to your repository's token should not change under you, for the same reason you commit a lockfile. What you trust by running it: 9 packages and 12 npm accounts (the Relate client, `tsx`, `semver`, `yaml` and what they bring), which is Keyholders' answer about itself; CI checks it on every change (below).

```text
Keyholders: acme-webshop (package-lock.json)
175 packages in production, 139 npm accounts can publish one of them.

If one account were taken over: dougwilson can publish code that 40 of 175 packages run (23%), through 4 of your 18 direct dependencies.
...
Wrote the graph to acme-webshop.rl (all 696 packages; Package.dev marks dev tools). Ask it yourself:
  relate --database acme-webshop.rl --read-only "MATCH (:Person {name: 'dougwilson'})-[:MAINTAINS]->(p:Package) RETURN p.name, p.version ORDER BY p.name"
Or let a coding agent ask it over MCP (read-only):
  relate serve --mcp stdio --database acme-webshop.rl --read-only
```

A package name (`express`, `express@4`) or a repository without a lockfile is resolved from npm the way a fresh `npm install` picks versions, production dependencies only ([`src/core/resolve.ts`](../src/core/resolve.ts)); `npm install express` today brings 65 packages and 34 accounts.

The CLI asks npm for the exact write-access list of each package (the browser cannot, see [Limitations](limitations.md)), writes the whole graph to a single-file Relate store, and prints the command that serves it to a coding agent over MCP, so the agent can ask "who could ship code into this app?" before it adds a dependency.

**Trust diff, for updates and CI.** `--diff` compares with an earlier lockfile, a file or a git revision, and `--max-new-accounts` fails the run when an update brings in more accounts than you allow. Both lockfiles go into one Relate graph, with `before` and `after` flags on packages and edges and shared `Person` nodes, so the new accounts and the chain each one comes in through are one Cypher query ([`src/core/diff.ts`](../src/core/diff.ts)). On the example, before and after it added `next-auth`:

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5 public/examples/acme-webshop/package-lock.json \
  --diff public/examples/acme-webshop/package-lock.before.json --max-new-accounts 0 --no-store
```

```text
Trust diff: 116 -> 139 accounts (23 added, 0 gone), 161 -> 175 packages.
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
      - uses: WenjaDebug/blast-radius@ef28feb77010b85acf9335f0dfb1632f3618b1a5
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

[![The Keyholders comment on pull request #1](img/pr-comment.png)](https://github.com/WenjaDebug/blast-radius/pull/1)

*The comment's text as posted by the bot. The live comment, with the failed check, is on [pull request #1](https://github.com/WenjaDebug/blast-radius/pull/1).*

Accounts that can publish the same packages share a row, and the comment shows at most 15 rows. If Keyholders cannot answer (the npm registry is down, say), the action warns and passes; `fail-on-error: true` blocks the pull request instead.

Without the action, the same check is one line after `actions/checkout` (with `fetch-depth: 0`) and `actions/setup-node` (Node 22):

```yaml
- run: npx --yes https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5 package-lock.json --diff "git:origin/${{ github.base_ref }}" --max-new-accounts 0 --no-store
```

Does it fire on every update? On Uptime Kuma's last 30 lockfile changes, `--max-new-accounts 0` would have stopped 3: a dependency update that brought in `ssh2` (16 accounts), a branch merge (39) and a new feature (15); the 27 others added no account. `--max-new-reach 10` (fail only when a new account could reach more than 10 packages) would have stopped just the merge ([details](ci-gate.md)).

Keyholders runs the action on itself ([`trust-diff.yml`](../.github/workflows/trust-diff.yml)): a pull request that adds an account gets the comment and a failed check. `--json` prints everything as JSON, `--dev` counts dev tools, `--workspace <name>` counts one package of a monorepo instead of all of them, `--help` lists the rest. In the browser, **What did an update change?** does the same against a branch, tag or commit of the project.

## A policy to commit

Dropping a dependency is rarely the first thing a team can do. `--policy <folder>` writes up to five files from the graph instead ([`src/core/policy.ts`](../src/core/policy.ts)), worded for the package manager that wrote the lockfile ([`src/core/manager.ts`](../src/core/manager.ts)):

- `renovate.json`: every update waits 3 days, and updates of the direct dependencies that bring in code from the five accounts with the widest reach, or that one account alone can publish, wait 7. The malicious releases of September 2025, March 2026 and August 2026 were each online for about one to three hours.
- The release-age setting for installs outside Renovate: `npmrc` with `min-release-age=3` (npm 11.10 or newer), `pnpm-workspace.yaml` with `minimumReleaseAge: 4320` (pnpm 10.16, minutes), `yarnrc.yml` with `npmMinimalAgeGate: 4320` (Yarn 4.10, minutes) or `bunfig.toml` with `minimumReleaseAge = 259200` (Bun 1.3, seconds). Yarn 1 has none, so none is written.
- `ci-steps.yml`: the trust diff on the project's own lockfile with `--max-new-accounts 0` and the release guard with `--max-flagged-releases 0`.
- `install-scripts.txt`: allow exactly the packages that run install scripts today (`npm approve-scripts`, pnpm `allowBuilds`, Yarn `dependenciesMeta`, Bun `trustedDependencies`).
- `pins.txt` (with the release history): the packages nobody has released in two years and whose every account is asleep, each pinned to its installed version (npm and Bun: `overrides` in package.json; pnpm: `overrides` in pnpm-workspace.yaml; Yarn: `resolutions`), plus a Renovate rule that asks for a person's approval before updating them. That is the coa and rc pattern of 2021: both had gone more than two years without a release when a taken-over account published malware into them. With a pin, a woken key's next release comes in only when someone changes the pin. Node-RED: 29 such packages; the example: 25 (direct dependencies are left out, they are pinned in `dependencies` itself).

On the example, 13 of the 18 production dependencies go in the slow lane: axios, express, cors and next-auth bring in dougwilson and the other wide-reaching accounts, and nine (axios and sharp among them) can be published by one account alone. The page shows the same policy first under "What you can do about it", with a copy button for each file.

## The changes that cut the most accounts

Every run prints a fix plan computed from the graph: which direct dependencies, dropped or replaced by something that brings no new accounts, take the most accounts with them. It picks one dependency at a time, and after each pick Relate counts the accounts again on the graph without those dependencies ([`src/core/fixes.ts`](../src/core/fixes.ts)). On the example:

```text
The changes that cut the most accounts (each step recounted by Relate):
  1. replace or drop next-auth: 23 fewer accounts in production (139 -> 116)
  2. replace or drop winston: 23 fewer accounts in production (116 -> 93)
     measure a lead: --replace winston=pino  (pino: a logger with fewer dependencies)
  3. replace or drop express: 15 fewer accounts in production (93 -> 78)
     measure a lead: --replace express=fastify  (fastify: another web framework; measure it, it may bring more accounts)
  139 -> 78 accounts (44% fewer), if a replacement brings no new accounts.
  No small change removes matheuss: it comes in through 6 of your 18 direct dependencies.
```

The page shows the same plan under "What you can do about it", and coding agents get it from the `fix_plan` MCP tool.

A plan that only removes is half an answer, so `--replace old=new` measures a real replacement: npm uninstalls the old package and installs the new one in a temporary copy (lockfile only, no scripts), and the trust diff counts both sides. `old=` with nothing after the `=` means "use what Node has built in". Where a step has a well-known lighter alternative ([`src/data/alternatives.ts`](../src/data/alternatives.ts)), the plan names it as a lead to measure. On the example (`npx tsx scripts/measure-alternatives.ts`, production accounts):

| Replace | With | Accounts | Gone | New | New packages only one account can publish |
| --- | --- | --: | --: | --: | --: |
| winston | pino | 139 → 124 | 22 | 7 | 4 |
| axios | `fetch`, built into Node | 139 → 130 | 9 | 0 | 0 |
| jsonwebtoken | jose | 139 → 133 | 6 | 0 | 0 |
| dotenv | `node --env-file` | 139 → 136 | 3 | 0 | 0 |
| lodash | es-toolkit | 139 → **142** | 0 | 3 | 0 |
| express | fastify | 139 → **145** | 12 | 18 | 21 |

Two of the six well-known swaps would add accounts, and even the best one has a cost: pino removes 22 accounts but brings 4 small packages that only one account can publish. A replacement is not automatically lighter, which is why each one is measured.

## Code that runs at npm install

Packages with an install script run code on every machine that installs the project, before the app starts. The lockfile marks them (`hasInstallScript`), Keyholders stores that as `Package.installScript`, and every run lists them with the accounts that can publish them ([`src/core/install.ts`](../src/core/install.ts)). npm 12 blocks dependency install scripts until they are approved, so the run ends with the one command that approves only these, and the same list for pnpm 11's `allowBuilds` ([pnpm docs](https://pnpm.io/settings#allowbuilds)), pinned to the installed versions:

```text
Code that runs at npm install: 1 package has an install script in production, and 1 account can publish it:
  sharp@0.33.5                   lovell
Allow only these (npm):
  npm approve-scripts sharp   # npm 12 runs no other dependency install script
```

For a `pnpm-lock.yaml` the same lines read `allowBuilds:` with `"sharp@0.33.5": true` for `pnpm-workspace.yaml` (pnpm 11 also blocks them until listed); Yarn and Bun get `dependenciesMeta` and `trustedDependencies`.

## Before a coding agent installs a package

Agents add dependencies on their own. Keyholders can answer, before the install, which accounts it would add:

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5 package-lock.json --add mongoose --max-new-accounts 0
```

```text
Keyholders: what npm install mongoose would change for acme-webshop (in production)
Trust diff: 139 -> 160 accounts (21 added, 0 gone), 175 -> 193 packages.
New accounts that can publish code you run:
  + domenic                can publish tr46, webidl-conversions, whatwg-url; reach 6
    comes in through mongoose -> mongodb -> mongodb-connection-string-url -> whatwg-url
  ...
keyholders: 21 new accounts, more than the allowed 0.   (exit code 1)
```

npm resolves the new lockfile in a temporary copy of the project (`--package-lock-only --ignore-scripts`): nothing is installed, no install script runs, and only registry package names are passed on.

For an agent that speaks MCP, `--mcp` serves the project's graph over stdio with ten tools: `trust_diff_install` (the same answer as `--add`, as JSON), `simulate_takeover` (below), `fix_plan` (above), `chokepoints`, `account_routes` and `without_packages` (paths through the graph), `check_release` and `sleeping_keys` (the release guard and unused keys, below), `get_schema` and `read_cypher` (read-only Cypher on the graph, as with `relate serve --mcp`; with the snapshot of an example project, `--offline`, the graph also holds `PUBLISHED` and `RELEASED`, as in the `.rl` the CLI writes; for any other lockfile it holds packages, dependencies and accounts, and `sleeping_keys` reads the history from npm). A misspelt or missing argument is an error, never an empty answer:

```json
{ "mcpServers": { "keyholders": { "command": "npx", "args": ["--yes", "https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5", "package-lock.json", "--mcp"] } } }
```

One line in the project's agent instructions (`AGENTS.md` or similar) makes it part of the routine: *"Before `npm install <package>`, call `trust_diff_install` and show me the accounts it would add."*

**A pre-install hook.** Instructions can be skipped; a hook cannot. [`hooks/pre-install.mjs`](../hooks/pre-install.mjs) is a command hook for agents that run one before each shell command and pass it as JSON on stdin (`{"tool_input": {"command": "..."}}`, the common format). When the command adds a registry package (`npm install x`, `npm i`, `pnpm add`, `yarn add`, `bun add`), it runs `--add` on the project's lockfile and hands the answer to the agent; with `KEYHOLDERS_MAX_NEW_ACCOUNTS` set it blocks the command (exit code 2) when the package brings more accounts than that, and the agent is told to ask you first. On the example:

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

It sees through `sudo`, `bash -c "..."`, flags before the verb and `npm:` aliases (checked as their target). It never blocks when Keyholders cannot answer (offline, no lockfile). A git, URL, tarball or path spec cannot be checked: with a limit set the hook blocks it for you to decide; without one it only says so. Without `KEYHOLDERS_MAX_NEW_ACCOUNTS` the hook is advisory.

## Offline

`--offline` makes no network request: who can publish each package, how each version was published and the release history come from `maintainers.json`, `releases.json` and `history.json` next to the lockfile, as every example in `public/examples/` has them. Example: `npm run keyholders -- public/examples/node-red/package-lock.json --offline`. The release guard (`--diff`) needs npm and is skipped offline.

## Many projects at once

`keyholders org <lockfile> <lockfile> ...` puts several projects into one Relate graph and ranks accounts by how many of them they can ship code into, with the fewest accounts that reach all of them, the packages most projects share, and sleeping and blind-spot keys across all of them. `--out org.rl` keeps the store, `--offline` and `--json` work as above. On the 29 bundled real projects: no account reaches all 29, six reach 28, and the widest of them has released none of its packages in two years ([docs/org.md](org.md)).

## Sleeping keys and the release guard

The CLI reads the full release history of every package (who released which version, and when; `--no-history` skips it) and writes it into the graph as `(:Person)-[:RELEASED {first, last, releases, attested}]->(:Package)`, with `Person.keyState` set by Cypher's temporal functions. It prints the **sleeping keys**: accounts that can publish a package you run but have not released any of your packages in two years, or never.

```text
Sleeping keys: 114 of the 169 accounts have not released any of these packages in two years (78) or ever (36), and can still publish them.
Code that one of them can publish runs in 207 of 385 packages. ...
Sleeping keys with the widest reach:
  dougwilson             reach   54, can publish 43 packages by name, last release here: 2024-07-25
  matheuss               reach   43, can publish 1 package by name, last release here: never
  ...
Packages with no release in two years whose every account is asleep too (the coa and rc pattern):
  safer-buffer@2.1.2             last release 2018-04-08, 29 packages depend on it; chalker
```

With `--diff`, every version the update brings is checked against its package's own history (the **release guard**, one Cypher query in Relate next to the project's graph): a build record the release before had and this one lacks, an account new to the package, a key or a package silent for two years, every release line at once, a new install script, a dependency only days old. Each flag says how many of the project's packages run the release. `--max-flagged-releases 0` fails the run when one is found (the GitHub Action has the same input). Only versions released in the last 7 days are counted and detailed (`--flag-age <days>`; 0 counts all): an attack is usually found within hours to days, and on two real projects' last 50 lockfile updates almost every flag was on an older version ([backtest.md](backtest.md#per-pull-request-real-lockfile-updates)). On real takeovers since 2018 it flags 8 of the 10 it was built on and 7 of 12 it was not built on; on ordinary releases it flags 2 to 5 in 100. Method and table: [backtest.md](backtest.md). MCP: `check_release` for one version, `sleeping_keys` for the project, and `trust_diff_install` includes the guard.

## Play out a takeover, then roll it back

`--takeover <account>` asks what an attacker could do with an account today. Inside one explicit Relate transaction it writes the attack into the graph: a new patch release of every package the account can publish (one per release line you have, as `(:Package {malicious: true})` nodes `PUBLISHED` by the account), and a `DEPENDS_ON` edge from every request whose version range accepts one (the one step that is not Cypher: semver). Ordinary Cypher then answers the questions on the changed graph, and the transaction is rolled back:

```sh
npx -y https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/ef28feb77010b85acf9335f0dfb1632f3618b1a5 package-lock.json --takeover dougwilson
```

```text
Takeover of dougwilson, simulated in a Relate transaction and rolled back:
  The attacker publishes 36 new patch releases, one for each release line of the 36 packages you have that the account can publish. With your lockfile and `npm ci`, none of them would be installed.
  A fresh install or an update would take 31 of them into production, and 4 more production packages depend on those, through 4 of your direct dependencies: axios, cors, express, next-auth.
  Dev tools add none. On developer machines and in CI, the same releases could run at install time if the attacker adds an install script.
  Shortest chains:
    cors@2.8.7 (new)
    cors -> vary@1.1.3 (new)
    express -> accepts@1.3.9 (new)
  Nothing was kept: 1,203 nodes and 5,348 relationships before, 1,203 and 5,348 after the rollback.
```

It runs on the `.rl` file the command writes, so "nothing was kept" is about the file you get: no `malicious` node and no `takenOver` account is left in it. Five of dougwilson's packages are not taken: something asks for an exact version. The same simulation is the `simulate_takeover` MCP tool. The queries are in [`src/core/takeover.ts`](../src/core/takeover.ts).

