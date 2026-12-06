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
  releases: Array<{ name: string; version: string; by?: string; attested?: boolean }>;
  sources: Array<{ title: string; url: string }>;
}

import { INCIDENTS } from "./incidents";

const each = (names: string[], version: string, extra: { by?: string; attested?: boolean } = {}) => names.map((name) => ({ name, version, ...extra }));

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
    releases: [{ name: "event-stream", version: "3.3.6", by: "right9ctrl" }],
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
    releases: each(["ua-parser-js"], "0.7.29", { by: "faisalman" }).concat(each(["ua-parser-js"], "0.8.0", { by: "faisalman" }), each(["ua-parser-js"], "1.0.0", { by: "faisalman" })),
    sources: [{ title: "GitHub advisory GHSA-pjwm-rvh2-c87w", url: "https://github.com/advisories/GHSA-pjwm-rvh2-c87w" }],
  },
  {
    id: "coa-rc-2021",
    date: "2021-11-04",
    title: "coa and rc",
    how: "The accounts behind two packages with no release in three years were taken over; the releases installed a password stealer on Windows.",
    releases: [
      ...["2.0.3", "2.0.4", "2.1.1", "2.1.3", "3.0.1", "3.1.3"].map((version) => ({ name: "coa", version })),
      ...["1.2.9", "1.3.9", "2.3.9"].map((version) => ({ name: "rc", version })),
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
      ...["8.10.1", "9.1.1", "10.1.6", "10.1.7"].map((version) => ({ name: "eslint-config-prettier", version, by: "jounqin" })),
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
      ...["20.9.0", "20.10.0", "20.11.0", "20.12.0", "21.5.0", "21.6.0", "21.7.0", "21.8.0"].map((version) => ({ name: "nx", version, attested: false })),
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
    releases: [{ name: "@ctrl/tinycolor", version: "4.1.1", by: "scttcper" }, { name: "@ctrl/tinycolor", version: "4.1.2", by: "scttcper" }],
    sources: [{ title: "Socket", url: "https://socket.dev/blog/tinycolor-supply-chain-attack-affects-40-packages" }],
  },
  {
    id: "axios-2026",
    date: "2026-03-31",
    title: "axios",
    how: "The lead maintainer's account was taken over; the releases added a new dependency with a remote-access trojan.",
    releases: [{ name: "axios", version: "1.14.1", by: "jasonsaayman", attested: false }, { name: "axios", version: "0.30.4", by: "jasonsaayman", attested: false }],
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
