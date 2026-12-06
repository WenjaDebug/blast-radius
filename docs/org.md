# Many projects, one graph

A team rarely has one project. `keyholders org` puts several lockfiles into one Relate graph and asks which npm accounts can ship code into how many of them at once. A package that several projects install is one node, so each account's key is counted once.

```sh
keyholders org app/package-lock.json api/pnpm-lock.yaml site/yarn.lock --out org.rl
```

It asks npm for the accounts and the release history of every package, prints the answers, and with `--out` writes the store, so the [Relate CLI or `relate serve`](relate.md) can answer the next question. `--offline` reads the `maintainers.json` and `history.json` next to each lockfile instead (the bundled examples have them), and `--json` prints the rows.

## 29 open-source projects

All 29 real projects bundled with the page, the two Neo4j projects left out (production packages, Linux x64, the snapshots in `public/examples/`; [rows](org-29.json)):

```sh
for d in public/examples/*/; do case $d in *neo4j*|*acme*) continue;; esac
  ls $d | grep -E '^(package-lock.json|pnpm-lock.yaml|yarn.lock)$' | sed "s|^|$d|"; done > org.txt
keyholders org $(cat org.txt) --offline
```

- **29 projects, 7,242 production packages (13,427 versions), 4,243 accounts** that can publish one of them.
- **No account reaches all 29, and 6 reach 28.** The one they miss is Svelte, whose production install is 21 packages. The greedy cover needs **2 accounts** for all 29.
- **The widest key is a sleeping one.** `feross` can publish 15 packages that 28 of the 29 projects install (`safe-buffer` among them) and has released none of them in two years. This says nothing about the person; it says that a release from that account would be out of pattern, which is what the [release guard](backtest.md) looks for.
- **2,852 of the 4,243 accounts are asleep or have never released** any of the packages they can publish here.
- **780 accounts are in the guard's blind spot** somewhere: they released the package recently and it never had a build record, so a stolen key of theirs would publish without a history signal ([the blind spot](backtest.md#the-guards-blind-spot-mapped-in-advance)). Widest: `sindresorhus` and `types`, 27 projects each.
- **The most shared package has one keyholder:** 28 of the 29 projects install `inherits`, and one account can publish it.

## What the graph adds here, honestly

The counts are simple: [`test/org.test.ts`](../test/org.test.ts) recomputes them for four projects in a few lines of TypeScript without Relate and gets the same numbers. What the graph adds is that the 29 projects become one store with shared nodes: the next question (which of my projects does this account reach, through which package, is that package also in the guard's blind spot) is one Cypher query against [`org.rl`](relate.md), not a new script. Building the store takes about 6 s and every answer above about 0.3 s on a laptop-class container.
