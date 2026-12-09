// The pull request comment and the log lines of the Keyholders action, kept
// apart from run.mjs so they can be tested.
//
// Package names, account names and branch names come from the registry and
// from whoever opened the pull request, so none of them may shape the
// comment: each goes into a code span (no Markdown, no @mention, no HTML),
// links are built only from names npm itself would accept, and control
// characters are taken out so a name cannot start a new line in the log
// (where "::" would be a workflow command).

export const MARKER = "<!-- keyholders-trust-diff -->";
const ROWS = 15; // table rows in the comment
const LIST = 30; // names in the "Gone" and "only one account" lines
const LIMIT = 60000; // GitHub refuses comments over 65,536 characters

// One line of plain text: no control characters, bounded length.
// oxlint-disable-next-line no-control-regex -- taking control characters out is the point
export const plain = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").slice(0, 200);

// A code span that holds any text. Backticks inside are fenced with longer runs.
export function code(s) {
  const t = plain(s).replace(/\|/g, "│"); // a table cell ends at |, even inside code
  const runs = t.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  const pad = t.startsWith("`") || t.endsWith("`") ? " " : "";
  return `${fence}${pad}${t || " "}${pad}${fence}`;
}

// The names npm accepts for packages and for accounts.
const PACKAGE = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9._~-][a-z0-9._~-]*$/i;
const ACCOUNT = /^[a-z0-9][a-z0-9._-]*$/i;
export const npmLink = (name) => (PACKAGE.test(name) && name.length <= 214 ? `[${code(name)}](https://www.npmjs.com/package/${name})` : code(name));
export const accountLink = (name) => (ACCOUNT.test(name) && name.length <= 214 ? `[${code(name)}](https://www.npmjs.com/~${name})` : code(name));

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const some = (list, fmt) => list.slice(0, LIST).map(fmt).join(", ") + (list.length > LIST ? ` and ${list.length - LIST} more` : "");

// max: a whole number of accounts, or undefined. Anything else is a mistake in
// the workflow file, said so instead of read as "no limit" or NaN.
export function readMax(value, input = "max-new-accounts") {
  if (value === undefined || String(value).trim() === "") return { max: undefined };
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? { max: n } : { max: undefined, warning: `${input} must be a whole number, not "${plain(value)}"; reporting without a limit.` };
}

// The release guard's signals (src/core/guard.ts), in words. Only these names
// are shown; anything else in the JSON is left out.
const SIGNALS = {
  "provenance-dropped": "no build record, the release before had one",
  "new-uploader": "account new to this package",
  "key-woke": "account back after two years or more",
  dormant: "first release after two years or more",
  "lines-at-once": "several release lines within three hours, a first for this package",
  "install-script-added": "new install script",
  "young-dependency": "adds a package less than 30 days old",
};

// guard: the CLI's releaseGuard ({ checked, flagged }), or undefined.
export function guardLines(guard) {
  if (!guard || !Number(guard.checked)) return [];
  const known = (guard.flagged ?? []).filter((f) => (f.signals ?? []).some((s) => s in SIGNALS));
  // Flags on versions that have been on npm for a week or more (recent: false) get one line.
  const flagged = known.filter((f) => f.recent !== false);
  const older = known.length - flagged.length;
  const olderLine = older ? [`${plural(older, "more flag")} on versions on npm for ${Number(guard.flagAge) || 7} days or more; the job log lists them.`, ""] : [];
  if (!flagged.length) return [known.length ? `Release guard: none of the recent new versions was released in an unusual way.` : (Number(guard.checked) === 1 ? "Release guard: the one new version was released the way its package usually is." : `Release guard: all ${plural(Number(guard.checked), "new version")} were released the way their packages usually are.`), "", ...olderLine];
  const lines = [`#### Release guard: ${flagged.length} of ${plural(Number(guard.checked), "new version")} released in an unusual way`, "", "Facts from npm's record of each package, not a verdict. Worth a look before merging.", "", "| Release | Uploaded by | What is unusual | Packages that run it |", "| --- | --- | --- | --: |"];
  for (const f of flagged.slice(0, ROWS)) {
    const what = f.signals.filter((s) => s in SIGNALS).map((s) => SIGNALS[s]).join("; ");
    const by = f.by ? accountLink(f.by) : "unknown";
    lines.push(`| ${npmLink(f.name)} ${code(f.version)} | ${by} | ${what} | ${Number(f.reach) || 0} |`);
  }
  if (flagged.length > ROWS) lines.push("", `And ${flagged.length - ROWS} more; the job log has the full list.`);
  lines.push("", ...olderLine);
  return lines;
}

export function formatComment({ diff: d, scope, lockfile, base, max, guard, maxFlagged }) {
  const where = scope === "all" ? "counting dev tools" : "in production";
  const n = d.added.length;
  const lines = [MARKER, `### Keyholders: ${n === 0 ? "no new npm accounts" : `${plural(n, "new npm account")} can publish code this project runs`}`, ""];
  lines.push(`${code(lockfile)} ${where}: ${d.before.people} → ${plural(d.after.people, "account")}, ${d.before.packages} → ${plural(d.after.packages, "package")} (compared with ${code(base)}).`, "");
  if (n) {
    // Accounts that can publish the same packages share a row (a team on one package).
    const rows = new Map();
    for (const a of d.added) {
      const k = a.packages.join(",") + "\u0001" + a.chain.join(",");
      rows.set(k, { ...(rows.get(k) ?? a), people: [...(rows.get(k)?.people ?? []), a.person] });
    }
    const all = [...rows.values()];
    lines.push("| Accounts | Can publish | Packages that would run their code | Comes in through |", "| --- | --- | --: | --- |");
    for (const r of all.slice(0, ROWS)) {
      const pk = r.packages.slice(0, 3).map(npmLink).join(", ") + (r.packages.length > 3 ? ` and ${r.packages.length - 3} more` : "");
      const who = r.people.slice(0, 10).map(accountLink).join(", ") + (r.people.length > 10 ? ` and ${r.people.length - 10} more` : "");
      const via = r.chain.length > 1 ? r.chain.slice(0, 8).map(code).join(" → ") + (r.chain.length > 8 ? " → …" : "") : "a direct dependency";
      lines.push(`| ${who} | ${pk} | ${Number(r.reach) || 0} | ${via} |`);
    }
    if (all.length > ROWS) lines.push("", `And ${plural(all.length - ROWS, "more row")}; the job log has the full list.`);
    lines.push("");
  }
  if (d.removed.length) lines.push(`Gone: ${some(d.removed, code)}.`, "");
  if (d.newSingle.length) lines.push(`New packages only one account can publish: ${some(d.newSingle, (s) => `${npmLink(s.name)} (${code(s.account)})`)}.`, "");
  const over = max !== undefined && n > max;
  if (max !== undefined) lines.push(over ? `**This is more than the ${plural(max, "new account")} this repository allows.**` : `Within the limit of ${plural(max, "new account")}.`, "");
  lines.push(...guardLines(guard));
  const flags = (guard?.flagged ?? []).filter((f) => f.recent !== false).length;
  const tooMany = maxFlagged !== undefined && flags > maxFlagged;
  if (maxFlagged !== undefined && guard) lines.push(tooMany ? `**${plural(flags, "flagged release")}, more than the ${maxFlagged} this repository allows.**` : `Within the limit of ${plural(maxFlagged, "flagged release")}.`, "");
  lines.push("<sub>An account in this list can publish a package your project would run. It is not a finding about the person. [Keyholders](https://github.com/WenjaDebug/blast-radius)</sub>");
  let body = lines.join("\n");
  if (body.length > LIMIT) body = body.slice(0, body.lastIndexOf("\n", LIMIT)) + "\n\nThe rest is in the job log.";
  return { body, over: over || tooMany };
}

// The full list for the job log, one account per line.
export const logLines = (d) => d.added.map((a) => `+ ${plain(a.person)}: ${a.packages.map(plain).join(", ")}; reach ${Number(a.reach) || 0}; via ${a.chain.map(plain).join(" -> ")}`);
