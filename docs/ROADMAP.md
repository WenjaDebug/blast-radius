# Roadmap

Priority order. Done items move to the bottom with the date.

## Must have (judges see these)

1. **"What if?" incident form**: package plus malicious version (and optional account), through the same semver-per-edge replay, for the day of the next incident.
2. **Incidents as graph data**: `(:Incident)-[:HIJACKED {badVersion}]->(:Package)`, `(:Incident)-[:VIA]->(:Person)`, so the console and an MCP agent can ask about them.
3. **README**: console, Bolt and MCP transcripts, schema.
4. **README polish**: final AI-use statement, setup tested from a clean clone.

## Should have

- "Who else could break X?" for a package: all its maintainers and their other reach.
- Licence view: transitive copyleft (GPL/AGPL) with the path that brings it in.
- Cache maintainer lookups in `localStorage` between visits.

## Could have

- MCP: a small Node script that serves the graph with `relate serve --mcp`, so a coding agent can ask "what is the blast radius if I add package X?" Requires the `relate` CLI.
- Export the graph as a Relate single-file store for download.

## Done

- 2026-12-06: Sleeping keys and the release guard. The release history of every package goes into the graph (`(:Person)-[:RELEASED {first, last}]->(:Package)`, Relate datetimes; `Person.keyState` set in Cypher): accounts that can publish but have not released here in two years or ever, with their reach, and packages where every key is asleep. The guard checks each version an update brings against its package's history (build record gone, first-time uploader, key or package silent for two years); backtest on 10 real takeovers 2018 to 2026 (6 flagged, misses explained) and its noise on ordinary 2026 releases (`docs/backtest.md`). Page panel, CLI (`--max-flagged-releases`, `--no-history`), MCP (`check_release`, `sleeping_keys`), history snapshots for the examples.

- 2026-12-03: Small world 2026 (`docs/small-world.md`): Zimmermann et al.'s measurement repeated on npm's 17,124 high-impact packages in one Relate store; 9 accounts reach half of them, 47% can be published by one account alone. Each account's reach across npm shows on the page and in the CLI.
- 2026-12-03: ChainDrop replay (30 releases of 4 Aug 2026), and the axios release as a pull request with its trust diff. Fixed: pnpm lockfiles record no ranges below the project, and an empty range read as `*`, so replays on pnpm projects counted every request.
- 2026-12-03: Fix plan on the page: "Try without it" recounts live, and the naive cut is shown for comparison. `test/claims.test.ts` recomputes every number in the README, the findings and the small-world page. `hooks/pre-install.mjs` for coding agents. pnpm 11 `allowBuilds` next to `npm approve-scripts`. Footer: Relate version and measured load time.
- 2026-12-03: No lockfile? A library repository or a bare package name (`express`, `express@4`) is resolved in the browser the way a fresh npm install picks versions (`src/core/resolve.ts`, same package set as npm for express, next and jest apart from alias names). The CLI does the same: `keyholders express`, or `owner/name` for a repository without a lockfile.
- 2026-12-03: Code that runs at npm install: packages with an install script (lockfile flag stored as `Package.installScript`), who can publish them, the chain, and the `npm approve-scripts` line for npm 12 (page, CLI, JSON).
- 2026-12-03: `--replace old=new` measures a replacement (npm resolves; trust diff of both sides); the fix plan names well-known alternatives as leads, and the page shows the measured swaps for the example (2 of 6 would add accounts).
- 2026-12-03: Takeover on the page: "Play out the takeover" on an account writes the attacker's releases into a scratch copy of the graph in the worker (no transactions in WASM), same queries and numbers as the CLI.
- 2026-12-03: Second replay: the axios takeover of 31 March 2026 (axios 1.14.1 and 0.30.4, checked against npm's publish times); replay now checks every bad release of a name.
- 2026-12-03: Fix plan computed from the graph (`src/core/fixes.ts`): the direct dependencies whose replacement cuts the most accounts, recounted by Relate after each step; on the page, in the CLI and as the `fix_plan` MCP tool. npm lookups survive rate limits (shared rate gate honouring Retry-After, slow second pass, blocked-registry breaker) and fall back to a bundled snapshot of about 10,000 package names instead of blanking the headline. README cut to one screen per topic, details in docs/.
- 2026-12-02: GitHub Action (`action.yml`): one comment per pull request with the accounts it adds and the chain of each, job summary, fails above `max-new-accounts`; Keyholders runs it on its own pull requests.
- 2026-12-02: Takeover simulation: `--takeover <account>` and the `simulate_takeover` MCP tool write the attacker's new releases into the graph in an explicit Relate transaction, answer with Cypher, and roll back (store unchanged, checked). Monorepos: `--workspace` and a picker on the page. CLI runs from a commit tarball (no git or SSH).
- 2026-12-02: Yarn lockfiles, Yarn 1 and Yarn 2+ (Berry), with the `package.json` files for the dev split (GitHub, upload, CLI, git revisions). Same production packages as npm for webpack (Yarn 1 and Yarn 4) and prettier. Outline as a Yarn snapshot.
- 2026-12-02: pnpm lockfiles, v6 to v9. Excalidraw as a pnpm snapshot.
- 2026-12-02: Bundled dependencies: `Package.bundled` and `(:Package)-[:BUNDLES]->(:Package)`; a bundled package has no `MAINTAINS` edges, because only the bundler can change that copy. Node-RED: 171 accounts instead of 203. `stores/projects.rl` lists `bundledIn` per package (834 accounts instead of 855; still 37 reach all five).

- 2026-12-02: Agent evaluation set B (multi-hop, three projects at once), committed before it ran: 13/14 with the graph and without. `keyholders --mcp` stops each `read_cypher` query after 30 s or 2 GB of memory, in a separate process, and keeps serving (one agent query hung the eval's MCP server for good).

- 2026-12-02: For coding agents: `--add <package>` answers before an install which accounts it would add (npm resolves a lockfile-only copy, no scripts), and `--mcp` serves the graph over MCP with `trust_diff_install`, `get_schema` and `read_cypher`. Agent evaluation in `eval/`: 10 fixed questions on 3 real lockfiles, an agent with the graph over MCP vs with the lockfile and npm CLI, truth computed without Relate, transcripts committed. Headline graph above the fold; account view labels stay readable.
- 2026-12-02: Trust diff as one Relate graph: both lockfiles load into one graph with `before`/`after` flags on packages, DEPENDS_ON and MAINTAINS, and shared Person nodes; new accounts, their reach and the shortest chain each one comes in through are one Cypher query (page, CLI, Cypher panel). The answer ends in "What you can do about it" (lockfile and `npm ci`, release age, `npm audit signatures`, the pinned CI command). The CLI is pinned to a commit in docs (`#f10df86`; a release tag needs the GitHub web UI); web-only packages moved to devDependencies, so `npx` installs 8 packages (11 accounts); CI runs Keyholders on its own lockfile.
- 2026-12-02: Trust diff, in the browser and the CLI: an earlier lockfile (a branch, tag or commit of the GitHub project, a file, or the example before next-auth) loads into a second pair of Relate graphs, and the page lists the accounts the update added (with what they can publish and their reach), the ones gone, and new packages only one account can publish. CLI `keyholders` (`npx github:WenjaDebug/blast-radius <lockfile|owner/name>`): the same answers with the native client, a `.rl` store and the MCP command, `--diff git:<rev>` and `--max-new-accounts` for CI. Production accounts are looked up first (socket.io: answer after 2 s instead of 19 s). Replay: what would have stopped it (lockfile and `npm ci`, minimum release age with sources).

- 2026-12-02: How the versions you run reached npm: per installed version, the uploading account (`(:Person)-[:PUBLISHED]->(:Package)`), provenance and trusted publishing, from npm's version records; a section with the counts and the uploaders ranked by reach, and the account view says what it uploaded. For an uploaded lockfile it runs in the background after the headline (cached in localStorage); the example ships `releases.json`, and the committed store has it too.

- 2026-12-02: Renamed to **Keyholders** ("who can ship code into your app?"). Any public GitHub repository by link (`owner/name`, repo, folder or file URL; `?repo=` in the address), fetched from raw.githubusercontent.com in the browser, with clear messages for pnpm/Yarn/Bun, missing lockfiles and typos; five tested one-click projects (Uptime Kuma, Node-RED, OWASP Juice Shop, Jellyfin Web, NestJS: 17 to 31 s each, all lookups live); progress count and Cancel; npm answers cached in localStorage for a day. npm workspaces (monorepos): root edges to every workspace, names from the link entries, workspace dev dependencies (tested on socket.io, nestjs/nest, bitwarden/clients, Kong/insomnia). `os`/`cpu`/`libc` given as a single string (sass-embedded). The example opens by itself; the answer comes before the input box. The account view draws the account and its MAINTAINS edges; chains run top to bottom on phones.

- 2026-12-02: Jury round 4. "Ask the graph yourself": a Cypher console on the in-browser graph with six example queries, results as a table or drawn as a graph (Relate's `renderResult`), and PROFILE plans; a 5 s watchdog stops the worker and reloads the graph, so a runaway query cannot freeze the page. Package search on a FULLTEXT index via the SEARCH clause. Headline moved above the stats; counting notes folded into "How we count". A visible warning when more than 20% of npm lookups fail. Verified on the committed store with relate 1.5.0: `relate serve --bolt` answers the stock neo4j-driver 6.3.2 (server agent Relate/1.5.0, Bolt 5.4), and `relate serve --mcp stdio` lists `read_cypher` and `get_schema`.

- 2026-12-02: "Which dependency makes you trust the most accounts?" (`trustByDirect`): per direct dependency, the accounts that can publish anything below it, and the ones no other dependency brings in. Ranking table, a view per dependency with those accounts, and a second sentence in the headline.

- 2026-12-02: Progress bar for the Relate download. The worker streams the `.wasm` itself (still compiled while streaming) and reports progress to the page; the bar shows from page load and says "Waiting for Relate" once someone has clicked.

- 2026-12-02: Slow-connection check (Chrome throttling, gzip like Pages). The Relate worker now starts downloading the `.wasm` (2.7 MB gzipped) as soon as the page opens, and the Cytoscape graph is a separate chunk (main JS 715 kB to 272 kB). Fast 3G: page 0.8 s; headline 14.9 s when clicking at once, 6.8 s after 8 s of reading. Slow 4G: page 0.4 s; headline 6.3 s at once, 1.3 s after 8 s. README screenshot of the replay.

- 2026-12-02: Jury review round 2 fixed. Graph resolved for one machine (Linux x64 glibc, `forPlatform`): platform builds for other systems no longer inflate counts (sharp, @next/swc). `devOptional` counts as dev. Replay leads with one sentence, worst case folded away. "In production" instead of "in your app".

- 2026-12-02: Jury review round 1 fixed. `DEPENDS_ON {range, kind}`; incident replay counts only requests whose range accepts the bad version (fresh install in the attack window) and shows the name-only match as worst case. Production vs everything toggle (two Relate graphs in the worker), headline defaults to production. README follows the hackathon template and describes the example lockfile accurately. Rows act as buttons (keyboard too). "Show the Cypher behind this" under every answer.

- 2026-12-02: Headline sentence after loading (most-trusted account, its reach and direct dependencies). Readable graphs: by default one shortest chain per affected direct dependency (`spreadPaths`), drawn left to right, full subgraph on demand (`spreadEdges`). The same graph now shows a single package, an incident replay and an account takeover. Tables wrap on tablets.

- 2026-12-02: Deployed to GitHub Pages (https://wenjadebug.github.io/blast-radius/), live URL in README; example and incident replay work there with no console errors.

- 2026-12-02: Independent review (judge's view) fixed: publishers from npm's current write-access list instead of each version's frozen list; peer dependencies as edges (0 unreachable packages now); counts exclude the project and self-cycles; error handling on every action; realistic example `acme-webshop` (Next.js, 30 direct deps, 766 packages); neutral wording for the accounts ranking.

- 2026-12-02: Incident replay of the September 2025 npm phishing (20 packages, sources in `src/data/incidents.ts`): 23 installed copies, 177 exposed packages in the example.

- 2026-12-02: Lockfile parser (v2/v3, nested node_modules resolution, workspaces links), tested.
- 2026-12-02: Graph model and all core Cypher queries, tested on a 1,232-package lockfile.
- 2026-12-02: Relate in a Web Worker, prototype UI with rankings, blast view and why-paths.
- 2026-12-02: Bundled example `react-express` with maintainer snapshot (no network needed for the demo).
- 2026-12-02: CI and GitHub Pages workflows.
- 2026-12-02: Committed single-file store `stores/acme-webshop.rl` (the overview's submission checklist asks for a persistent store judges can inspect), with a test that it matches the WASM build.
