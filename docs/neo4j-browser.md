# Keyholders in Neo4j Browser

Every graph Keyholders builds is a Relate store: a single `.rl` file. `relate serve` puts that file behind Bolt, Neo4j's own protocol, and Neo4j Browser connects to it like to any Neo4j database. You need nothing from this repository except a store.

## One command, then connect

With [relate](https://relatedb.ai/docs/get-started/install/) installed (`curl -sSfL https://relatedb.ai/install.sh | bash`), from a clone of this repository:

```sh
relate serve --bolt 7687 --database stores/acme-webshop.rl --read-only
```

1. Open **https://browser.neo4j.io**, choose `neo4j://`, and connect to `127.0.0.1:7687`.
2. User `relate`; the password is the token after `relate:` in `stores/acme-webshop.rl.auth-token`, which the command just wrote (it is in `.gitignore`).
3. Chrome asks once for permission to reach a local address; allow it.

That is the example web shop. Other stores work the same way:

| Store | What is in it |
|---|---|
| `stores/acme-webshop.rl` | The example: 696 packages (175 in production), their accounts, and who uploaded each installed version |
| `stores/projects.rl` | Five real projects in one graph, with `(:Project)-[:RUNS]->(:Package)`: the accounts that reach all five |
| `<your project>.rl` | What the CLI writes for your own lockfile (`keyholders package-lock.json`) |
| `small-world-2026.rl` | npm's 17,124 high-impact packages (`npx tsx scripts/small-world/build.ts`, about a minute; see [small world](small-world.md)) |

`--read-only` makes the server refuse every write, so nothing you type in Browser can change the file. The connection details are Relate's own guide: [Serve a store over Bolt, Connect Neo4j Browser](https://relatedb.ai/docs/guides/serve/bolt/#connect-neo4j-browser).

## Four queries to paste

The model is two node labels and three relationship types: `(:Person)-[:MAINTAINS]->(:Package)`, `(:Package)-[:DEPENDS_ON {range, kind}]->(:Package)` and `(:Person)-[:PUBLISHED]->(:Package)`. The project itself is the package with `key: '<root>'`, and `dev: true` marks dev tools.

**Every way one account gets into production** (draws as a graph):

```cypher
MATCH (q:Person {name: 'qix'})-[m:MAINTAINS]->(k:Package) WHERE NOT k.dev
MATCH p = ANY SHORTEST (:Package {key: '<root>'})-[:DEPENDS_ON]->+(k)
RETURN q, m, p
```

**What one account's packages are needed by, one and two steps up:**

```cypher
MATCH p = (:Person {name: 'dougwilson'})-[:MAINTAINS]->(:Package)<-[:DEPENDS_ON]-{1,2}(:Package)
RETURN p LIMIT 100
```

**Your direct dependencies and who can publish each:**

```cypher
MATCH (root:Package {key: '<root>'})-[r:DEPENDS_ON]->(d:Package) WHERE NOT d.dev
OPTIONAL MATCH (a:Person)-[m:MAINTAINS]->(d)
RETURN root, r, d, a, m
```

**The headline, as a table: accounts by reach in production:**

```cypher
MATCH (k:Package)<-[:MAINTAINS]-(p:Person) WHERE NOT k.dev
WITH p, collect(k) AS own
CALL (own) {
  UNWIND own AS k
  MATCH ANY SHORTEST (x:Package)-[:DEPENDS_ON]->*(k) WHERE NOT x.dev AND x.key <> '<root>'
  RETURN count(DISTINCT x) AS reach
}
RETURN p.name AS account, size(own) AS publishes, reach ORDER BY reach DESC LIMIT 10
```

On the example store the last one starts with `dougwilson, 36, 40`: the same 40 the CLI and the page show for the web-shop example. All four were run against `stores/acme-webshop.rl` with the Relate client this repository uses (1.5.0): each answers in under 25 ms.

**Not shown here yet:** a screenshot of Browser drawing these. The environment this was built in cannot install the `relate` binary, so the connection steps above are Relate's documented ones, not a run of ours; the queries are.
