# Agent evaluation: with and without the Keyholders graph

Does a coding agent answer supply-chain questions about a real project better when it can ask the Relate graph than when it has the lockfile and the npm CLI? Ten fixed questions on three public projects, each asked twice:

- **Graph:** the agent gets only two MCP tools, `get_schema` and `read_cypher` (read-only Cypher), on a Relate store of the project's lockfile and npm's maintainer lists.
- **Baseline:** the agent gets `package.json`, `package-lock.json`, a shell with the npm CLI and the public registry, and file tools.

Same agent, same model, same prompt text apart from one paragraph that says where the data is. Results: [results.md](results.md).

## In short: what the graph is and is not good for

Across both sets, an agent with a shell, the lockfile and the npm registry answered about as well as the same agent with the graph (set A 27/30 vs 30/30, set B 13/14 each). The graph is not what makes the answers right. What it changed:

- **Time, where maintainer data is needed.** The graph holds npm's maintainer lists already; the baseline fetched hundreds of registry documents per question. That is a cached-data advantage, not a better algorithm, and we report it as such.
- **An agent without a shell or network can answer at all.** A sandboxed coding agent with two read-only MCP tools gets the same answers. This is the case `keyholders --mcp` is built for, together with `trust_diff_install` before an install.
- **A new failure mode.** One graph run was lost to a runaway query; the MCP server now limits every query (set B below).

So the evaluation is evidence that the graph gives correct answers and that its server is safe to hand to an agent. It is not evidence that agents need it to be correct.

## What we found

| | Graph | Baseline |
| --- | --: | --: |
| Correct (exact match with the truth) | 30 / 30 | 27 / 30 |
| Median seconds per question | 19 | 51 |
| Wall time, all 30 questions | 22 min | 37 min |
| Tokens, all 30 questions | 8.0 M | 5.7 M |

- **Accuracy is close to a tie.** The baseline's three misses (Uptime Kuma q1 and q9, Juice Shop q1) all come from one edge of the definition: `prom-client` and `stream` list no maintainers on their latest release, and `npm view` then falls back to the package-wide list. The baseline agent noticed and used the fallback, which is a fair reading of the prompt; the truth and the graph use the latest release's list only. A capable agent with a shell writes its own small graph walker over the lockfile and gets these questions right.
- **The graph makes it faster and steadier.** With Cypher the agent answered in a median 19 seconds instead of 51, and never had to write a script, download hundreds of registry documents or keep files between steps. One graph run took 10 minutes, after ten Cypher errors on the way to a quantified-path query; it still answered correctly.
- **It does not save tokens.** Graph runs read schema and query results into context and used about 40% more tokens in total.

Run 1 of this evaluation had a wording problem: the prompt defined production packages by `"dev": true` only, while npm also marks `devOptional`, and question 10 did not say "production". Both setups lost points to it. We fixed the definitions in the prompt (the truth did not change) and ran all 60 again; the numbers above are from that second run.

## Set B: multi-hop questions, added after set A

Set A turned out to be home ground for an agent with a shell: counts and rankings it can script in one walk over the lockfile. Set B was written afterwards to test chains, ranges and several projects at once. Its questions and truth ([questions-b.ts](questions-b.ts), [truth-b.json](truth-b.json), prompts `prompts/*-b*.txt`) were committed before set B ran even once; it runs once and is reported as it comes out, in [results-b.md](results-b.md). One operator slip: the first launch of set B was cut off after two runs had finished (Juice Shop b1, both setups, kept as they were); the three runs still in progress were discarded unscored and started again with the rest. A second slip: the transcript cleaner crashed on one agent's shell command and stopped the runner; the runs that had finished were cleaned again from their raw output (their seconds are then the agent's own reported duration), and the nine that had not finished were discarded and run again. The discarded runs had not finished, so they had no answer; nobody looked at their partial output, and the reruns overwrote it (same file names), so it cannot be published.

One truth correction after the run, kept visible: in Node-RED, b3's first truth was 118, because it also counted five lockfile entries (`@emnapi/*`, `@napi-rs/wasm-runtime`, `@tybys/wasm-util`) that no dependency chain reaches. Both agents answered 113, which is right; the corrected truth is 113 (diff in the commit that changed [questions-b.ts](questions-b.ts)). No other answer changed.

| | Question | Answer |
| --- | --- | --- |
| b1 | If a malicious next patch release of `<a package whose dependents disagree>` were published, which installed packages' ranges would accept it? (`debug` in all three projects) | list |
| b2 | Which packages lie on every chain from the project to `<a package four or more links deep>`? | list |
| b3 | How many packages would disappear with the direct dependency `<the one with the largest subtree>`? | number |
| b4 | Among packages only one account can publish, which one do the most others depend on, and how many? | name, number |
| b5 | How many accounts can publish production code in all three projects? | number |
| b6 | For `<the account that sits deepest across the three>`, the shortest chain into each project | three numbers |

b1 to b4 run on each project; b5 and b6 on all three at once. For those two, the graph setup gets one store with the three projects (shared package and account nodes; each `DEPENDS_ON` edge lists the projects whose lockfile has it), the baseline gets one folder per project. Built by [build-b.ts](build-b.ts).

### What set B showed

Set B ran once: graph **13 / 14**, baseline **13 / 14** against the corrected truth ([results-b.md](results-b.md)). Against the truth as committed before the run, both are **12 / 14**: both answered 113 for Node-RED b3, where the committed truth said 118 (see the correction above).

- **Questions that need only the lockfile were a tie.** Chains, ranges and removals (b1 to b3) are a graph walk either way, and an agent with a shell writes that walk in one script. Median 18 s with the graph (the 900 s run that hung included), 19 s without.
- **Questions that need maintainer data were not.** b4, b5 and b6 combine the dependency graph with who can publish what. The baseline had to fetch hundreds of registry documents first: 55 to 159 s per answer against 16 to 80 s with the graph, which already holds both. On the three-project questions (b5, b6) the graph answered in 17 and 16 s, the baseline in 75 and 55 s.
- **The graph miss was two queries that took the server down.** In Juice Shop b3 the agent first wrote an unbounded variable-length path query (`(root)-[:DEPENDS_ON*1..]->(p)` with a filter on every path), which enumerates every chain; the stand-in MCP server ([mcp-server.cjs](mcp-server.cjs)) died on it and was restarted. Two queries later, a `shortestPath` from the root to each of 99 packages ran without end. That server has no time limit, so every later call, `RETURN 1` included, timed out, and the run ended without an answer at 900 s. This is a product finding, not bad luck: `keyholders --mcp` now runs each `read_cypher` query in a separate process and stops it after 30 s or 2 GB of memory, with a hint to bound the path or use `ANY SHORTEST`, and the server keeps answering ([src/cli/guarded.ts](../src/cli/guarded.ts)). Replayed through it, the first query is stopped after 3 s (memory), the second after 30 s, and the query after them answers in 27 ms. The run is scored as it happened; set B was not run again with the fix.
- **The baseline miss is a fair point against our truth.** In Node-RED b1 the baseline left out three packages (`http-proxy-agent`, `socks-proxy-agent`, `tuf-js`) because they sit inside the `npm` package's own bundle (`"inBundle": true`): their copy of `debug` ships inside npm's tarball, so a fresh install would not pick up a new `debug` release for them. That is right, and neither our truth nor Keyholders modelled bundled dependencies at the time. Keyholders does now (`BUNDLES`, see the main README); the truth stays as committed. Scored as the truth was committed, it is a miss; read the question literally, the baseline is 14 / 14. Node-RED has 143 bundled packages among 431 production entries, so this matters beyond the eval; see the roadmap.
- **Tokens:** the graph setup used 26% more tokens in total (2.71 M against 2.15 M), as in set A.

## The projects

Lockfiles at pinned commits ([repos.json](repos.json)): Uptime Kuma, OWASP Juice Shop and Node-RED. Each has 900 to 1,100 packages for Linux x64.

## The questions

Every prompt starts with the same definitions (production packages, counted by name, for Linux x64; direct production dependencies; an account "can publish" a package if `npm view <name> maintainers` lists it), then asks one of these. Names in angle brackets are filled in per project from the ground truth, so no question needs a guess about which account or package is meant.

| | Question | Answer |
| --- | --- | --- |
| q1 | How many distinct npm accounts can publish at least one production package? | number |
| q2 | Which single account, if taken over, could put its code into the most production packages? | account |
| q3 | Through which direct production dependencies could code published by `<q2's account>` reach the project? | list |
| q4 | If `<the second-widest account>` were taken over, how many production packages would run code it can publish? | number |
| q5 | Which direct production dependency brings in the most accounts no other direct dependency brings in, and how many? | name, number |
| q6 | If `<the most depended-on package>` were compromised, how many other production packages would run its code? | number |
| q7 | Through which direct production dependencies does `<a shared deep package>` get installed? | list |
| q8 | How long is the shortest dependency chain from the project to `<the deepest package>`? | number |
| q9 | How many production packages can exactly one account publish? | number |
| q10 | How many accounts can publish code that runs as part of `<the direct dependency with the most accounts>`? | number |

The exact prompts are in [prompts/](prompts/), one file per project, question and setup.

## Ground truth

[build.ts](build.ts) computes every answer in plain TypeScript from the lockfile and npm's maintainer lists ([questions.ts](questions.ts)), without Relate, so the truth also checks the graph the agent queries. The maintainer lists were taken once and committed ([data/](data/)); the baseline agent asks npm live, so a list that changed since the snapshot can cost it a point (the transcripts show when that happened). An answer is correct when it matches exactly: same number, same account, same set of names in any order. Where two accounts or dependencies tie, either is accepted.

## How it ran

[run.mjs](run.mjs) gives each run a fresh folder and starts the agent with `AGENT_CMD`, a shell command for any headless coding agent that reads the prompt from `$PROMPT_FILE`, takes the MCP server from `$MCP_CONFIG` in the graph setup, and prints its events as JSON lines. Our run used one general-purpose coding agent in headless mode, at most 40 turns and 15 minutes per run, six runs at a time, with web search and sub-agents switched off in both setups.

The MCP server is [mcp-server.cjs](mcp-server.cjs): `get_schema` and `read_cypher` on the store, opened read-only with the native Relate client. It stands in for `relate serve --mcp stdio --read-only`, which offers the same two tools, because the relate binary could not be installed where the evaluation ran.

[clean.mjs](clean.mjs) turns each event stream into the transcript in [runs/](runs/): every tool call with its input and output (outputs over 4,000 characters are shortened), the agent's text, the final answer, turns, tool calls, tokens and seconds. It removes folder paths and the e-mail addresses npm prints next to maintainer names. [score.mjs](score.mjs) writes [results.md](results.md).

## Run it yourself

```sh
npx tsx eval/build.ts                      # lockfiles, stores, truth, prompts (eval/out/ is not committed)
AGENT_CMD=./your-agent.sh node eval/run.mjs --jobs 6
node eval/score.mjs
```

`--only uptime-kuma-q3` or `--setup graph` runs a part. `npx tsx eval/build.ts --refresh` asks npm again for the maintainer lists; the truth then changes with them.
