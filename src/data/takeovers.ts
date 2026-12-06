// Real takeovers of npm packages, 2018 to 2026, for the backtest
// (scripts/backtest.ts, docs/backtest.md): what the release guard would have
// said about each malicious release on the day it appeared, from npm's own
// record of the releases before it.
//
// `by` is the account that uploaded the release, from the public reports
// (npm removes the document of a malicious version, and with it the
// uploader; the time stays). Left out where no report names it. `attested`:
// whether the release came with a build record; false unless a report says
// otherwise (the reports below say so for nx, axios and ChainDrop).
export interface Takeover {
  id: string;
  date: string;
  title: string;
  how: string;
  // by, attested, script (runs an install script), youngDep (adds a package
  // less than 30 days old): what npm no longer shows, from the reports.
  releases: Array<{ name: string; version: string; by?: string; attested?: boolean; script?: boolean; youngDep?: string }>;
  sources: Array<{ title: string; url: string }>;
}

import { INCIDENTS } from "./incidents";


export const TAKEOVERS: Takeover[] = [
  {
    id: "eslint-scope-2018",
    date: "2018-07-12",
    title: "eslint-scope",
    how: "A maintainer's reused password gave the attacker the npm account; the release stole npm tokens.",
    releases: [{ name: "eslint-scope", version: "3.7.2" }, { name: "eslint-config-eslint", version: "5.0.2" }],
    sources: [{ title: "ESLint postmortem", url: "https://eslint.org/blog/2018/07/postmortem-for-malicious-package-publishes/" }],
  },
  {
    id: "event-stream-2018",
    date: "2018-09-09",
    title: "event-stream",
    how: "The original author handed the package to a stranger who asked to help; the new owner added a dependency that stole bitcoin wallets.",
    releases: [{ name: "event-stream", version: "3.3.6", by: "right9ctrl", youngDep: "flatmap-stream" }],
    sources: [
      { title: "GitHub issue dominictarr/event-stream#116", url: "https://github.com/dominictarr/event-stream/issues/116" },
      { title: "npm blog: details about the event-stream incident", url: "https://blog.npmjs.org/post/180565383195/details-about-the-event-stream-incident" },
    ],
  },
  {
    id: "ua-parser-js-2021",
    date: "2021-10-22",
    title: "ua-parser-js",
    how: "The maintainer's npm account was taken over; three releases installed a crypto miner and a password stealer.",
    releases: ["0.7.29", "0.8.0", "1.0.0"].map((version) => ({ name: "ua-parser-js", version, by: "faisalman", script: true })),
    sources: [{ title: "GitHub advisory GHSA-pjwm-rvh2-c87w", url: "https://github.com/advisories/GHSA-pjwm-rvh2-c87w" }],
  },
  {
    id: "coa-rc-2021",
    date: "2021-11-04",
    title: "coa and rc",
    how: "The accounts behind two packages with no release in three years were taken over; the releases installed a password stealer on Windows.",
    releases: [
      ...["2.0.3", "2.0.4", "2.1.1", "2.1.3", "3.0.1", "3.1.3"].map((version) => ({ name: "coa", version, script: true })),
      ...["1.2.9", "1.3.9", "2.3.9"].map((version) => ({ name: "rc", version, script: true })),
    ],
    sources: [
      { title: "CERT-EU advisory 2021-062", url: "https://www.cert.europa.eu/publications/security-advisories/2021-062/" },
      { title: "Rapid7", url: "https://www.rapid7.com/blog/post/2021/11/05/new-npm-library-hijacks-coa-and-rc/" },
    ],
  },
  {
    id: "prettier-phishing-2025",
    date: "2025-07-18",
    title: "eslint-config-prettier and is",
    how: "A phishing e-mail took a maintainer's npm token; another phished account published is.",
    releases: [
      ...["8.10.1", "9.1.1", "10.1.6", "10.1.7"].map((version) => ({ name: "eslint-config-prettier", version, by: "jounqin", script: true })),
      ...["4.2.2", "4.2.3"].map((version) => ({ name: "eslint-plugin-prettier", version, by: "jounqin" })),
      { name: "synckit", version: "0.11.9", by: "jounqin" },
      { name: "@pkgr/core", version: "0.2.8", by: "jounqin" },
      { name: "napi-postinstall", version: "0.3.1", by: "jounqin" },
      { name: "is", version: "3.3.1" },
      { name: "is", version: "5.0.0" },
    ],
    sources: [
      { title: "Snyk", url: "https://snyk.io/blog/maintainers-of-eslint-prettier-plugin-attacked-via-npm-supply-chain-malware" },
      { title: "Socket (is)", url: "https://socket.dev/blog/npm-is-package-hijacked-in-expanding-supply-chain-attack" },
    ],
  },
  {
    id: "nx-2025",
    date: "2025-08-26",
    title: "nx (s1ngularity)",
    how: "An injectable GitHub workflow leaked the project's npm token; the releases had no provenance, which is how the team noticed.",
    releases: [
      ...["20.9.0", "20.10.0", "20.11.0", "20.12.0", "21.5.0", "21.6.0", "21.7.0", "21.8.0"].map((version) => ({ name: "nx", version, attested: false, script: true })),
    ],
    sources: [{ title: "Nx postmortem", url: "https://nx.dev/blog/s1ngularity-postmortem" }],
  },
  {
    id: "qix-2025",
    date: "2025-09-08",
    title: "chalk, debug and 18 more",
    how: "A phishing e-mail took over one maintainer's npm account.",
    releases: [
      ["ansi-regex", "6.2.1"], ["ansi-styles", "6.2.2"], ["backslash", "0.2.1"], ["chalk", "5.6.1"], ["chalk-template", "1.1.1"],
      ["color", "5.0.1"], ["color-convert", "3.1.1"], ["color-name", "2.0.1"], ["color-string", "2.1.1"], ["debug", "4.4.2"],
      ["error-ex", "1.3.3"], ["has-ansi", "6.0.1"], ["is-arrayish", "0.3.3"], ["proto-tinker-wc", "1.8.7"], ["simple-swizzle", "0.2.3"],
      ["slice-ansi", "7.1.1"], ["strip-ansi", "7.1.1"], ["supports-color", "10.2.1"], ["supports-hyperlinks", "4.1.1"], ["wrap-ansi", "9.0.1"],
    ].map(([name, version]) => ({ name, version, by: "qix" })),
    sources: [
      { title: "StepSecurity", url: "https://www.stepsecurity.io/blog/20-popular-npm-packages-compromised-chalk-debug-strip-ansi-color-convert-wrap-ansi" },
      { title: "The Hacker News", url: "https://thehackernews.com/2025/09/20-popular-npm-packages-with-2-billion.html" },
    ],
  },
  {
    id: "shai-hulud-2025",
    date: "2025-09-15",
    title: "@ctrl/tinycolor (Shai-Hulud)",
    how: "A worm stole npm tokens from machines that installed it and published from the victims' accounts.",
    releases: [{ name: "@ctrl/tinycolor", version: "4.1.1", by: "scttcper", script: true }, { name: "@ctrl/tinycolor", version: "4.1.2", by: "scttcper", script: true }],
    sources: [{ title: "Socket", url: "https://socket.dev/blog/tinycolor-supply-chain-attack-affects-40-packages" }],
  },
  {
    id: "axios-2026",
    date: "2026-03-31",
    title: "axios",
    how: "The lead maintainer's account was taken over; the releases added a new dependency with a remote-access trojan.",
    releases: [
      { name: "axios", version: "1.14.1", by: "jasonsaayman", attested: false, youngDep: "plain-crypto-js" },
      { name: "axios", version: "0.30.4", by: "jasonsaayman", attested: false, youngDep: "plain-crypto-js" },
    ],
    sources: [
      { title: "Datadog Security Labs", url: "https://securitylabs.datadoghq.com/articles/axios-npm-supply-chain-compromise/" },
      { title: "GitHub advisory GHSA-fw8c-xr5c-95f9", url: "https://github.com/advisories/GHSA-fw8c-xr5c-95f9" },
    ],
  },
  {
    id: "chaindrop-2026",
    date: "2026-08-04",
    title: "keyv, cacheable and 28 more (ChainDrop)",
    how: "A payload pushed to the repository was built and published by the project's own release workflow, with valid provenance.",
    // The 30 releases of the first wave, as in the replay; built by the project's workflow.
    releases: (INCIDENTS.find((i) => i.id === "chaindrop-2026-08")?.packages ?? []).map((p) => ({ name: p.name, version: p.badVersion, attested: true })),
    sources: [
      { title: "Microsoft Security", url: "https://www.microsoft.com/en-us/security/blog/2026/08/04/chaindrop-supply-chain-compromise-anatomy-self-propagating-worm/" },
      { title: "Datadog Security Labs", url: "https://securitylabs.datadoghq.com/articles/npm-worm-compromises-popular-npm-packages/" },
    ],
  },
];

// Held out: takeovers that played no part in designing the signals or
// choosing the thresholds. The list and the guard were committed before the
// guard was run on them (scripts/backtest.ts held-out). Install scripts and
// uploaders only where a report says so.
export const HELD_OUT: Takeover[] = [
  {
    id: "lottie-player-2024", date: "2024-10-30", title: "@lottiefiles/lottie-player",
    how: "A developer's npm automation token was used to publish three releases within an hour that asked users to connect crypto wallets.",
    releases: ["2.0.5", "2.0.6", "2.0.7"].map((version) => ({ name: "@lottiefiles/lottie-player", version })),
    sources: [{ title: "Snyk", url: "https://snyk.io/blog/lottie-player-npm-package-compromised-crypto-wallet-theft/" }],
  },
  {
    id: "solana-web3-2024", date: "2024-12-03", title: "@solana/web3.js",
    how: "A publish-access account was phished; two releases stole private keys.",
    releases: ["1.95.6", "1.95.7"].map((version) => ({ name: "@solana/web3.js", version })),
    sources: [{ title: "GitHub advisory GHSA-jcxm-7wvp-g6p5", url: "https://github.com/advisories/GHSA-jcxm-7wvp-g6p5" }],
  },
  {
    id: "rspack-2024", date: "2024-12-19", title: "@rspack/core and @rspack/cli",
    how: "A stolen npm token published releases with a postinstall script that installed a crypto miner.",
    releases: ["@rspack/core", "@rspack/cli"].map((name) => ({ name, version: "1.1.7", script: true })),
    sources: [{ title: "Socket", url: "https://socket.dev/blog/rspack-supply-chain-attack" }],
  },
  {
    id: "vant-2024", date: "2024-12-19", title: "vant",
    how: "A stolen npm token published ten releases on three release lines with a crypto miner.",
    releases: ["2.13.3", "2.13.4", "2.13.5", "3.6.13", "3.6.14", "3.6.15", "4.9.11", "4.9.12", "4.9.13", "4.9.14"].map((version) => ({ name: "vant", version })),
    sources: [{ title: "Sonatype", url: "https://www.sonatype.com/blog/npm-packages-rspack-vant-compromised-blocked-by-sonatype" }],
  },
  {
    id: "xrpl-2025", date: "2025-04-21", title: "xrpl",
    how: "An employee's npm token was used to publish five releases that sent private keys to a new domain.",
    releases: ["4.2.1", "4.2.2", "4.2.3", "4.2.4", "2.14.2"].map((version) => ({ name: "xrpl", version, by: "mukulljangid" })),
    sources: [{ title: "GitHub advisory GHSA-33qr-m49q-rxfx", url: "https://github.com/advisories/GHSA-33qr-m49q-rxfx" }],
  },
  {
    id: "rand-user-agent-2025", date: "2025-05-05", title: "rand-user-agent",
    how: "Releases with a remote-access trojan appeared on npm with no matching release in the repository; the last real release was seven months old.",
    releases: ["2.0.83", "2.0.84", "1.0.110"].map((version) => ({ name: "rand-user-agent", version })),
    sources: [{ title: "BleepingComputer", url: "https://www.bleepingcomputer.com/news/security/supply-chain-attack-hits-npm-package-with-45-000-weekly-downloads/" }],
  },
  {
    id: "gluestack-2025", date: "2025-06-06", title: "@react-native-aria (gluestack)",
    how: "A contributor's token published a remote-access trojan into more than a dozen packages.",
    releases: [
      { name: "@react-native-aria/interactions", version: "0.2.17" },
      { name: "@react-native-aria/overlays", version: "0.3.16" },
      { name: "@react-native-aria/radio", version: "0.2.14" },
      { name: "@react-native-aria/toggle", version: "0.2.12" },
      { name: "@react-native-aria/tabs", version: "0.2.14" },
      { name: "@gluestack-ui/utils", version: "0.1.16" },
      { name: "@gluestack-ui/utils", version: "0.1.17" },
    ],
    sources: [
      { title: "OSV MAL-2025-4782", url: "https://osv.dev/vulnerability/MAL-2025-4782" },
      { title: "Snyk (@gluestack-ui/utils)", url: "https://security.snyk.io/vuln/SNYK-JS-GLUESTACKUIUTILS-10336056" },
    ],
  },
  {
    id: "duckdb-2025", date: "2025-09-09", title: "duckdb",
    how: "The same phishing as the chalk and debug takeover hit the project's shared npm account.",
    releases: [
      ...["duckdb", "@duckdb/node-api", "@duckdb/node-bindings"].map((name) => ({ name, version: "1.3.3", by: "duckdb_admin" })),
      { name: "@duckdb/duckdb-wasm", version: "1.29.2", by: "duckdb_admin" },
    ],
    sources: [{ title: "DuckDB / Aikido", url: "https://www.aikido.dev/blog/duckdb-npm-packages-compromised" }],
  },
];

// A second held-out set, added on 6 Dec 2026 (UTC) after the guard was frozen at
// commit 5e0adf3 (signals and thresholds unchanged since). Committed before the
// first run on them. Rule for the versions: the reports name the packages and
// the day; the versions are the ones npm removed that were released in that
// window (npm keeps their time). Uploader and build record are unknown unless
// a report names them; install scripts only where a report says so.
const windowed = (names: string[], versions: Record<string, string[]>, extra: { by?: string; script?: boolean } = {}) =>
  names.flatMap((name) => versions[name].map((version) => ({ name, version, ...extra })));
export const HELD_OUT_2: Takeover[] = [
  {
    id: "ledger-connect-kit-2023", date: "2023-12-14", title: "@ledgerhq/connect-kit",
    how: "A former employee's npm access had not been revoked; after a phishing attack, three releases loaded a wallet drainer.",
    releases: ["1.1.5", "1.1.6", "1.1.7"].map((version) => ({ name: "@ledgerhq/connect-kit", version })),
    sources: [
      { title: "Ledger incident report", url: "https://ledger.com/blog/security-incident-report" },
      { title: "Socket", url: "https://socket.dev/blog/ledger-connect-kit-supply-chain-attack-wallet-drainer" },
    ],
  },
  {
    id: "shai-hulud-2-2025", date: "2025-11-24", title: "posthog, Postman, Zapier, ENS (Shai-Hulud 2.0)",
    how: "The second wave of the worm republished hundreds of packages with stolen tokens; each new release ran its payload in a preinstall script.",
    releases: windowed(["posthog-node", "posthog-js", "@postman/tunnel-agent", "@zapier/zapier-sdk", "@ensdomains/ensjs"], {
      "posthog-node": ["5.11.3", "5.13.3", "4.18.1"],
      "posthog-js": ["1.297.3"],
      "@postman/tunnel-agent": ["0.6.5", "0.6.6", "0.6.7"],
      "@zapier/zapier-sdk": ["0.15.5", "0.15.6", "0.15.7"],
      "@ensdomains/ensjs": ["4.0.3"],
    }, { script: true }),
    sources: [
      { title: "Zscaler", url: "https://www.zscaler.com/blogs/security-research/shai-hulud-v2-poses-risk-npm-supply-chain" },
      { title: "Check Point", url: "https://blog.checkpoint.com/research/shai-hulud-2-0-inside-the-second-coming-the-most-aggressive-npm-supply-chain-attack-of-2025/" },
      { title: "IBTimes (Zapier, PostHog, Postman)", url: "https://www.ibtimes.co.uk/shai-hulud-20-credential-leak-hits-zapier-posthog-postman-user-data-risk-1759925" },
    ],
  },
  {
    id: "node-ipc-2026", date: "2026-05-14", title: "node-ipc",
    how: "A dormant maintainer account published three releases on three lines within two minutes.",
    releases: ["12.0.1", "9.2.3", "9.1.6"].map((version) => ({ name: "node-ipc", version })),
    sources: [{ title: "threat.wiki", url: "https://threat.wiki/ops/node-ipc-2026-npm-maintainer-compromise/" }],
  },
  {
    id: "antv-2026", date: "2026-05-19", title: "@antv/g2, g6, x6 and 5 more (Mini Shai-Hulud)",
    how: "The maintainer account atool published malicious versions of hundreds of @antv packages in about an hour; the eight most used are here.",
    releases: windowed(["@antv/g2", "@antv/g6", "@antv/x6", "@antv/l7", "@antv/f2", "@antv/util", "@antv/g2plot", "@antv/s2"], {
      "@antv/g2": ["5.5.8", "5.6.8"], "@antv/g6": ["5.2.1", "5.3.1"], "@antv/x6": ["3.2.7", "3.3.7"], "@antv/l7": ["2.26.10", "2.27.10"],
      "@antv/f2": ["5.15.0", "5.16.0"], "@antv/util": ["3.4.11", "3.5.11"], "@antv/g2plot": ["2.5.35", "2.6.35"], "@antv/s2": ["2.8.1", "2.9.1"],
    }, { by: "atool" }),
    sources: [{ title: "Unit 42", url: "https://unit42.paloaltonetworks.com/monitoring-npm-supply-chain-attacks/" }],
  },
];
