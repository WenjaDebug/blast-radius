# Maintainers of the latest release vs. npm's write-access list

Measured 2026-12-02 with `npx tsx scripts/compare-sources.ts` on production packages (Linux x64) of five public lockfiles. The browser can only read `maintainers` of `registry.npmjs.org/<name>/latest`; the command line reads `/-/package/<name>/collaborators`, the exact list of accounts with write access today.

| Project | Package names | Same list | Accounts (latest) | Accounts (write access) | Only in latest | Only in write access |
| --- | --: | --: | --: | --: | --: | --: |
| louislam/uptime-kuma | 483 | 433 (90%) | 416 | 350 | 87 | 21 |
| juice-shop/juice-shop | 474 | 408 (86%) | 464 | 388 | 118 | 42 |
| node-red/node-red | 358 | 292 (82%) | 269 | 203 | 75 | 9 |
| jellyfin/jellyfin-web | 292 | 252 (86%) | 363 | 308 | 66 | 11 |
| nestjs/nest | 158 | 138 (87%) | 152 | 98 | 59 | 5 |
| **All** | 1765 | 1523 (86%) | | | 405 | 88 |

This comparison was a separate run on 2 Dec over every package name, bundled packages included, so its write-access counts are not the project tables' numbers: Node-RED has 203 here and 169 there, where a bundled package counts only through the package that ships it, and Jellyfin Web 308 here and 302 in its snapshot, taken the same day but in a separate run.

"Only in latest": listed on the latest release but not in today's write-access list (removed since, or the list changed after that release). "Only in write access": can publish today but not listed on the latest release (added since, or a team or automation account).
