# How Keyholders uses Relate

## Mode

- **In memory, in the browser:** `@relate/relate-wasm` runs in a dedicated Web Worker (`src/worker/db.worker.ts`). It holds two graphs, everything in the lockfile and only what runs in production, and the toggle switches between them.
- **Single file, for inspection:** the CLI writes every graph it builds as a `.rl` file with the native Node.js client (`@relate/relate`). The committed stores in [`stores/`](../stores/): `node-red.rl` (the project the demo opens with), `acme-webshop.rl` (the worked example), `projects.rl` (five real projects in one graph, `(:Project)-[:RUNS]->(:Package)`) and `shai-hulud-2.rl` (the worm analysis) are written the same way by the build scripts in [`scripts/`](../scripts/). A test checks that `node-red.rl` and `acme-webshop.rl` give the same answers as the WASM build.
- **Served:** the same file behind `relate serve`: Bolt for Neo4j Browser and any Neo4j driver, the HTTP Query API, and MCP for coding agents ([below](#the-same-graph-in-the-neo4j-ecosystem)).

## Relate features used

| Relate feature | What Keyholders uses it for | Where | Docs |
| --- | --- | --- | --- |
| WASM build in a Web Worker | The whole graph lives in the browser; the lockfile never leaves it | [`src/worker/db.worker.ts`](../src/worker/db.worker.ts) | [docs](https://relatedb.ai/docs/guides/embed/browser/) |
| Cypher 25 quantified paths, `ANY SHORTEST` / `ALL SHORTEST` | Blast radius, chains from an account to your app, the account focus view | [`src/core/graphdb.ts`](../src/core/graphdb.ts) | [docs](https://relatedb.ai/docs/reference/cypher/patterns/) |
| `CALL (x) { ... }` subqueries, `OPTIONAL CALL`, `EXISTS { ... }` | Ranking every account and every direct dependency in one statement each | [`src/core/graphdb.ts`](../src/core/graphdb.ts) | [docs](https://relatedb.ai/docs/reference/cypher/composing-clauses/) |
| Range indexes and a `FULLTEXT` index, `SEARCH ... SCORE AS` | Fast lookups by key and account; the package search box | [`src/core/graphdb.ts`](../src/core/graphdb.ts) | [docs](https://relatedb.ai/docs/guides/cypher/full-text-and-hybrid-search/) |
| `PROFILE` | The console shows the executed plan: operators, rows, db hits, time | [`src/App.tsx`](../src/App.tsx) | [docs](https://relatedb.ai/docs/reference/cypher/explain-and-profile/) |
| `renderResult`, `isWasmTrap` | Any console result with nodes or paths is drawn as a graph; a trapped instance is replaced | [`src/worker/db.worker.ts`](../src/worker/db.worker.ts) | [docs](https://relatedb.ai/docs/reference/api/wasm/) |
| Native Node.js client | The `keyholders` CLI builds the same graph and writes it to a file | [`src/cli/relate-node.ts`](../src/cli/relate-node.ts) | [docs](https://relatedb.ai/docs/guides/embed/node/) |
| Single-file `.rl` store | The four committed stores in `stores/` and every `<project>.rl` the CLI writes | [`stores/`](../stores/) | [docs](https://relatedb.ai/docs/reference/storage/formats/) |
| Read-only open | The committed store is opened read-only by tests and examples | [`test/store.test.ts`](../test/store.test.ts) | [docs](https://relatedb.ai/docs/guides/storage/read-only-and-follow/) |
| One graph for two lockfiles: property patterns inside quantified paths (`-[:DEPENDS_ON {after: true}]->+`) | The trust diff: new accounts and the chain each one comes in through | [`src/core/diff.ts`](../src/core/diff.ts) | [docs](https://relatedb.ai/docs/reference/cypher/patterns/) |
| `relate serve` over Bolt | The store in Neo4j Browser and any Neo4j driver | [below](#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/bolt/) |
| HTTP Query API | The store from `curl` or any HTTP client | [below](#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/http-query-api/) |
| MCP server | A coding agent asks the graph before it adds a dependency | [below](#the-same-graph-in-the-neo4j-ecosystem) | [docs](https://relatedb.ai/docs/guides/serve/mcp/) |
| Explicit transactions (`begin` / `rollback`) in the native client | `--takeover` writes an attack into the graph, answers with Cypher, and rolls it back; the store is unchanged | [`src/core/takeover.ts`](../src/core/takeover.ts) | [docs](https://relatedb.ai/docs/guides/embed/node/) |
| Temporal types (`datetime`, `duration`) | Each account's last release as a Relate datetime; one statement marks every key `active`, `asleep` or `never` | [`src/core/keys.ts`](../src/core/keys.ts) | [docs](https://relatedb.ai/docs/reference/cypher/) |
| A CI gate | `keyholders --diff git:origin/main --max-new-accounts 0` fails a pull request that adds accounts | [`src/cli/main.ts`](../src/cli/main.ts) | [docs](https://relatedb.ai/docs/guides/agents/use-in-ci/) |

A 5 s watchdog terminates the worker on a runaway console query and reloads the graph, so the page never hangs.

## Why this mode

A lockfile is private, so the database runs where the file already is: in the user's browser. Nothing is uploaded, there is no server to run or pay for, and the whole graph (hundreds of packages, a few thousand edges) loads in well under a second. The single-file store lets judges and users query the same graph from the command line without running the app.

## What the graph models

```
(:Package {key, name, version, license, dev, workspace, bundled, provenance, trusted})-[:DEPENDS_ON {range, kind}]->(:Package)
(:Package)-[:BUNDLES]->(:Package {bundled: true})   // ships it inside its own tarball
(:Person {name})-[:MAINTAINS]->(:Package)   // can publish the next version
(:Person {name})-[:PUBLISHED]->(:Package)   // uploaded the version you run
(:Person {name})-[:RELEASED {first, last, releases, attested}]->(:Package)   // release history: is the key in use?
(:Project {name})-[:RUNS]->(:Package)   // stores/projects.rl only: a package that project runs (bundled copies count through their bundler)
```

- The project itself is the `Package` with key `<root>`. Packages are keyed by `name@version`.
- `range` is the version range the dependent asked for (`^4.3.1`), `kind` is `prod`, `optional`, `peer` or `dev` (dev only on the project's own edges).
- A `Person` is an npm account (some are bots). `MAINTAINS`: it can publish the package's next version. `PUBLISHED`: it uploaded the installed version (`_npmUser` in npm's record of that version). A version published through npm's trusted publishing has no `PUBLISHED` edge, because a CI workflow published it, not an account.
- `BUNDLES`: the lockfile marks the package `inBundle`, so it ships inside the bundler's tarball. A new release of it does not reach the project until the bundler publishes again, so a bundled package has no `MAINTAINS` edges: the bundler's accounts are the ones that can change it.
- `provenance`: the installed version has a signed, public record of the repository and workflow that built it. `trusted`: it was published through trusted publishing. Both are facts, not verdicts.

All Cypher lives in [`src/core/graphdb.ts`](../src/core/graphdb.ts). The graph answers come from Cypher queries; the steps outside Cypher are checking a version against a semver range (incident replay), and fetching one input of the release guard (the creation date of an added dependency). Whether another release line got a release in the three hours before is Cypher too (`MULTI_QUERY` in [guard.ts](../src/core/guard.ts)). The blast radius of one package:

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

## Where the data lives

- **Your lockfile:** only in your browser's memory, inside the worker. Closing the tab removes it.
- **Maintainers for your lockfile:** looked up live from the public npm registry (package names only).
- **A public repository:** its `package-lock.json` is fetched from raw.githubusercontent.com straight into the browser; the address bar keeps `?repo=owner/name` so the result can be shared.
- **Publish facts:** who uploaded each installed version and whether it has provenance, from npm's record of that version. The browser keeps npm's answers in `localStorage` (a day for maintainers, a month for versions) so a second visit is fast.
- **The example:** `public/examples/acme-webshop/` holds the lockfile, an earlier lockfile for the trust diff, a snapshot of npm's write-access lists and of the publish facts (`snapshot.json` has the dates). `stores/acme-webshop.rl` holds the same graph as a Relate store.
- **Incidents:** `src/data/incidents.ts`, with the bad versions and sources.


## The same graph in the Neo4j ecosystem

The example graph is committed as a single-file Relate store, [`stores/acme-webshop.rl`](../stores/acme-webshop.rl) (696 packages for Linux x64, 1,623 dependency links, 362 accounts). Open it with the [relate CLI](https://relatedb.ai/docs/get-started/install):

```sh
relate --database stores/acme-webshop.rl --read-only \
  "MATCH (m:Person {name: 'qix'})-[:MAINTAINS]->(p:Package) RETURN p.name, p.version ORDER BY p.name, p.version"
```

Each installed version is its own `Package` node, so a name can appear more than once.

`relate serve` puts the same file behind Neo4j's own protocols ([Neo4j Browser, step by step](neo4j-browser.md)). Checked with relate 1.5.0 on macOS, store opened read-only:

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

**MCP, for coding agents** (`relate serve --mcp stdio --database stores/acme-webshop.rl --read-only`): the server offers `get_schema` and `read_cypher` and refuses writes. Asked "if debug were compromised, which packages would run its code, and through which direct dependencies?", a coding agent read the schema, sent four `MATCH` statements and answered: in production through `express` and `axios`, plus four dev tools, the same as the app. The full run, with every statement, is in [docs/mcp-agent.md](mcp-agent.md).

`relate serve` writes a generated credential next to the store (`*.auth-token`); it is in `.gitignore`.

Rebuild it with `npm run store acme-webshop`.


## The questions, and the Cypher behind each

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

