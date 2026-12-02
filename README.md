# Keyholders

**Who can ship code into your app?** Every npm package you install comes with the accounts that can publish its next version. If one of them is taken over tomorrow, what in your project runs the attacker's code, and through which chain?

Keyholders turns a `package-lock.json` into a graph of packages *and the accounts that can publish them*, stores it in [Relate](https://relatedb.ai) (Neo4j's embedded graph database, compiled to WebAssembly), and answers that question with Cypher, entirely in your browser.

> Built for the [Relate by Neo4j Hackathon](https://relate.devpost.com/) (Nov 11 to Dec 11, 2026).

<img src="docs/replay.png" width="800" alt="Replay of the September 2025 npm phishing on the example web shop: three direct dependencies (axios, sharp, winston) carry the malware from four compromised packages (amber) into 13 packages that run it (red).">

## Try it in 30 seconds

1. Open the live demo: **https://wenjadebug.github.io/blast-radius/**
2. The example loads by itself: a lockfile that npm resolved for a typical Next.js web shop (a made-up `package.json` with 18 production and 12 dev dependencies, real packages from the npm registry). Resolved for one Linux x64 machine, that is 698 packages, 177 of which run in production.
3. Paste a public GitHub repository (`github.com/owner/name`), or tap one of the five real projects under the box (Uptime Kuma, Node-RED, OWASP Juice Shop, Jellyfin Web, NestJS). The browser fetches the committed `package-lock.json` from GitHub and asks npm who can publish each package (about 25 seconds for 1,000 packages, with a count and a Cancel button). Monorepos with npm workspaces work; for a lockfile in a subfolder, paste the link to that folder. A link like `?repo=louislam/uptime-kuma` opens a project directly.
4. Click **The phished maintainer (September 2025)** to replay a real attack on it, click the account name in the headline, or click any package to see the red spread through everything that would run its code. Switch between **Production** and **Everything, with dev tools** at the top.
5. Under the replay button, type a package and a version (**Or the next one: what if debug 4.4.4 were malicious?**) to check a release that has not happened yet.
6. At the bottom, **Ask the graph yourself**: run your own Cypher on the same in-browser graph, or tap one of six examples. Results come back as a table or drawn as a graph, and **PROFILE** shows how Relate ran the query. The console is read-only.

To check your own project, drop its `package-lock.json` (npm 7 or newer) onto the page. Your lockfile never leaves the browser. Only public package names and versions are sent to the npm registry to look up maintainers.

No account, no API key, no server.

## What it found in the example

Numbers from `npm run report acme-webshop`, for one Linux x64 machine, production first.

- **One account, almost a quarter of production.** 177 packages run in production. The account with the largest reach can publish code that 40 of them run (23%), through 4 of the 18 production dependencies. Counting dev tools, another account reaches 169 of 698 packages (24%).
- **One dependency, a sixth of the accounts.** Production trusts 140 npm accounts. `next-auth` (37 packages) brings in 54 of them, and 23 come in through nothing else: replacing it would take them off the list. `winston` also brings 23 that nothing else does. `next`, with 25 accounts, brings none of its own.
- **The September 2025 phishing, replayed honestly.** A fresh `npm install` without a lockfile during the roughly two hours the bad versions were online would have put the malware into production through `axios`, `sharp` and `winston`: 13 packages would have run it. Only 6 requests in production ask for a version range that includes a malicious release; matching by name alone (worst case) would have claimed 19 packages. With a committed lockfile and `npm ci`, nothing would have changed.
- **Not only on our example.** A real Docusaurus 3 lockfile (1,278 entries) loads in about 23 seconds in the browser, including 1,061 live npm lookups, and the September 2025 replay reaches it through `@docusaurus/core` and `@docusaurus/preset-classic`.
- **Dev tools are a separate risk.** Counting dev tools, 15 requests could have pulled the release, reaching 71 packages through 7 direct dependencies such as `jest` and `eslint`. That code runs on developer machines and in CI, which is what the Shai-Hulud worm went after a week later.

## Use case

Supply-chain attacks rarely hit the package you chose. They hit something four levels down:

- **2016, left-pad:** one unpublished 11-line package broke thousands of builds.
- **2024, xz-utils:** a maintainer account built up over years shipped a backdoor.
- **2025, npm phishing:** one phished maintainer account pushed malware into `chalk`, `debug` and other packages with billions of weekly downloads.

`npm ls` tells you what is installed. It does not tell you **who** you are trusting, or which single account could reach your app through which path. That is a graph question, and Blast Radius answers it:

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

- **Cypher 25 paths:** `ANY SHORTEST` and `ALL SHORTEST` path selectors with quantified patterns (`-[:DEPENDS_ON]->+`, `->*`), anchored on one node or wrapped in `CALL (x) { ... }` so they stay fast on cyclic graphs.
- **Subqueries:** `CALL` with scope clauses, `OPTIONAL CALL`, `EXISTS { ... }`, list comprehensions and map projections (the trust ranking is one statement).
- **Indexes:** range indexes on `Package.key` and `Person.name`; a `FULLTEXT` index on `Package.name`, searched with `SEARCH ... SCORE AS`.
- **The console:** any statement goes to the same `RelateDb`; `renderResult` turns node and path results into a graph to draw, and `PROFILE` returns the executed plan (operators, rows, db hits, milliseconds). A 5 s watchdog terminates the worker and reloads the graph, and `isWasmTrap` replaces an instance that trapped.
- **One engine, three ways in:** the WASM build in the browser, the native Node.js client for the committed `.rl` store, and `relate serve` for Bolt, the HTTP Query API and MCP on that same file (below).

### Why this mode

A lockfile is private, so the database runs where the file already is: in the user's browser. Nothing is uploaded, there is no server to run or pay for, and the whole graph (hundreds of packages, a few thousand edges) loads in well under a second. The single-file store lets judges and users query the same graph from the command line without running the app.

### What the graph models

```
(:Package {key, name, version, license, dev, workspace, provenance, trusted})-[:DEPENDS_ON {range, kind}]->(:Package)
(:Person {name})-[:MAINTAINS]->(:Package)   // can publish the next version
(:Person {name})-[:PUBLISHED]->(:Package)   // uploaded the version you run
```

- The project itself is the `Package` with key `<root>`. Packages are keyed by `name@version`.
- `range` is the version range the dependent asked for (`^4.3.1`), `kind` is `prod`, `optional`, `peer` or `dev` (dev only on the project's own edges).
- A `Person` is an npm account (some are bots). `MAINTAINS`: it can publish the package's next version. `PUBLISHED`: it uploaded the installed version (`_npmUser` in npm's record of that version). A version published through npm's trusted publishing has no `PUBLISHED` edge, because a CI workflow published it, not an account.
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
- **The example:** `public/examples/acme-webshop/` holds the lockfile and a snapshot of npm's write-access lists (`snapshot.json` has the date). `stores/acme-webshop.rl` holds the same graph as a Relate store.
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

- `npm run report acme-webshop` prints the headline numbers for a bundled example.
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
- **Data:** the public npm registry (maintainers and licenses per version).
- **AI:** Built with the help of AI coding assistants, directed and reviewed by the author. The submission description says how.

## Limitations

- npm only (no yarn or pnpm lockfiles yet).
- "Maintainer" means an npm account that can publish the package. The bundled example uses a snapshot of npm's write-access list (`public/examples/*/snapshot.json` has the date). For an uploaded lockfile the browser asks npm live and uses the maintainers listed on each package's latest release, because npm's exact write-access endpoint does not allow browser requests. Neither is a measure of trust or of who wrote the code.
- Peer dependencies count as dependencies (a Babel plugin runs inside `@babel/core`).
- The blast radius is structural: it shows who *would* run a package's code, not whether a given version is vulnerable.
- The incident replay assumes a fresh resolve without a lockfile in the attack window, where npm picks the newest version a range allows (the malicious releases were the newest). It does not know which installs actually happened.
- The production view uses npm's own `dev` and `devOptional` flags from the lockfile.
- Everything is resolved for one machine, Linux x64 with glibc (a typical server or CI runner): platform builds for other systems, such as sharp's dozen native packages, are left out, because one machine installs only its own.

- The console is read-only: statements with a writing clause are refused, and if a write gets through anyway (a procedure, say), Relate's write counters show it and the graph is reloaded. A statement that runs longer than 5 seconds is stopped.

## License

MIT
