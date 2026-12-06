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

Set E repeated it on registry data (21,926 packages), where we expected a shell to struggle: it did not (12 / 12 with both model sizes, about ten seconds a question; the graph 12 / 12 and 10 / 12, slower). Set D added the product's own path tools on the whole lockfile: an agent with them and no code execution was as accurate as the shell (18 / 18 with both model sizes) at about the same cost, while Cypher alone took five to ten times as long. Set C (below) asked the hardest version of the question we could write: chains and removals only, the same rows in every setup, and one setup with no code execution at all. The graph did not win there either: with the large model 18 / 18 with the graph, 18 / 18 with a shell, 17 / 18 with nothing but file reading.

Set F (6 Dec 2026, [results-f.md](results-f.md)) joined three sources: the dependency graph, one real lockfile update and the release history of the updated packages (who uploaded each version, and when). The small model answered 6 of 6 with the graph and 6 of 6 with a shell on the same rows as CSV files; the shell was about a third faster. A third setup that had to fetch the history from npm itself was about as fast; its two differences come from our data's reading of trusted publishing, which the prompt did not state. Same conclusion.

Set G (6 Dec 2026, [results-g.md](results-g.md)) asked three questions across 29 projects in one store (the `keyholders org` graph). The small model answered 3 of 3 with the graph and 2 of 2 with a shell (one shell run ended without a report); time and tokens were about the same. Same conclusion at this scale.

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

## Set C: chains and removals, the same rows three ways

Sets A and B left one objection open: the baseline had different data (the lockfile and live npm) and always had a shell. Set C removes both differences. Every setup gets exactly the same rows, the production packages, the links between them and who can publish what, and the questions are only about chains and about taking packages out, which is where a graph should help most.

- **Graph:** two MCP tools, `get_schema` and `read_cypher`, on a Relate store ([mcp-graph.ts](mcp-graph.ts)).
- **Files:** the same rows as three CSV files, with file reading and searching only. No code execution.
- **Shell:** the same three CSV files, with a shell.

Three projects, six questions, three setups, two model sizes of the same agent (its largest and its smallest): 108 runs. Questions and truth ([questions-c.ts](questions-c.ts), [truth-c.json](truth-c.json), built by [build-c.ts](build-c.ts)) were committed before the first run. The truth is computed in plain TypeScript, without Relate.

| | Question | Answer |
| --- | --- | --- |
| c1 | Which single package, if removed, cuts off the most accounts, and how many? | name, number |
| c2 | The same, leaving the direct dependencies aside | name, number |
| c3 | Which single packages would cut `<an account>` off if removed, each on its own? | list |
| c4 | How long is the shortest chain to a package `<an account>` can publish, and how many chains of that length are there? | two numbers |
| c5 | Remove `<a direct dependency>`. How long is the shortest chain to a package of `<an account>` then? | number |
| c6 | Remove `<three packages>` together. How many packages and how many accounts remain? | two numbers |

### What set C showed

| Correct of 18 | Graph | Files, no code | Shell |
| --- | --: | --: | --: |
| Large model | 18 | 17 | 18 |
| Small model | 16 | 14 | 17 |

Seconds, tool calls and tokens per setup, and every answer with its transcript: [results-c.md](results-c.md).

- **The graph is not more accurate.** A shell on three CSV files was as good or better with both models, and the fastest (median 9 s large, 12 s small): the agent writes one breadth-first walk in a script and is done.
- **The large model does not even need code.** Reading 900 rows of CSV and reasoning about them, it answered 17 of 18, including "which package cuts off the most accounts" over 500 packages. We expected this setup to fail and it did not. Its one miss (Node-RED c5) is a chain it followed by hand and cut one link short.
- **Without code, the small model is where the graph helps:** 16 against 14, and the file runs that came out right took up to nine minutes (median 32 s against 17 s) and almost three times the tokens (3.2 M against 1.2 M in total). This is the one measured advantage of the graph in set C, on a base of 18 questions, so it is an indication and no more.
- **The graph's two misses are the agent's, not the engine's.** Node-RED c4: the query appended the `MAINTAINS` link to the path and counted it (5 instead of 4). Node-RED c3: the agent tried only the account's own packages as candidates and missed `mqtt`, which sits above them.
- **c3 was worded too loosely.** "The account can publish 6 of the packages. Which single packages would cut it off" let three small-model runs (one per setup, two of them on Juice Shop) test only the account's own packages. The truth means any package. The wording was committed before the run and stays as it is; the large model read it as meant in all nine runs.
- **Tokens:** graph and shell are close (large: 0.52 M and 0.46 M in total); reading the files costs about twice as much (1.10 M).

Things a reader should know about how it ran:

- The `read_cypher` description in the graph setup carries a few sentences of path tips for this engine (`ANY SHORTEST`, a condition inside the repeated part, what to avoid; the text is `EVAL_PATH_TIPS` in [mcp-graph.ts](mcp-graph.ts)). The other setups got no hints. Each query is stopped after 30 s or 1 GB.
- The graph agent has only `get_schema` and `read_cypher`. The product's own tools for these questions (`chokepoints`, `account_routes`, `without_packages` in `keyholders --mcp`) were left out on purpose: with them, c1, c3 and c6 are one call each and the comparison would measure nothing.
- Each run happened once. The machine restarted twice during the work: a first launch was lost before any run had been scored (its partial output was not kept), and the second restart stopped the runner after 53 of the 54 small-model runs; the missing one (Uptime Kuma c2, files) and the large-model runs were started afterwards with `--skip-done`. No finished run was repeated.
- In two small-model file runs the agent tried a shell command; the tool was refused, as the transcripts show.

What this means for Keyholders: an agent that can run code on the raw rows does not need a graph database to get these answers right. The case for Relate here is the product, not the agent's accuracy: one store that the page, the CLI, the Action and an agent all query the same way, path selectors that state the question in one line, and writes inside a rolled-back transaction for "what if" questions. See [docs/relate-features.md](../docs/relate-features.md).

## Set D: the whole lockfile, and the product's own tools

Set C held 400 to 500 production packages per project, small enough for a large model to read. Set D asks the same six questions of the whole lockfile: development tools included, 893 to 1,098 packages, about 2,000 links, with dependency cycles. It adds a fourth setup, because set C left the product's own tools out:

- **Tools:** the graph, with the three path tools of `keyholders --mcp` (`chokepoints`, `account_routes`, `without_packages`, same descriptions) next to `get_schema` and `read_cypher`.
- **Graph**, **Files**, **Shell:** as in set C.

144 runs (three projects, six questions, four setups, two model sizes), each once. Questions, truth ([truth-d.json](truth-d.json)) and prompts were committed before the first run; `npx tsx eval/build-c.ts --full` builds them. One wording change against set C, made before set D was built: d3 says "any package of the project, not only its own".

| | Tools | Graph (Cypher only) | Files, no code | Shell |
| --- | --: | --: | --: | --: |
| Large model: correct of 18 | 18 | 18 | 17 | 18 |
| seconds, all 18 runs | 239 | 1,405 | 1,034 | 175 |
| tokens, all 18 runs | 0.48 M | 1.18 M | 2.66 M | 0.49 M |
| cost as the agent reported it | $2.29 | $4.56 | $20.67 | $1.67 |
| Small model: correct of 18 | 18 | 17 | 13 | 18 |
| seconds, all 18 runs | 269 | 3,091 | 4,635 | 971 |
| tokens, all 18 runs | 0.61 M | 4.17 M | 15.80 M | 0.78 M |

Every answer with its transcript: [results-d.md](results-d.md).

How to read tokens and cost (also in set E and in the `cost` field of each transcript): tokens are input plus output as the agent reported them, and input counts the whole context again on every turn, most of it read from the cache. Cost is the agent's own estimate at the model's list prices, where cached input costs a fraction of fresh input and the small model a fraction of the large one. So a small-model run with 480,000 input tokens can show 4 cents. Nobody was billed these amounts per token; they are there to compare setups.

- **A shell on CSV files is still as accurate as anything, and with the large model the cheapest.** 18 of 18 with both models. At a thousand packages a script is the right tool, and the graph does not beat it.
- **The path tools match the shell and need no code.** 18 of 18 with both models, about the same tokens, and with the small model in a quarter of the time (269 s against 971 s; one shell run alone took 732 s). This is the setup `keyholders --mcp` is: an agent that may not run code gets the shell's accuracy at the shell's price.
- **Cypher alone gets there, at five to ten times the time.** The removal questions (d1, d2) cost the agent 8 to 52 queries per run, and in 17 of the 36 raw-graph runs at least one query was stopped by the 30 s or 1 GB limit. One small-model run used all 15 minutes and gave no answer. The reason is the engine limit described in [docs/relate-features.md](../docs/relate-features.md): a walk with a condition on the nodes is fast on a production graph and explodes on the full one. The three tools exist because of it (they take links out, walk, and put them back). A point against our own setup: the path tips in the `read_cypher` description, written when we only knew production graphs, recommend exactly that kind of walk, so here they sent the agent the wrong way: 32 of the 39 stopped queries have that form. They were left as they were in set C for sets D and E; the product's description now warns instead and points to `without_packages`.
- **Reading files without code stops scaling here.** The large model still answers 17 of 18, but for $20.67 against $1.67 with a shell. The small model drops to 13 of 18 and uses 15.8 M tokens.

What this adds to set C: the graph by itself is still not what makes an agent right. What Keyholders adds on top of the graph is: with the three tools, an agent without code execution is as accurate, as fast and as cheap as an agent with a shell, on a graph where plain Cypher struggles. The tools were built by us for exactly these questions, so this is a statement about the product, not about graph databases.

## Set E: the registry, 21,926 packages

The last objection to sets C and D is scale: a thousand packages fit in a script's memory and almost in a model's context. Set E uses the data behind [docs/small-world.md](../docs/small-world.md): 21,926 package names (17,124 of them high-impact), 75,633 dependency links, 12,006 accounts. Six questions about reach, set differences between accounts, chains and removals, each asked with two sets of parameters (e1 to e6, e7 to e12), in the three setups of set C. Questions, truth ([truth-e.json](truth-e.json), plain TypeScript in [build-e.ts](build-e.ts)) and prompts were committed before the first run. The truth agrees with the numbers the small-world store gives through Relate (reach of the accounts at rank 10 and 20; how many reach more than 500 and 2,000).

| | Graph (Cypher) | Files, no code | Shell |
| --- | --: | --: | --: |
| Large model: correct | 12 / 12 | 4 / 7 | 12 / 12 |
| median seconds per question | 28 | 646 | 9 |
| tokens, all runs | 0.54 M | 11.09 M (7 runs) | 0.31 M |
| cost as the agent reported it | $2.19 | not reported for every run | $1.26 |
| Small model: correct | 10 / 12 | not run | 12 / 12 |
| median seconds per question | 146 | | 11 |
| tokens, all runs | 3.25 M | | 0.57 M |

Every answer with its transcript: [results-e.md](results-e.md).

- **We expected the shell to struggle at this size. It did not.** 75,000 links are a few megabytes; the agent loads them into a dictionary and walks them. 12 of 12 with both models, about ten seconds a question, the fewest tokens. On every measure we took, the shell is ahead of the graph here.
- **The graph is right with the large model and slower.** 12 of 12, three times the time and about twice the tokens and cost. In half of the runs a query was stopped by the 30 s or 1 GB limit before the agent found a form that finishes (reach of an account means a walk upwards from each of its packages; the fast form is one `ANY SHORTEST` walk, the slow ones enumerate chains).
- **The small model loses two questions with the graph** (10 of 12): e5 ended with half an answer after five stopped queries, e6 counted 160 accounts instead of 168. With a shell it has all twelve.
- **Without code, this size is out of reach.** Of the seven large-model file runs that ran, four were right, one was off by one after 15 minutes, two ran out of time; together they used 11 M tokens. The graph is what gives an agent without code execution these answers at all: 12 of 12 for the large model.

How it ran, including what went wrong: the first launch hit the usage limit of the account the agent ran on. 45 runs (all 36 of the small model, nine of the large) ended with that error and no model call, or were cut off by it; none of them was scored. The 28 graph and shell runs among them were run again, once. The 17 file runs were not (5 large, 12 small): they are the expensive ones and the seven that ran had settled the point. The path tips in `read_cypher` were the same as in sets C and D.

## What the four sets say together

We built these evaluations to find the place where a graph makes an agent more right than a script on flat files. We did not find it, at 400 packages, at 1,000 or at 22,000, and we have stopped looking for a wording that would produce it.

- An agent that can run code is as accurate on CSV files as on the graph, and faster.
- An agent that cannot run code needs the graph: beyond a few hundred rows, reading files fails or costs ten times as much or more.
- Plain Cypher is enough on small production graphs and for one-walk questions. For removals on a full lockfile it needs the product's three tools, and with them the agent is as fast and as cheap as the shell (set D).

The reasons Keyholders is built on Relate are therefore not agent accuracy. They are that one store answers the page, the CLI, the Action and an agent with the same queries, in the browser and offline; that a question such as "every equally short chain" or "this lockfile's links only" is one line; and that "what if" questions are writes in a transaction that is rolled back.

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

Set C: `npx tsx eval/build-c.ts`, then `AGENT_CMD=./your-agent.sh node eval/run-c.mjs --size large --jobs 4` (and `--size small`), then `node eval/score-c.mjs`. `AGENT_CMD` gets `$SETUP` (graph, files or shell) and `$MODEL_SIZE` and must give the agent only that setup's tools.

`--only uptime-kuma-q3` or `--setup graph` runs a part. `npx tsx eval/build.ts --refresh` asks npm again for the maintainer lists; the truth then changes with them.
