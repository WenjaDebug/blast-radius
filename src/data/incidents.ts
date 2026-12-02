// Real npm supply-chain incidents the app can replay on a loaded lockfile.
// Replay asks: "if every package of this incident had shipped the malicious
// release, what in this project would have run it?" It matches by package
// name, so it shows exposure, not whether the exact bad version was installed.

export interface Incident {
  id: string;
  title: string;
  date: string; // ISO date
  summary: string;
  account?: string; // npm account that was taken over
  packages: Array<{ name: string; badVersion: string }>;
  sources: Array<{ title: string; url: string }>;
}

export const INCIDENTS: Incident[] = [
  {
    id: "npm-phishing-2025-09",
    title: "The phished maintainer (September 2025)",
    date: "2025-09-08",
    account: "qix",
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
      { title: "StepSecurity", url: "https://www.stepsecurity.io/blog/20-popular-npm-packages-compromised-chalk-debug-strip-ansi-color-convert-wrap-ansi" },
      { title: "The Hacker News", url: "https://thehackernews.com/2025/09/20-popular-npm-packages-with-2-billion.html" },
    ],
  },
];
