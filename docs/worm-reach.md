# Did Shai-Hulud 2.0 spread through npm's dependency graph?

A research note, measured on 2 Dec 2026. Short answer: **not in a way the public dependency graph can show.** Only 3 of 106 compromised account groups had an earlier-infected package within two dependency links of a package they maintain. With the infection times shuffled at random, the median is 2. The graph explains no more than chance.

## Why ask

Shai-Hulud 2.0 (24 Nov 2025) ran when an infected package was installed. It took the npm token of whoever installed it and published infected versions of everything that account could publish. If developers mostly caught it by working on their own published packages, the spread should be visible as an alternating chain of people and packages:

```
(infected package) <-[:DEPENDS_ON]- (package) <-[:MAINTAINS]- (account) -[:MAINTAINS]-> (next victim)
```

That is a question only a graph that holds accounts and packages together can ask, and it has external ground truth.

## Data

- **Victims:** the consolidated list that Datadog publishes from seven research teams (Datadog, HelixGuard, Koi, ReversingLabs, Socket, StepSecurity, Wiz): 795 packages with their malicious versions. Source: [`shai-hulud-2.0/consolidated_iocs.csv`](https://github.com/DataDog/indicators-of-compromise/blob/main/shai-hulud-2.0/consolidated_iocs.csv) in DataDog/indicators-of-compromise, Apache License 2.0, retrieved 2 Dec 2026 (SHA-256 of the file starts `6e23c118af47e028`). `stores/shai-hulud-2.rl` is derived from it and from npm's public registry data.
- **Time:** npm keeps the publish time of removed versions, so 749 victims have the time of their first malicious publish. The other 46 have no record left on npm. All 749 were published on 24 Nov 2025 between 03:10 and 17:54 UTC.
- **Accounts:** the maintainers npm lists for each victim today (242 accounts). `npm-support`, npm's own staff account, which took over affected packages during the cleanup, is left out.
- **What else those accounts maintain:** npm search, 2,498 packages.
- **Dependencies:** for every package, those of its last version published before 24 Nov 2025, and one level deeper (6,247 packages, 36,517 links).
- **Groups:** victims that share an account form a group (106 groups). Inside a group, one stolen token explains the rest. A group's entry time is its first infection.

## Method

A group is **reachable** if one of its accounts maintains a package that depends on a package of *another* group, infected *before* this group's entry time:

- directly, counting dev dependencies, which you install when you work on a package; or
- through one more production dependency.

This is an upper bound. A reachable account may never have installed anything that day.

The control: the same test with the 106 entry times shuffled between groups, 1,000 times. If the worm spread along these chains, the real order should explain clearly more groups than random orders do.

## Result

| Chain length | Reachable groups | Shuffled times: median / 95th percentile |
| --- | --: | --: |
| 1 link (including dev dependencies) | 1 of 106 | 2 / 3 |
| up to 2 links | 3 of 106 (25 packages) | 2 / 4 |

The three reachable groups:

| Group entry (UTC) | Account | Chain | Earlier infection |
| --- | --- | --- | --- |
| 03:10:16 | asyncapi-bot | asyncapi-preview → @asyncapi/react-component → @asyncapi/avro-schema-parser | 03:10:05 |
| 05:21:17 | baroned1707 | medusa-plugin-zalopay → @medusajs/medusa → posthog-node | 04:04:24 |
| 06:45:48 | pzullo | mcp-use → posthog-node | 04:04:24 |

The first is almost certainly not an install: 11 seconds after its "source", in the same GitHub organisation, it is far more likely the same stolen CI token. The two through `posthog-node` are plausible. PostHog's packages were infected about an hour after the start, and `posthog-node` is a common dependency.

## What it means

**The test is weak by design, so a negative result was likely.** The worm ran on any machine that installed an infected package: a private app, a CI job, a laptop with a dozen projects. A maintainer's own published packages and their dependencies are a small part of what that maintainer installs. And the maintainer lists are today's, after npm's cleanup, not those of 24 Nov 2025. So read the result as "the public graph cannot show the path", not as "the worm did not travel through installs".


- Most compromised accounts are **not** one or two installs away from an earlier victim in the public graph. They probably caught the worm in places no registry shows: private applications, CI pipelines, and stolen tokens reused from GitHub. That fits the published reports, and it is a limit of every graph built from public package data, this one included.
- **For Keyholders this is the product argument.** No graph of public data can predict the worm's next victim, so the defence has to sit at install time: know who can publish what you are about to run (`keyholders --add`, the `trust_diff_install` MCP tool), keep the lockfile, and install with `npm ci`. Keyholders does not claim to predict or detect anything.
- The overlap with ordinary projects is small. Of the 834 accounts that can publish code in the five real projects ([stores/projects.rl](../stores/projects.rl)), one maintains a package the worm republished, and none of their installed packages was a victim.

## Rerun it

```sh
npx tsx scripts/worm/collect.ts <cache>      # victim list, npm records, accounts' packages
npx tsx scripts/worm/expand.ts <cache> 1     # one more dependency level
npx tsx scripts/worm/analyze.ts <cache> 2    # the test and the shuffled control (TypeScript)
npx tsx scripts/worm/build-store.ts <cache>  # stores/shai-hulud-2.rl
```

The same question as one Cypher query on [`stores/shai-hulud-2.rl`](../stores/shai-hulud-2.rl). It gives the same three groups as the TypeScript check and runs in about 40 s with the native client:

```cypher
MATCH (v:Package) WHERE v.group IS NOT NULL
WITH v.group AS grp, min(v.groupEntry) AS entry
CALL (grp, entry) {
  MATCH (m:Person)-[:MAINTAINS]->(:Package {group: grp})
  MATCH (m)-[:MAINTAINS]->(q:Package)
  MATCH path = (q)-[:DEPENDS_ON]->(:Package)-[e:DEPENDS_ON WHERE e.kind <> 'dev']->{0,1}(p:Package)
  WHERE p.infectedAt < entry AND p.group <> grp
  RETURN m.name AS account, [n IN nodes(path) | n.name] AS chain, p.infectedAt AS earlier
  ORDER BY length(path), earlier LIMIT 1
}
RETURN entry, account, chain, earlier ORDER BY entry
```

Limits: maintainer lists are today's, not those of 24 Nov 2025. npm search lists at most 1,000 packages per account. Chains stop after two links. Dependencies are by name, not resolved versions.
