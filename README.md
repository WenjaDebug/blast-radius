# Keyholders

[![CI](https://github.com/WenjaDebug/blast-radius/actions/workflows/ci.yml/badge.svg)](https://github.com/WenjaDebug/blast-radius/actions/workflows/ci.yml)

**Who can ship code into your app?** Every npm package you install comes with the accounts that can publish its next version. If one of them is taken over tomorrow, what in your project runs the attacker's code, through which chain, and which change would cut the most of that trust?

Keyholders turns a lockfile into one graph of packages *and the npm accounts that can publish them*, stores it in [Relate](https://relatedb.ai) (Neo4j's embedded graph database, compiled to WebAssembly), and answers with Cypher, entirely in your browser. No account, no API key, no server.

**Live demo: https://wenjadebug.github.io/blast-radius/** · Built for the [Relate by Neo4j Hackathon](https://relate.devpost.com/) (Nov 11 to Dec 11, 2026).

**Watch the 2-minute demo: https://youtu.be/96AsihFHDA0**

[![Watch the 2-minute Keyholders demo on YouTube](docs/video-thumbnail.jpg)](https://youtu.be/96AsihFHDA0)

**For judges:** a [60-second check](#setup-and-run-60-seconds) with the output to expect, and [where each criterion is answered](#for-judges), right below it.

<img src="docs/demo.gif" width="900" alt="The first screen on Node-RED, in motion: 169 npm accounts can publish code that it runs in production. The graph plays out the takeover of one account (the packages it can publish in amber, the 70 packages that would run its code in red), then the replay of the September 2025 phishing, an unused key, the fix plan and the Cypher behind the view.">

## Use case

**Who it is for:** developers and maintainers of Node.js projects, security reviewers, and coding agents that add dependencies. **The problem:** in September 2025 one phished npm login put malware into `chalk` and `debug`; in 2026 it happened to `axios` and, through a worm, to `keyv` and its siblings. Nobody installs `debug` on purpose: it arrives four levels down. `npm audit` lists known bugs in the versions you run; it cannot say who is able to publish the next version. **The relationships that matter:** account `MAINTAINS` package, package `DEPENDS_ON` package (with the version range it accepts), and the chains between an account and your project. **Why a graph:** 87 of the 169 accounts that can publish code Node-RED runs publish none of its 57 direct dependencies. `npm ls` and `npm audit` cannot name them; one pattern over the committed store can:

```cypher
// relate --database stores/node-red.rl --read-only "<this query>"   returns 87
MATCH (m:Person)-[:MAINTAINS]->(k:Package) WHERE NOT k.dev
WITH DISTINCT m
WHERE NOT EXISTS { MATCH (:Package {key: '<root>'})-[:DEPENDS_ON]->(d:Package)<-[:MAINTAINS]-(m) WHERE NOT d.dev }
RETURN count(m) AS only_through_chains
```

## Setup and run (60 seconds)

1. Open the **[live demo](https://wenjadebug.github.io/blast-radius/)**. A real project, Node-RED, loads by itself from a dated snapshot (385 production packages, 169 accounts), with the account that reaches furthest drawn as a graph.
2. Click **Replay a real attack**, then pick an account in the **Accounts** or **Keys** tab to watch what a takeover would reach. The **Cypher** tab shows the queries behind the view.
3. Paste any public GitHub repository or a package name such as `express`, or drop your own lockfile (npm, pnpm, Yarn or Bun). It never leaves the browser.

Or on a clone, with Node.js 22 or newer and no keys, accounts or database:

```sh
git clone https://github.com/WenjaDebug/blast-radius.git && cd blast-radius && npm install
npm run keyholders -- public/examples/node-red/package-lock.json --offline   # the same answers, without network
#   → 385 packages in production, 169 npm accounts can publish one of them.
#   → If one account were taken over: isaacs can publish code that 70 of 385 packages run (18%) ...
npm test        # includes the check of every number on this page
npm run dev     # the page at http://localhost:5173
```

## For judges

| Criterion | Where to look |
| --- | --- |
| Relate and connected context | [One question, one Cypher statement](#one-question-one-cypher-statement), [docs/relate.md](docs/relate.md), the **Cypher** tab and **Ask the graph** on the page |
| Functionality | The [live demo](https://wenjadebug.github.io/blast-radius/), the CLI, a GitHub Action, an MCP server and an install hook for coding agents: [docs/cli.md](docs/cli.md). npm, pnpm, Yarn and Bun lockfiles, monorepos. Tests and CI on every push. |
| Usefulness | A fix plan computed from the graph, a CI gate for updates that add accounts, sleeping keys and the release guard: [docs/numbers.md](docs/numbers.md), [many projects at once](docs/org.md) |
| Documentation | This page, then [docs/](docs/): [numbers](docs/numbers.md), [findings](docs/findings.md), [backtest](docs/backtest.md), [small world 2026](docs/small-world.md), [limitations](docs/limitations.md), [agent evaluation](eval/README.md), [AGENTS.md](AGENTS.md) |
| Creativity | The people layer on top of the package graph, and the same question for npm as a whole: [9 accounts reach half of its high-impact packages](docs/small-world.md) |

## The numbers

On Node-RED, the project the demo opens with. `npm ls` and `npm audit` show none of these.

| Question | Keyholders |
| --- | --- |
| Accounts that can publish code Node-RED runs in production | 169, each with its reach and its chains |
| Accounts that publish none of its 57 direct dependencies, so only the chains show them | 87 of the 169 |
| What one taken-over account would reach | up to 70 of 385 packages, drawn |
| Accounts whose key has not been used on this code in two years, or ever | 114 of the 169 |
| Release guard, at its default setting: flags on ordinary updates | 1 flag in 50 real update pull requests |
| Release guard: real takeovers flagged on the day of the malicious release | 7 of the 12 it had never seen, 8 of the 10 it was designed from; every miss is named |

The last two rows are the price and the catch of the same check ([backtest](docs/backtest.md)). Every number on this page is recomputed from the committed snapshots on each push; the worked example, seven real projects and the comparison with other tools are in [docs/numbers.md](docs/numbers.md).

## One question, one Cypher statement

An update changes a lockfile. Which accounts can publish code you run *after* it that could not *before*, how far does each reach, and through which chain does it come in? Both lockfiles sit in one Relate graph; links and write access carry `before` and `after` flags ([`src/core/diff.ts`](src/core/diff.ts)):

```cypher
MATCH (p:Person)-[:MAINTAINS {after: true}]->(k:Package)
WITH p, collect(DISTINCT k.name) AS packages
WHERE NOT EXISTS { (p)-[:MAINTAINS {before: true}]->(:Package) }
CALL (p) {
  MATCH path = ANY SHORTEST (:Package {key: '<root>'})-[:DEPENDS_ON {after: true}]->+(:Package)<-[:MAINTAINS {after: true}]-(p)
  RETURN [n IN nodes(path) WHERE n:Package AND n.key <> '<root>' AND NOT coalesce(n.workspace, false) | n.name] AS chain
  ORDER BY length(path) LIMIT 1
}
CALL (p) {
  MATCH (p)-[:MAINTAINS {after: true}]->(k:Package)
  MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON {after: true}]->*(k)
  WHERE x.key <> '<root>' AND NOT coalesce(x.workspace, false)
  RETURN count(DISTINCT x) AS reach
}
RETURN p.name AS person, packages, reach, chain
ORDER BY reach DESC, person
```

On the example web shop, before and after it added `next-auth` (`npx tsx scripts/profile-diff.ts` prints this, with `PROFILE`):

```text
23 new accounts. The first three:
  {"person":"panva","packages":["openid-client","oidc-token-hash","jose","@panva/hkdf"],"reach":5,"chain":["next-auth","@panva/hkdf"]}
  {"person":"aaronabramov","packages":["pretty-format"],"reach":4,"chain":["next-auth","preact-render-to-string","pretty-format"]}
  {"person":"cpojer","packages":["pretty-format"],"reach":4,"chain":["next-auth","preact-render-to-string","pretty-format"]}

operator, rows, db hits
ProduceResults  23  123072
  CallSubquery  23  0
    CallSubquery  23  71829
      EagerAggregation  23  0
        Expand  388  527
```

The same statement is the CI gate and the GitHub Action ([pull request #1](https://github.com/WenjaDebug/blast-radius/pull/1) shows its comment):

```sh
K=https://codeload.github.com/WenjaDebug/blast-radius/tar.gz/bf63c26f9699c68f12dd1c3b4019fffae344345e   # one pinned commit of this repository
npx -y $K package-lock.json        # or owner/name, or a package name such as express
npx -y $K package-lock.json --diff git:origin/main --max-new-accounts 0
```

## How it uses Relate

- **Mode:** Embedded twice and served once: in memory in the browser (WASM in a Web Worker), as a single-file `.rl` store written by the native Node.js client in the CLI and in CI, and that same file behind `relate serve` for Bolt, HTTP and MCP.
- **Why this mode:** A lockfile is private, so the database runs where the file already is. Nothing is uploaded and there is no server.
- **What the graph models:** Packages, the dependencies between them, and the npm accounts:

```
(:Person)-[:MAINTAINS]->(:Package)<-[:DEPENDS_ON {range, kind}]-(:Package)   // can publish the next version
(:Person)-[:PUBLISHED]->(:Package)                                         // uploaded the version you run
(:Person)-[:RELEASED {first, last, releases, attested}]->(:Package)        // release history: is the key in use?
(:Package)-[:BUNDLES]->(:Package)                                          // ships inside it: only the bundler's accounts can change it
```

Quantified paths with `ANY SHORTEST`, `CALL` subqueries, a full-text index, temporal types, explicit transactions for a rolled-back takeover, `PROFILE` in the page's console. The feature table with a file for each row: [docs/relate.md](docs/relate.md). Everything Relate offers and what was tried and dropped: [docs/relate-features.md](docs/relate-features.md).

## Where the data lives

Single-file Relate stores in [`stores/`](stores/), committed so you can inspect the graph without running anything else:

| Store | What is in it |
| --- | --- |
| [`stores/node-red.rl`](stores/node-red.rl) | Node-RED, the project the demo opens with: 893 packages (385 in production) plus the project itself as the `<root>` package, the accounts that can publish them and their release history |
| [`stores/acme-webshop.rl`](stores/acme-webshop.rl) | The example web shop worked through in [docs/numbers.md](docs/numbers.md) |
| [`stores/projects.rl`](stores/projects.rl) | Five of the seven projects in docs/numbers.md in one graph, `(:Project)-[:RUNS]->(:Package)`: 37 accounts can publish code that runs in all five. Bundled copies count through their bundler, so Node-RED has 264 `RUNS` edges, fewer than its 385 production packages |
| [`stores/shai-hulud-2.rl`](stores/shai-hulud-2.rl) | The worm analysis in [docs/worm-reach.md](docs/worm-reach.md) |

A `Person` node is any npm account the graph knows about: the ones that can publish, but also uploaders of installed versions and accounts in the release history, and the stores keep dev tools too. So `MATCH (p:Person) RETURN count(p)` is larger than 169 and differs between the page, the CLI and a store; the accounts that can publish are the ones with a `MAINTAINS` edge to a production package, as in the queries below. No extra install is needed to read them: after `npm ci`, the native client in `node_modules` opens a store directly.

```sh
node --input-type=module -e "import { Database } from '@relate/relate'; const db = await Database.open('stores/node-red.rl', { readOnly: true }); const r = await (await db.connect()).query('MATCH (p:Person)-[:MAINTAINS]->(k:Package) WHERE NOT k.dev RETURN count(DISTINCT p) AS accounts', {}); console.log(r.rows)"   # [ { accounts: 169 } ]
```

The same queries with the `relate` command-line tool ([install](https://relatedb.ai/docs/get-started/install); it is not an npm dependency):

```sh
relate --database stores/node-red.rl --read-only \
  "MATCH (p:Person)-[:MAINTAINS]->(k:Package) WHERE NOT k.dev RETURN count(DISTINCT p) AS accounts"   # 169
relate --database stores/projects.rl --read-only \
  "MATCH (p:Project) WITH collect(p) AS projects MATCH (m:Person) WHERE all(p IN projects WHERE EXISTS { (p)-[:RUNS]->(:Package)<-[:MAINTAINS]-(m) }) RETURN count(m) AS accounts"   # 37
relate serve --bolt 7687 --database stores/node-red.rl --read-only   # then Neo4j Browser, see docs/neo4j-browser.md
```

A test checks that `node-red.rl` and `acme-webshop.rl` give the same answers as the WebAssembly build in the page, and that `projects.rl` answers 37. `npx tsx scripts/build-store.ts node-red` writes them again; the CLI writes a `<project>.rl` for any lockfile you give it.

## Limitations, in short

For a project you bring yourself, the browser counts the maintainers listed on each package's latest release, while the CLI reads npm's exact write-access list, so the page can show more accounts than the CLI; the bundled examples use the exact lists (so uploading Node-RED's own lockfile shows more than its 169). The stores keep dev tools, so `Person.keyState` counted there differs from the page's production-only 114 sleeping keys. Everything is resolved for one machine (Linux x64). The blast radius is structural: who *would* run a package's code, not whether a version is vulnerable. All of it: [docs/limitations.md](docs/limitations.md).

**What the graph does not do.** It does not make a coding agent more accurate: in our own [agent evaluation](eval/README.md), an agent with a shell answered about as accurately as the same agent with the graph (30 of 30 with the graph, 27 of 30 without, in the first set; the later sets tied or went to the shell). What the graph changed: in the first set a median of 19 seconds a question instead of 51 (npm's maintainer lists were already in the graph), and in that set an agent with nothing but two read-only Cypher tools, no shell and no network, got every answer right. The case for Relate here is that one store answers the page, the CLI, CI, Neo4j Browser and an agent with the same queries, and that "what if" is a write in a transaction that is rolled back.

## Tools and AI use

Relate (`@relate/relate-wasm` 1.5.0, `@relate/relate`, the `relate` CLI), React, Vite, TypeScript, Cytoscape.js, `semver`, `yaml`, `tsx`; data from the public npm registry and GitHub.

**How this was built.** Keyholders was built in an AI-native workflow with Claude Code: coding agents implemented each feature on its own branch, every change went through a pull request with screenshots and live tests, and separate agents acted as a strict jury each round, whose findings drove the next fixes. All numbers come from public npm and GitHub data.

## License

MIT
