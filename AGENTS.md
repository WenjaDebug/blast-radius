# Working on Keyholders (for coding agents)

Read this before changing anything. Humans: see README.md.

## Goal and deadline

Hackathon entry for the Relate by Neo4j Hackathon. Submission closes
**Friday 11 Dec 2026, 18:00 PST** (Sat 12 Dec 03:00 Zurich). Plan to be done
Friday 11 Dec, 18:00 Zurich. The judges score (out of 100):

1. Relate and connected context (30): graph relationships carry the use case; the project runs as described.
2. Functionality and completeness (25)
3. Usefulness (20)
4. Documentation and reproducibility (15)
5. Creativity (10)

So: a judge must be able to open the demo link, click one button and see it work. Reliability beats features.

## Rules that must hold

- Public GitHub repo with the topic `relate` (and `relate-neo4j-hackathon`).
- All work is new since 11 Nov 2026. No code copied from other projects without disclosure in README.
- Significant AI use is disclosed in README ("Tools and AI use").
- Never commit API keys, tokens, IP addresses, local file paths, e-mail addresses or anything else that points to the author or a machine. The app needs no keys.
- AI use is disclosed once for the whole project, in the README and the submission, not per commit. Commit author is the repository owner.
- Never store or display maintainer e-mail addresses. Usernames only.

## Layout

| Path | What |
| --- | --- |
| `src/core/lockfile.ts`, `src/core/pnpm.ts`, `src/core/yarn.ts` | package-lock.json (v2/v3), pnpm-lock.yaml (v6 to v9) and yarn.lock (Yarn 1 and Berry, with the package.json files for the dev split) to the same graph. Pure, tested. |
| `src/core/fixes.ts` | The fix plan: which direct dependencies, replaced, cut the most accounts (greedy, recounted with Cypher after each step). Page, CLI and the `fix_plan` MCP tool. |
| `src/core/takeover.ts` | `--takeover` / `simulate_takeover`: an account takeover written into the graph in an explicit transaction, answered with Cypher, rolled back. Native client only (the WASM build has no explicit transactions). |
| `src/core/graphdb.ts` | Every Cypher query. Pure (takes anything with `execute`), tested in Node. |
| `src/core/npmMeta.ts` | Maintainers, licenses and publish facts from registry.npmjs.org. |
| `src/core/history.ts`, `src/core/keys.ts` | Release history per account (from npm's full package documents), the first, TypeScript release guard (`checkRelease`, kept as the reference for four signals), and sleeping keys in the graph (`RELEASED` edges, `Person.keyState`). Snapshots: `public/examples/<name>/history.json` (`scripts/snapshot-history.ts`). |
| `src/core/guard.ts` | The release guard in Relate: `(:Person)-[:UPLOADED]->(:Release)`, one Cypher statement (`GUARD_QUERY`), `guardUpdate` for CLI, MCP and the Action. `scripts/guard-history.ts` replays a repository's lockfile commits. |
| `src/core/backtest.ts`, `src/data/takeovers.ts` | The backtest on real takeovers; `scripts/backtest.ts` (offline from `data/backtest/logs.json`) writes the page's `public/examples/backtest.json` (and `backtest-held-out.json` for `HELD_OUT`, listed before scoring). |
| `src/core/org.ts` | `keyholders org`: many lockfiles in one graph, `(:Project)-[:RUNS]->(:Package)`; accounts by projects reached, greedy cover, sleeping and blind-spot keys across projects. `docs/org.md`. |
| `src/core/diff.ts` | Trust diff: two lockfiles in one graph (`before`/`after` flags), new accounts with their chain. |
| `src/cli/` | The `keyholders` CLI (`main.ts`), `--add` what-if installs (`whatif.ts`), the `--mcp` server (`mcp.ts`), the native Relate adapter. |
| `src/worker/` | Relate runs in a Web Worker; `client.ts` is the promise API. |
| `src/App.tsx`, `src/components/` | UI. |
| `public/examples/<name>/` | Bundled demo: lockfile + maintainers snapshot (offline, no rate limits). |
| `test/` | Vitest. `test/relate.ts` loads the WASM synchronously for Node. |
| `scripts/` | `snapshot-example.ts`, `report.ts`, `build-store.ts`, `build-projects-store.ts`, `compare-sources.ts`, `history-diff.ts` (run with `npx tsx` or the npm scripts). |
| `eval/` | Agent evaluation: questions, truth (computed without Relate), prompts, transcripts, results. See `eval/README.md`. |
| `stores/` | Committed single-file Relate stores: Node-RED (`node-red.rl`, the demo default), the example, and five real projects in one graph (`projects.rl`). Rebuild after changing the graph model. |
| `docs/ROADMAP.md` | Open tasks, in priority order. Pick from the top. |

## Commands

```sh
npm install
npm test          # must pass before every commit
npm run build     # tsc + vite; must pass before every commit
npm run dev
npm run report acme-webshop
```

## Relate facts learned the hard way

- API: `new RelateDb()`, `db.execute(cypher, JSON.stringify(params))` returns a JSON string envelope `{columns, rows, stats, error}`. Errors come back in `error`; they do not throw. `GraphDb.run` turns them into exceptions.
- In Node: `initSync({ module: readFileSync(<relate_bg.wasm>) })`. In the browser with Vite: `init({ module_or_path: wasmUrl })` with `?url` import.
- **Never** write an unanchored variable-length pattern over many targets, e.g.
  `MATCH (t:Package) MATCH (x)-[:DEPENDS_ON*]->(t)`. It enumerates every path and hangs (measured: did not finish in 5 min on 1,328 packages).
  Update for relate 1.5.0 (2 Dec 2026): a single unanchored `-[:DEPENDS_ON*]->` count now plans as `FrontierNfa` and finished in 23 ms on 177 packages, but a two-stage one (`(a)-[*]->(b)-[*]->(c)`) still ran past 5 s on 698. The console's watchdog covers that; app queries stay anchored.
  Anchor on one node (`{key: $key}`, ~10-30 ms) or wrap per-node work in `CALL (t) { ... }` (all 1,232 packages ranked in ~150 ms).
  Prefer `ANY SHORTEST (x)-[:DEPENDS_ON]->+(t)` over `-[:DEPENDS_ON*]->` for reachability.
- **Never put a WHERE inside a quantified relationship pattern** (`-[x:DEPENDS_ON WHERE ...]->*`, `((a)-[]->(b) WHERE ...)+`). It takes Relate off its fast reachability path: 25 s instead of 0.2 s for the fix plan on Cal.com, minutes instead of 0.6 s for the takeover, and one form ran out of memory. Filter after the walk, or copy the edges you want into their own relationship type and walk that (`src/core/takeover.ts`).
- `MATCH (h)-[:DEPENDS_ON]->*(k)` over many start nodes enumerates paths and hits the 256 MB value limit on the small-world store; `MATCH ANY SHORTEST (h)-[:DEPENDS_ON]->*(k)` answers the same reachability in 8 s for 17,124 starts.
- `all` is a reserved word; do not use it as a variable.
- Aggregations need every non-aggregated expression as a grouping key (`WITH t, collect(x) AS xs`).
- A WASM trap (panic, stack overflow) kills the instance; the worker drops it and starts a new one on the next call.
- Dependency graphs have cycles (3 in the example). Queries must tolerate them.
- Node: `@relate/relate` (native, installs a `@relate/relate-linux-x64` etc. optional dependency) opens `:memory:`, a directory, or a `.rl` file. `conn.query(cypher, params)` returns `{columns, rows}` and throws `RelateError`. `src/cli/relate-node.ts` adapts it to the `execute` interface.
- `@relate/relate` has no `close()`: a process cannot open the same `.rl` file twice, and `Database.open` fails with "internal error" for a file that does not end in `.rl`. `setStatementTimeout` stops some runaway queries, not all (an unbounded path count ran past 120 s with a 5 s limit). `src/cli/guarded.ts` runs agent queries in a child process with a time and memory limit for that reason.
- If relatedb.ai is not reachable from your environment, the `relate` CLI cannot be installed; the npm packages still work. Docs: https://relatedb.ai/docs/llms.txt (add `.md` to any docs URL).

## Working agreement for multiple agents

- One agent builds, another reviews. The reviewer follows README from a clean clone as a judge would, and files findings in `docs/REVIEW.md`.
- Small commits on `main`, each with tests passing. No force-push.
- Update `docs/ROADMAP.md` when you finish or add a task.
