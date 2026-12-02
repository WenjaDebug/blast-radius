# Would the CI gate fire on every update?

No. Measured on the last 30 commits that changed Uptime Kuma's `package-lock.json` (9 Sep to 1 Dec 2026, first-parent history of the default branch), with `npx tsx scripts/history-diff.ts <clone> 30`: the trust diff of each commit against its parent, production packages for Linux x64, npm's write-access lists as of 2 Dec 2026. Raw output: [history-uptime-kuma.jsonl](history-uptime-kuma.jsonl).

One simplification: both sides of every diff use today's write-access lists, not the lists as they were on the commit's date (npm keeps no history of them). An account that lost access since then is missed on both sides; one that gained access counts on both. The diff therefore shows which accounts a change of packages brought in, judged by today's lists.

| Gate | Commits it would have stopped |
| --- | --- |
| `--max-new-accounts 0` | 3 of 30 |
| `--max-new-reach 10` | 1 of 30 |

The three commits that added accounts:

| Commit | What it was | Accounts added | Widest reach of a new account | Comes in through |
| --- | --- | --: | --: | --- |
| `6fe82505` | "chore: Update dependencies (#7806)" | 16 | 4 | ssh2-sftp-client → ssh2 |
| `3afdc9ca` | "chore: Merge 3.0.X to master (#7604)" | 39 | 17 | @inquirer/core, @better-auth/api-key, ... |
| `2e8bf7da` | "feat: api & mcp skeleton (as alpha) (#8072)" | 15 | 6 | @scalar/express-api-reference |

The other 27, routine dependency updates and version bumps among them, added no account. So a gate at zero new accounts stays quiet on ordinary updates and speaks up when a change brings in people the project did not trust before; `--max-new-reach` narrows it to accounts whose code would spread widely.
