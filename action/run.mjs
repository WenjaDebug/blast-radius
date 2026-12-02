// The Keyholders GitHub Action: runs the CLI's trust diff between the pull
// request's base and its head, writes the answer to the job summary, keeps one
// comment on the pull request up to date, and fails above the threshold.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

const env = process.env;
const lockfile = env.INPUT_LOCKFILE || "package-lock.json";
const max = env.INPUT_MAX_NEW_ACCOUNTS === "" || env.INPUT_MAX_NEW_ACCOUNTS === undefined ? undefined : Number(env.INPUT_MAX_NEW_ACCOUNTS);
const base = env.GITHUB_BASE_REF;
const MARKER = "<!-- keyholders-trust-diff -->";

if (!base) {
  console.log("keyholders: not a pull request, nothing to compare.");
  process.exit(0);
}
// The base branch, even after a shallow checkout.
execFileSync("git", ["fetch", "--no-tags", "--depth=1", "origin", `+refs/heads/${base}:refs/remotes/origin/${base}`], { stdio: "inherit" });

const args = [join(env.GITHUB_ACTION_PATH, "bin/keyholders.mjs"), lockfile, "--no-store", "--json", "--diff", `git:origin/${base}`];
if (env.INPUT_DEV === "true") args.push("--dev");
const run = spawnSync(process.execPath, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20 });
if (run.status !== 0 || !run.stdout.trim()) {
  // Usually the npm registry or GitHub being unreachable. Blocking every pull
  // request for that is opt-in (fail-on-error).
  const msg = "Keyholders could not answer (the log above says why; often the npm registry was unreachable).";
  console.log(`::warning::${msg}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${msg}\n`);
  process.exit(env.INPUT_FAIL_ON_ERROR === "true" ? run.status || 2 : 0);
}
const r = JSON.parse(run.stdout);
const d = r.diff;
const scope = r.scope === "all" ? "counting dev tools" : "in production";

// Markdown: the accounts, what each can publish, and the chain it comes in through.
const esc = (s) => String(s).replace(/[|<>]/g, (c) => ({ "|": "\\|", "<": "&lt;", ">": "&gt;" })[c]);
const npm = (p) => `[${esc(p)}](https://www.npmjs.com/package/${p})`;
const lines = [MARKER, `### Keyholders: ${d.added.length === 0 ? "no new npm accounts" : `${d.added.length} new npm account${d.added.length === 1 ? "" : "s"} can publish code this project runs`}`, ""];
lines.push(`\`${esc(lockfile)}\` ${scope}: ${d.before.people} → ${d.after.people} accounts, ${d.before.packages} → ${d.after.packages} packages (compared with \`${esc(base)}\`).`, "");
if (d.added.length) {
  // Accounts that can publish the same packages share a row (a team on one package).
  const rows = new Map();
  for (const a of d.added) {
    const k = a.packages.join(",") + "\u0001" + a.chain.join(",");
    rows.set(k, { ...(rows.get(k) ?? a), people: [...(rows.get(k)?.people ?? []), a.person] });
  }
  const ROWS = 15;
  const all = [...rows.values()];
  lines.push("| Accounts | Can publish | Packages that would run their code | Comes in through |", "| --- | --- | --: | --- |");
  for (const r of all.slice(0, ROWS)) {
    const pk = r.packages.slice(0, 3).map(npm).join(", ") + (r.packages.length > 3 ? ` and ${r.packages.length - 3} more` : "");
    const who = r.people.map((p) => `[${esc(p)}](https://www.npmjs.com/~${p})`).join(", ");
    lines.push(`| ${who} | ${pk} | ${r.reach} | ${r.chain.length > 1 ? r.chain.map(esc).join(" → ") : "a direct dependency"} |`);
  }
  if (all.length > ROWS) lines.push("", `And ${all.length - ROWS} more rows; the job log has the full list.`);
  lines.push("");
}
if (d.removed.length) lines.push(`Gone: ${d.removed.map(esc).join(", ")}.`, "");
if (d.newSingle.length) lines.push(`New packages only one account can publish: ${d.newSingle.map((s) => `${npm(s.name)} (${esc(s.account)})`).join(", ")}.`, "");
const over = max !== undefined && d.added.length > max;
if (max !== undefined) lines.push(over ? `**This is more than the ${max} new account${max === 1 ? "" : "s"} this repository allows.**` : `Within the limit of ${max} new account${max === 1 ? "" : "s"}.`, "");
lines.push("<sub>An account in this list can publish a package your project would run. It is not a finding about the person. [Keyholders](https://github.com/WenjaDebug/blast-radius)</sub>");
const body = lines.join("\n");

if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, body.replace(MARKER, "") + "\n");
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `new-accounts=${d.added.length}\n`);
console.log(body.replace(MARKER + "\n", ""));
for (const a of d.added) console.log(`+ ${a.person}: ${a.packages.join(", ")}; reach ${a.reach}; via ${a.chain.join(" -> ")}`);

// One comment per pull request, updated on every push.
if (env.INPUT_COMMENT !== "false" && env.GITHUB_TOKEN && env.GITHUB_EVENT_PATH) {
  const event = JSON.parse((await import("node:fs")).readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const pr = event.pull_request?.number;
  const api = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}`;
  const headers = { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json" };
  try {
    if (!pr) throw new Error("no pull request number in the event");
    // Only a comment this action wrote: the marker alone could be copied into anyone's comment.
    let mine;
    for (let page = 1; page <= 20 && !mine; page++) {
      const list = await (await fetch(`${api}/issues/${pr}/comments?per_page=100&page=${page}`, { headers })).json();
      if (!Array.isArray(list) || !list.length) break;
      mine = list.find((c) => c.user?.type === "Bot" && c.user?.login === "github-actions[bot]" && c.body?.startsWith(MARKER));
    }
    const res = await fetch(mine ? `${api}/issues/comments/${mine.id}` : `${api}/issues/${pr}/comments`, { method: mine ? "PATCH" : "POST", headers, body: JSON.stringify({ body }) });
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
  } catch (e) {
    // A fork's pull request gets a read-only token; the summary still has the answer.
    console.log(`keyholders: could not comment (${e.message}). The answer is in the job summary.`);
  }
}
if (over) {
  console.error(`keyholders: ${d.added.length} new accounts, more than the allowed ${max}.`);
  process.exit(1);
}
