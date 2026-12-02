# Roadmap

Priority order. Done items move to the bottom with the date.

## Must have (judges see these)

1. **Slow-connection check** of the live demo: the 7.3 MB `.wasm` (2.7 MB gzipped). Time to first result on a fast connection is about 2.3 s.
2. **Readable blast graph.** For big blasts (100+ nodes) the full subgraph is a hairball. Show the paths from the project to the target first (from `why`), collapse the rest into "and 120 more", let the user expand.
3. **Incident replay, part 2.** The September 2025 replay works (text only). Next: draw it in the graph (all hit packages amber, the spread red), add left-pad (2016) and xz-style "maintainer takeover" on an example that contains them.
4. **Project-level answer first.** After loading, lead with one sentence: "Your app trusts 364 npm accounts. 3 of them can each reach 15%+ of your packages." Then the tables.
5. **Person view needs a graph** like the package view (README promises the red spread for people too).
6. **README polish**: screenshot/GIF, live link, final AI-use statement, setup tested from a clean clone.
7. **Dev vs production toggle.** The example now has 12 dev dependencies (586 dev-only packages), so production-only numbers will differ a lot.

## Should have

- "Who else could break X?" for a package: all its maintainers and their other reach.
- Dev vs production toggle (`dev` flag on packages): production-only blast radius.
- Licence view: transitive copyleft (GPL/AGPL) with the path that brings it in.
- Cache maintainer lookups in `localStorage` between visits.
- Show the Cypher behind each answer in a collapsible panel ("Show query"), so judges see Relate doing the work.

## Could have

- MCP: a small Node script that serves the graph with `relate serve --mcp`, so a coding agent can ask "what is the blast radius if I add package X?" Requires the `relate` CLI.
- Export the graph as a Relate single-file store for download.
- pnpm and yarn lockfiles.

## Done

- 2026-12-02: Deployed to GitHub Pages (https://wenjadebug.github.io/blast-radius/), live URL in README; example and incident replay work there with no console errors.

- 2026-12-02: Independent review (judge's view) fixed: publishers from npm's current write-access list instead of each version's frozen list; peer dependencies as edges (0 unreachable packages now); counts exclude the project and self-cycles; error handling on every action; realistic example `acme-webshop` (Next.js, 30 direct deps, 766 packages); neutral wording for the accounts ranking.

- 2026-12-02: Incident replay of the September 2025 npm phishing (20 packages, sources in `src/data/incidents.ts`): 23 installed copies, 177 exposed packages in the example.

- 2026-12-02: Lockfile parser (v2/v3, nested node_modules resolution, workspaces links), tested.
- 2026-12-02: Graph model and all core Cypher queries, tested on a 1,232-package lockfile.
- 2026-12-02: Relate in a Web Worker, prototype UI with rankings, blast view and why-paths.
- 2026-12-02: Bundled example `react-express` with maintainer snapshot (no network needed for the demo).
- 2026-12-02: CI and GitHub Pages workflows.
- 2026-12-02: Committed single-file store `stores/acme-webshop.rl` (the overview's submission checklist asks for a persistent store judges can inspect), with a test that it matches the WASM build.
