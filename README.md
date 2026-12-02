# Blast Radius

**If one npm package, or one maintainer account, is compromised tomorrow: what in your project breaks, and through which chain?**

Blast Radius turns a `package-lock.json` into a graph of packages *and the people who can publish them*, stores it in [Relate](https://relatedb.ai) (Neo4j's embedded graph database, compiled to WebAssembly), and answers that question with Cypher, entirely in your browser.

> Built for the [Relate by Neo4j Hackathon](https://relate.devpost.com/) (Nov 11 to Dec 11, 2026).

<!-- TODO(demo): screenshot or GIF of the red cascade -->

## Try it in 30 seconds

1. Open the live demo: **<!-- TODO(deploy): https://wenjadebug.github.io/blast-radius/ -->**
2. Click **Try the example**. It loads the real lockfile of a Next.js web shop: 30 direct dependencies, 766 packages, 364 npm accounts that can publish them.
3. Click **The phished maintainer (September 2025)** to replay a real attack on it, or click any package to see the red spread through everything that would run its code.

To check your own project, drop its `package-lock.json` (npm 7 or newer) onto the page. Your lockfile never leaves the browser. Only public package names and versions are sent to the npm registry to look up maintainers.

No account, no API key, no server.

## What it found in the example

- **One phished account, 9 direct dependencies.** Replaying the September 2025 npm phishing on the example: 24 installed copies of the hijacked packages, 118 packages that would have run the malware, reaching the app through 9 of its 30 direct dependencies, including `express`, `jest` and `sharp`.
- **2 packages, 106 dependents.** One npm account publishes only 2 packages in this project, yet 106 packages run its code.
- **22% of the app from one person.** The account with the largest reach can publish code that 169 of 766 packages run.

## Why this matters

Supply-chain attacks rarely hit the package you chose. They hit something four levels down:

- **2016, left-pad:** one unpublished 11-line package broke thousands of builds.
- **2024, xz-utils:** a maintainer account built up over years shipped a backdoor.
- **2025, npm phishing:** one phished maintainer account pushed malware into `chalk`, `debug` and other packages with billions of weekly downloads.

`npm ls` tells you what is installed. It does not tell you **who** you are trusting, or which single account could reach your app through which path. That is a graph question.

## What it answers

| Question | How |
| --- | --- |
| If package X is compromised, what runs its code? | Reverse traversal over `DEPENDS_ON` from X |
| Why is X even installed? | All shortest paths from your project to X |
| Which packages have the biggest blast radius? | One traversal per package inside `CALL (t) { ... }` |
| Which npm accounts does the project trust most? | `Person -[:MAINTAINS]-> Package <-[:DEPENDS_ON*0..]- Package` |
| Which licenses come in transitively? | Aggregation over all packages |

### Graph model

```
(:Package {key, name, version, license, dev})-[:DEPENDS_ON]->(:Package)
(:Person {name})-[:MAINTAINS]->(:Package)
```

The project itself is the `Package` with key `<root>`. Packages are keyed by `name@version`.

### The queries

All Cypher lives in [`src/core/graphdb.ts`](src/core/graphdb.ts). The blast radius of one package:

```cypher
MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->+(t:Package {key: $key})
RETURN count(DISTINCT x) AS affected
```

Ranking every person by how much they could reach:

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

## Run it locally

Requires Node.js 22 or newer.

```sh
git clone https://github.com/WenjaDebug/blast-radius.git
cd blast-radius
npm install
npm run dev        # http://localhost:5173
npm test           # parser and query tests, run Relate in Node
```

Other scripts:

- `npm run report acme-webshop` prints the headline numbers for a bundled example.
- `npm run snapshot <example>` refreshes `public/examples/<example>/maintainers.json` from the npm registry.

## Inspect the graph yourself

The example graph is committed as a single-file Relate store, [`stores/acme-webshop.rl`](stores/acme-webshop.rl) (766 packages, 1,713 dependency links, 364 people). Open it with the [relate CLI](https://relatedb.ai/docs/get-started/install):

```sh
relate --database stores/acme-webshop.rl --read-only \
  "MATCH (m:Person {name: 'qix'})-[:MAINTAINS]->(p:Package) RETURN p.name ORDER BY p.name"
```

Rebuild it with `npm run store acme-webshop`.

## How Relate is used

- `@relate/relate-wasm` runs in a dedicated Web Worker (`src/worker/db.worker.ts`), so a large lockfile never freezes the page.
- The graph is loaded with batched `UNWIND` statements and indexed on `Package.key` and `Person.name`.
- Every number on the page comes from a Cypher query. There is no graph algorithm written in JavaScript.
- The same query module runs against a file-backed store through the native Node.js client (`@relate/relate`), which writes `stores/*.rl`. A test checks that both give identical answers.

## Tools and AI use

Disclosed as required by the hackathon rules:

- **Relate** (`@relate/relate-wasm` 1.5.0), Cypher, WebAssembly, Web Workers.
- **Frontend:** React, Vite, TypeScript, Cytoscape.js.
- **Data:** the public npm registry (maintainers and licenses per version).
- **AI:** Built with the help of AI coding assistants, directed and reviewed by the author. The submission description says how.

## Limitations

- npm only (no yarn or pnpm lockfiles yet).
- "Maintainer" means an npm account that can publish the package. The bundled example uses a snapshot of npm's write-access list (`public/examples/*/snapshot.json` has the date). For an uploaded lockfile the browser asks npm live and uses the maintainers listed on each package's latest release, because npm's exact write-access endpoint does not allow browser requests. Neither is a measure of trust or of who wrote the code.
- Peer dependencies count as dependencies (a Babel plugin runs inside `@babel/core`).
- The blast radius is structural: it shows who *would* run a package's code, not whether a given version is vulnerable.

## License

MIT
