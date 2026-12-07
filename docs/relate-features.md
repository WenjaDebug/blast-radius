# Everything Relate offers, and what Keyholders does with it

Read against the Relate 1.5.0 documentation (the [index](https://relatedb.ai/docs/llms.txt), the Cypher reference, the server and storage pages, the [cookbook](https://relatedb.ai/cookbook/)) on 3 December 2026. The short table of what is used, with code links, is in [relate.md](relate.md); this page is the full list, including what we tried and dropped and what we do not use.

**Depth:** *core* = an answer on the page or in the CLI depends on it. *used* = in the product, but not what an answer rests on. *checked* = run once and recorded, not part of the product. *no* = not used.

## Cypher

| Feature | Depth | In Keyholders |
| --- | --- | --- |
| `ANY SHORTEST` over a quantified path (`-[:DEPENDS_ON]->+`) | core | Every reach and blast-radius number. Relate plans it as a frontier walk: all 696 packages of the example from the project in 2 ms. [`graphdb.ts`](../src/core/graphdb.ts) |
| `ALL SHORTEST` | core | "Why is this installed": every equally short chain from the project to a package. |
| `SHORTEST k GROUPS` | core | An account's ways in by length: "2 chains of 2 links, 6 of 3, 14 of 4". [`routes.ts`](../src/core/routes.ts), `--why`, the `account_routes` tool, a console example |
| `CALL (x) { ... }`, `OPTIONAL CALL`, `EXISTS { ... }` | core | One statement ranks every account, every package or every direct dependency. |
| Property and `WHERE` conditions on the relationship inside a quantified path | core | The trust diff walks only links of the newer lockfile (`{after: true}`); the fix plan leaves dev links out (`WHERE x.kind <> 'dev'`). [`diff.ts`](../src/core/diff.ts), [`fixes.ts`](../src/core/fixes.ts) |
| Writes as questions: `DELETE` and `CREATE` of links, then undo | core | "The project without this package": the links into it are taken out, the ordinary walk is run again, the links are put back. This finds the narrow points (single packages that are the only way in for a group of accounts, also below the direct dependencies) and an account's gatekeepers. [`routes.ts`](../src/core/routes.ts) |
| Explicit transactions, `begin` / `rollback` (native client) | core | The takeover simulation writes an attacker's releases and rolls back; the removals above run inside a transaction on a store file, so the file never changes. The WASM build has no transactions; there the put-back is the undo, and a test compares the graph before and after. |
| Uniqueness constraints | used | `Package.key` and `Person.name`: Relate refuses a second node with the same key, and lookups use the constraint's index. |
| `FULLTEXT` index and the `SEARCH` clause with `SCORE` | used | The package search box. |
| `PROFILE` | used | The console shows operators, rows, db hits and time for any query. |
| Type predicate (`IS :: LIST<ANY>`), list comprehensions, `nullIf`, `coalesce` | used | Inside the ranking and incident queries. |
| `ACYCLIC` / `TRAIL` path modes | checked | Counting every chain to one package (`ACYCLIC`): 3,627 chains to `debug`, 2.8 s. Too slow to put on the page for a number nobody needs; shortest chains by group say the same thing. |
| A condition on the node inside the repeated pattern, `((a)-[:DEPENDS_ON]->(b) WHERE b <> x)+` | tried, dropped | It was our first form of "without this package": 25 ms on a 511-package production graph, the same answers as a plain walk. On the example's full graph (698 packages, dev tools, more links) it ran out of memory. We replaced it with the write-and-undo form above. |
| `shortestPath(...) WHERE none(n IN nodes(p) ...)` | tried, dropped | Correct on 177 packages; did not finish in four minutes on 511 when no chain was left. |
| `COUNT { }` subqueries, `NEXT` | checked | They run (1 ms each on the example). Nothing on the page needed them. |
| Vector index, hybrid search | no | The graph has no text to search by meaning; package names are found by the full-text index. Adding embeddings would be decoration. |
| Temporal types: `datetime()`, `duration({years: 2})`, date comparison and `max()` over datetimes, `toString` | core | Sleeping keys: `RELEASED {first, last}` edges carry Relate datetimes, and one statement classifies every account as `active`, `asleep` or `never` (`last < datetime($asOf) - duration({years: 2})`); packages nobody has released in two years. [`keys.ts`](../src/core/keys.ts), [backtest.md](backtest.md) |
| `COLLECT { }` subquery | used | The accounts of each unattended package, in the same row. [`keys.ts`](../src/core/keys.ts) |
| Geospatial, `LOAD CSV`, `CALL { } IN TRANSACTIONS` | no | No places; the graph is loaded with `UNWIND $rows` (a few thousand rows). |
| Graph types, the ontology procedures (preview) | no | Preview features that need an environment switch; not something a judge's clone should depend on. |

Relate ships no graph-algorithm library (`gds.*` procedures are refused), so reach, narrow points and the fix plan are written as Cypher walks, not as a call to a procedure. The fix plan is a greedy set cover in the graph: one walk writes a temporary `(:Person)-[:FIX_VIA]->(:Package)` edge from each account to every direct dependency that brings it, each step is one query (accounts with a single remaining `FIX_VIA` edge, grouped by that dependency, biggest group first), and the edges are deleted at the end.

## Engines and stores

| Feature | Depth | In Keyholders |
| --- | --- | --- |
| WebAssembly build in a dedicated worker | core | The page. Two graphs in memory (production, everything). |
| `renderResult`, `isWasmTrap` | used | Console results as a drawn graph; a trapped instance is replaced and the graph reloaded. |
| Native Node.js client | core | The CLI, the GitHub Action, the MCP server, the tests of the committed stores. |
| Single-file `.rl` store, read-only open | core | `stores/*.rl` are committed; the CLI writes one per run. |
| Statement timeout | used | Set for agent queries; a child process with a time and memory limit backs it up, because one path query ran past the timeout. |
| OPFS store in the browser | no | A lockfile reloads in under a second, so there is nothing to keep; an earlier version had it and it was cut. |
| Directory store with the JSON codec ("diffable") | tried, dropped | We wanted `git diff` to show a new account. `graph.json` is one line and node ids are positions, so adding one package renumbers every node after it: the two example lockfiles differ in 193 kB of a 101 kB file. The trust diff (`--diff`) answers the question instead. |
| Parquet and Markdown codecs, `relate clone`, live follow, durability modes | no | One writer, one file, written once. |

## Servers and the ecosystem

| Feature | Depth | In Keyholders |
| --- | --- | --- |
| MCP | core | Two servers. `relate serve --mcp` on the written store (checked with a coding agent, [mcp-agent.md](mcp-agent.md)), and `keyholders --mcp`, which adds tools that write: a trust diff before an install, a takeover simulation, the fix plan, narrow points, an account's ways in, the project without some packages. |
| Bolt, HTTP Query API | checked | The committed store answers the stock `neo4j-driver` and `curl`; transcripts in [relate.md](relate.md). |
| CI | core | The Action and `--max-new-accounts` run the native client; Keyholders runs it on its own pull requests. |
| Extensions (`relate run <name>`) | no, next | An extension is an MCP client that Relate starts and that writes with `write_cypher`. Keyholders as an extension (`relate run keyholders ./project -d trust.rl`) would reuse the CLI's loader. It needs the `relate` binary to check, which the build environment could not install. |
| `git-to-graph` (first-party extension) | no | Would link "who in your team merged the update" to "which accounts it added". The same binary limit applies. |
| `relate pull` / `push` (Neo4j, Aura), agent skill, agent memory recipes | no | No Neo4j instance in the picture; the graph is rebuilt from the lockfile every time. |

## Does the graph do something a list cannot?

Measured, not claimed: [the agent evaluation](../eval/README.md) asks six questions about chains and removals of the same rows as a graph, as CSV files without code execution, and as CSV files with a shell.
