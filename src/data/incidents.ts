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
  account?: string; // npm account that was taken over
  window: string; // how long the bad versions were online, in words
  devNote?: string; // why dev-only reach still matters for this incident
  packages: Array<{ name: string; badVersion: string }>;
  sources: Array<{ title: string; url: string }>;
}

export const INCIDENTS: Incident[] = [
  {
    id: "npm-phishing-2025-09",
    title: "The phished maintainer (September 2025)",
    date: "2025-09-08",
    account: "qix",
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
      { title: "Trend Micro (Shai-Hulud worm)", url: "https://www.trendmicro.com/en/research/25/i/npm-supply-chain-attack.html" },
      { title: "StepSecurity", url: "https://www.stepsecurity.io/blog/20-popular-npm-packages-compromised-chalk-debug-strip-ansi-color-convert-wrap-ansi" },
      { title: "The Hacker News", url: "https://thehackernews.com/2025/09/20-popular-npm-packages-with-2-billion.html" },
    ],
  },
];
