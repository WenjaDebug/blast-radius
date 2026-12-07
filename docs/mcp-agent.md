# A coding agent asks the graph over MCP

Run on 2 Dec 2026 on macOS with relate 1.5.0 and an MCP-capable coding agent in headless mode, with this server as its only tool source. The store is the committed example, opened read-only.

```json
{
  "mcpServers": {
    "relate": {
      "type": "stdio",
      "command": "relate",
      "args": ["serve", "--mcp", "stdio", "--database", "stores/acme-webshop.rl", "--read-only"]
    }
  }
}
```

The question: "Using the relate graph only: if the npm package debug were compromised, which packages in this project would run its code, and through which of the project's direct dependencies? The project is the Package with key '<root>'. Show the Cypher you ran."

The server offered two tools, `get_schema` and `read_cypher`. The agent called `get_schema` first (on the store as it was that day, Package: 699 nodes, Person: 363; it has since gained the accounts that uploaded each version, `DEPENDS_ON {kind, range}`, `MAINTAINS`), then sent these statements through `read_cypher` (8 turns, about 27 s):

```cypher
// 1. Which copies of debug are in the graph
MATCH (d:Package {name: 'debug'}) RETURN d.key, d.version, d.dev

// 2. The project's direct dependencies
MATCH (r:Package {key: '<root>'})-[e:DEPENDS_ON]->(d:Package)
RETURN d.name, d.version, e.kind ORDER BY d.name

// 3. Packages that load debug directly
MATCH (p:Package)-[e:DEPENDS_ON]->(d:Package {name: 'debug'})
RETURN d.version AS debug, p.key AS dependent, p.dev AS devOnly, e.range AS range
ORDER BY debug, dependent

// 4. Which direct dependencies reach debug, and by what path
MATCH (r:Package {key: '<root>'})-[e:DEPENDS_ON]->(direct:Package)
MATCH p = ANY SHORTEST (direct)-[:DEPENDS_ON]->*(d:Package {name: 'debug'})
RETURN direct.key AS directDep, e.kind AS kind, d.version AS debug, length(p) AS hops,
       [n IN nodes(p) | n.key] AS path
ORDER BY kind DESC, directDep, debug
```

An earlier form of query 4 used a `CALL (direct) { ... }` subquery; the MCP `read_cypher` tool refused it ("Only MATCH queries are allowed for read-query"), and the agent rewrote it as two `MATCH` clauses. The same subquery form runs over Bolt, so the MCP read tool accepts a narrower subset.

The agent's answer, shortened:

> A compromised `debug` would reach this project through **6 of its 30 direct dependencies**: 2 runtime ones and 4 dev ones.
>
> | Direct dependency | Kind | Path |
> |---|---|---|
> | `express@4.22.3` | **prod** | express → debug@2.6.9 |
> | `axios@1.21.1` | **prod** | axios → https-proxy-agent@5.0.1 → debug@4.4.3 |
> | `eslint@9.39.5` | dev | eslint → debug@4.4.3 |
> | `nodemon@3.1.14` | dev | nodemon → debug@4.4.3 |
> | `eslint-config-next@15.5.29` | dev | → eslint-plugin-import → debug@3.2.7, and → eslint-import-resolver-typescript → debug@4.4.3 |
> | `jest@29.7.0` | dev | jest → @jest/core → @jest/reporters → istanbul-lib-source-maps → debug@4.4.3 |
>
> In production, the exposure is through `express` and `axios` only. The other 24 direct dependencies, including `next`, `next-auth`, `react` and `stripe`, have no path to `debug` at all.

This matches the app: in production, the package view for debug 2.6.9 shows express and the one for debug 4.4.3 shows axios.
