# Set F: results

Six questions (three per project) that need the dependency graph, one real lockfile update and the release history of the updated packages together. Two setups with the same rows: **graph** (a Relate store, queried only through `./cypher`, one read-only Cypher query per call) and **shell** (the same rows as three CSV files, with a shell). One run each, with the small model only (Haiku); the run with a mid-size model was skipped because the small one already answered everything correctly. Questions, prompts and data were committed in 2ddde71 with only the SHA-256 of the truth; [truth-f.json](truth-f.json) was added after the runs and matches that hash.

| Run | Graph | Shell |
| --- | --- | --- |
| uptime-kuma f1 | correct, 31.5 s, 6 tool calls, 71 k tokens | correct, 20.6 s, 4, 59 k |
| uptime-kuma f2 | correct, 23.9 s, 5, 64 k | correct, 17.3 s, 4, 57 k |
| uptime-kuma f3 | correct, 25.1 s, 6, 59 k | correct, 25.2 s, 5, 59 k |
| jellyfin-web f1 | correct, 28.9 s, 6, 70 k | correct, 21.8 s, 4, 58 k |
| jellyfin-web f2 | correct, 24.6 s, 5, 72 k | correct, 18.1 s, 4, 57 k |
| jellyfin-web f3 | correct, 49.3 s, 5, 69 k | correct, 21.6 s, 4, 59 k |
| **Total** | **6 / 6**, 183 s, 403 k tokens | **6 / 6**, 125 s, 349 k tokens |

Seconds, tool calls and tokens are as the agent runner reported them (tokens include the agent's own instructions, about 50 k per run). The agents were told to stay in their folder; their reports say they did, and nothing was enforced beyond that.

What it shows: even when three sources have to be joined, with dates compared across releases and reach counted on the graph, the small model with a shell on CSV files is as accurate as with Cypher, and a little faster and cheaper. This matches sets A to E. The graph is not what makes an agent right; the case for Relate in Keyholders is one store behind the page, the CLI, the Action and an agent, and queries such as the release guard that state these joins in one statement.
