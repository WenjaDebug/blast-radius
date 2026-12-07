// Real npm supply-chain incidents the app can replay on a loaded lockfile.
// Replay answers two questions (see GraphDb.replay): which requests in this
// project ask for a version range that includes the malicious release, so a
// fresh install in the attack window could have pulled it; and, as a worst
// case, what would run any installed copy of these packages.

export interface Incident {
  id: string;
  title: string;
  date: string; // ISO date
  summary: string;
  how?: string; // the first step in one line, for the replay's step list
  account?: string; // npm account that was taken over
  window: string; // how long the bad versions were online, in words
  devNote?: string; // why dev-only reach still matters for this incident
  packages: Array<{ name: string; badVersion: string }>;
  // The malicious release as an update, for the trust diff: installed copies
  // of `name` whose version matches `replaces` become `version`, which adds
  // one dependency published by a new account.
  tryOn?: { repo: string; title: string }; // a project where the replay hits, offered when this one has none of the packages
  update?: { name: string; replaces: string; version: string; adds: { name: string; version: string; account: string } };
  sources: Array<{ title: string; url: string }>;
}

export const INCIDENTS: Incident[] = [
  {
    id: "npm-phishing-2025-09",
    title: "The phished maintainer (September 2025)",
    date: "2025-09-08",
    account: "qix",
    how: "8 September 2025: a phishing e-mail gives an attacker the npm login of one maintainer.",
    window: "roughly two hours",
    devNote:
      "Dev tools run on developer machines and in CI, not in your users' browsers, so this payload would not have reached your users through them. They are still a target: a week later the self-spreading Shai-Hulud worm stole cloud tokens from exactly those machines and spread through npm accounts.",
    summary:
      "A phishing e-mail took over the npm account of a single maintainer. Malicious releases of chalk, debug and 18 other packages, with about 2 billion weekly downloads together, swapped crypto wallet addresses in browsers.",
    packages: [
      { name: "ansi-regex", badVersion: "6.2.1" },
      { name: "ansi-styles", badVersion: "6.2.2" },
      { name: "backslash", badVersion: "0.2.1" },
      { name: "chalk", badVersion: "5.6.1" },
      { name: "chalk-template", badVersion: "1.1.1" },
      { name: "color", badVersion: "5.0.1" },
      { name: "color-convert", badVersion: "3.1.1" },
      { name: "color-name", badVersion: "2.0.1" },
      { name: "color-string", badVersion: "2.1.1" },
      { name: "debug", badVersion: "4.4.2" },
      { name: "error-ex", badVersion: "1.3.3" },
      { name: "has-ansi", badVersion: "6.0.1" },
      { name: "is-arrayish", badVersion: "0.3.3" },
      { name: "proto-tinker-wc", badVersion: "1.8.7" },
      { name: "simple-swizzle", badVersion: "0.2.3" },
      { name: "slice-ansi", badVersion: "7.1.1" },
      { name: "strip-ansi", badVersion: "7.1.1" },
      { name: "supports-color", badVersion: "10.2.1" },
      { name: "supports-hyperlinks", badVersion: "4.1.1" },
      { name: "wrap-ansi", badVersion: "9.0.1" },
    ],
    sources: [
      { title: "Palo Alto Networks (two-hour window)", url: "https://www.paloaltonetworks.com/blog/cloud-security/npm-supply-chain-attack/" },
      { title: "Trend Micro (the attack, and the worm a week later)", url: "https://www.trendmicro.com/en/research/25/i/npm-supply-chain-attack.html" },
      { title: "StepSecurity", url: "https://www.stepsecurity.io/blog/20-popular-npm-packages-compromised-chalk-debug-strip-ansi-color-convert-wrap-ansi" },
      { title: "The Hacker News", url: "https://thehackernews.com/2025/09/20-popular-npm-packages-with-2-billion.html" },
    ],
  },
  {
    id: "axios-2026-03",
    title: "The axios takeover (March 2026)",
    date: "2026-03-31",
    window: "about three hours",
    how: "31 March 2026: an attacker takes over the npm account of a maintainer of axios.",
    devNote:
      "The payload ran in an install script, so it ran wherever the package was installed: developer machines and CI included, not only production.",
    summary:
      "The npm account of axios' lead maintainer was taken over. Releases 1.14.1 and 0.30.4 of axios were the previous releases plus one new dependency, plain-crypto-js. An account created the day before published it, and its install script dropped a remote-access trojan. Version 1.14.0 had come through trusted publishing; 1.14.1 was uploaded straight from the account. A trust diff of that update lists exactly this: one new package, one new account. The Keyholders action with max-new-accounts 0 fails the pull request.",
    packages: [
      { name: "axios", badVersion: "1.14.1" },
      { name: "axios", badVersion: "0.30.4" },
    ],
    update: { name: "axios", replaces: "^1.0.0", version: "1.14.1", adds: { name: "plain-crypto-js", version: "4.2.1", account: "a new account (created the day before)" } },
    sources: [
      { title: "Datadog Security Labs", url: "https://securitylabs.datadoghq.com/articles/axios-npm-supply-chain-compromise/" },
      { title: "Socket", url: "https://socket.dev/blog/axios-npm-package-compromised" },
      { title: "Snyk", url: "https://snyk.io/blog/axios-npm-package-compromised-supply-chain-attack-delivers-cross-platform/" },
      { title: "GitHub advisory GHSA-fw8c-xr5c-95f9", url: "https://github.com/advisories/GHSA-fw8c-xr5c-95f9" },
    ],
  },
  {
    id: "chaindrop-2026-08",
    tryOn: { repo: "node-red/node-red", title: "Node-RED" },
    title: "ChainDrop: signed, and still malicious (August 2026)",
    date: "2026-08-04",
    window: "about one to three hours, then a worm",
    how: "4 August 2026: an attacker pushes a payload to the keyv repository; the project's own release workflow builds and publishes it.",
    devNote:
      "The worm stole npm tokens from the machines that installed it and published from other maintainers' accounts, so developer machines and CI were its way to spread. This replay covers only the first wave, the 30 releases listed here.",
    summary:
      "A payload pushed to the keyv repository was built and published by the project's own release workflow, with valid provenance. Within an hour, 30 releases of keyv, cacheable, flat-cache, file-entry-cache, cache-manager and their siblings followed. One npm account, jaredwray, can publish all 30; others can publish some of them too. The releases are gone, but npm's record still lists their times. Provenance said, correctly, where they were built; it says nothing about whether the code is safe. A trust diff of these updates shows no new account either: the same people published as always. What helps here is knowing the reach: which of your packages that one account can publish. Pin or delay updates to them: a one-day release-age policy would have skipped every release of the first wave.",
    packages: [
      { name: "@keyv/bigmap", badVersion: "6.0.0" },
      { name: "@keyv/compress-brotli", badVersion: "6.0.0" },
      { name: "@keyv/compress-gzip", badVersion: "6.0.0" },
      { name: "@keyv/compress-lz4", badVersion: "6.0.0" },
      { name: "@keyv/cloudflare-kv", badVersion: "6.0.0" },
      { name: "@keyv/dynamo", badVersion: "6.0.0" },
      { name: "@keyv/encrypt-node", badVersion: "6.0.0" },
      { name: "@keyv/encrypt-web", badVersion: "6.0.0" },
      { name: "@keyv/etcd", badVersion: "6.0.0" },
      { name: "@keyv/memcache", badVersion: "6.0.0" },
      { name: "@keyv/mongo", badVersion: "6.0.0" },
      { name: "@keyv/mysql", badVersion: "6.0.0" },
      { name: "@keyv/postgres", badVersion: "6.0.0" },
      { name: "@keyv/redis", badVersion: "6.0.0" },
      { name: "@keyv/serialize-msgpackr", badVersion: "6.0.0" },
      { name: "@keyv/serialize-superjson", badVersion: "6.0.0" },
      { name: "@keyv/sqlite", badVersion: "6.0.0" },
      { name: "@keyv/test-suite", badVersion: "6.0.0" },
      { name: "@keyv/valkey", badVersion: "6.0.0" },
      { name: "@cacheable/memory", badVersion: "2.2.1" },
      { name: "@cacheable/net", badVersion: "2.1.1" },
      { name: "@cacheable/node-cache", badVersion: "3.1.2" },
      { name: "@cacheable/utils", badVersion: "2.5.1" },
      { name: "cache-manager", badVersion: "7.2.10" },
      { name: "cacheable", badVersion: "2.5.1" },
      { name: "cacheable-request", badVersion: "13.0.20" },
      { name: "ecto", badVersion: "5.0.1" },
      { name: "file-entry-cache", badVersion: "11.1.6" },
      { name: "flat-cache", badVersion: "6.1.24" },
      { name: "keyv", badVersion: "6.0.0" },
    ],
    sources: [
      { title: "Datadog Security Labs", url: "https://securitylabs.datadoghq.com/articles/npm-worm-compromises-popular-npm-packages/" },
      { title: "Microsoft Security", url: "https://www.microsoft.com/en-us/security/blog/2026/08/04/chaindrop-supply-chain-compromise-anatomy-self-propagating-worm/" },
      { title: "Zscaler ThreatLabz", url: "https://www.zscaler.com/blogs/security-research/tracking-shai-hulud-inside-chaindrop-npm-worm" },
      { title: "npm registry record of keyv (6.0.0 published 4 Aug 2026, 09:35 UTC, since removed)", url: "https://registry.npmjs.org/keyv" },
    ],
  },
];
