# Set G: results

Three questions across 29 real projects at once (`keyholders org`, [docs/org.md](../docs/org.md)): which project installs what, who can publish it, and when each account last released it. Two setups with the same rows: **graph** (the org store, queried only through `./cypher`, one read-only Cypher query per call; the precomputed key states were removed) and **shell** (the same rows as three CSV files: 30,309 installs, 38,135 publish rights, 15,571 release rows). Built by [`build-g.ts`](build-g.ts); the truth is computed there without Relate, and its hash ([truth-g.sha256](truth-g.sha256)) was committed before the runs. Small model (Haiku), one run each, run as subagents.

| Question | Graph | Shell |
| --- | --- | --- |
| g1: accounts that reach at least 28 projects | correct, 15.5 s, 5 tool calls, 55 k tokens | no report (ended after 5 calls, 10.8 s, 54 k) |
| g2: the asleep or never account with the widest reach | correct, 19.8 s, 4, 57 k | correct, 14.2 s, 3, 56 k |
| g3: package names in at least 25 projects with exactly one account | correct, 13.2 s, 4, 55 k | correct, 14.0 s, 4, 56 k |

**What it says.** At 29 projects and about 85,000 rows the shell still keeps up: every answer it gave was right, at about the same time and tokens. The graph did not lose anything either, and it answered all three. The g1 shell run ended without a report; it was not rerun, so it counts as unanswered. As in sets C to F, we find no accuracy advantage for the graph on aggregate questions of this size; its value here is that `keyholders org` builds the store once and the page, CLI and console ask the same graph.
