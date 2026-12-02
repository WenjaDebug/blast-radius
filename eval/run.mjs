// Runs every prompt in eval/prompts through a headless coding agent and keeps
// what it did. The agent is yours to choose: AGENT_CMD is a shell command that
// reads the prompt from $PROMPT_FILE, runs in the current folder, and, for the
// graph setup, connects to the MCP server described in $MCP_CONFIG. It should
// print its event stream (one JSON object per line) on stdout.
//
//   AGENT_CMD=./my-agent.sh node eval/run.mjs [--only uptime-kuma-q1] [--setup graph] [--jobs 6] [--skip-done]
//
// Each run gets a fresh folder: the graph setup holds only the MCP config, the
// baseline holds package.json and package-lock.json. Raw output goes to
// eval/out/raw/, a cleaned transcript to eval/runs/ (see clean.mjs).
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean } from "./clean.mjs";

const here = new URL(".", import.meta.url).pathname;
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const only = arg("--only");
const setupOnly = arg("--setup");
const jobs = Number(arg("--jobs", "6"));
const timeoutMs = Number(arg("--timeout", String(15 * 60 * 1000)));
if (!process.env.AGENT_CMD) throw new Error("set AGENT_CMD to your agent's headless command");

const runs = readdirSync(join(here, "prompts"))
  .filter((f) => f.endsWith(".txt"))
  .map((f) => f.replace(/\.txt$/, ""))
  .filter((id) => (!only || id.startsWith(only)) && (!setupOnly || id.endsWith(`-${setupOnly}`)))
  .filter((id) => !process.argv.includes("--skip-done") || !existsSync(join(here, "runs", `${id}.json`)))
  .sort();

const work = join(tmpdir(), "keyholders-eval");
mkdirSync(join(here, "out/raw"), { recursive: true });

async function runOne(id) {
  const [, repo, q, setup] = id.match(/^(.+)-([qb]\d+)-(graph|baseline)$/);
  const dir = join(work, id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, PROMPT_FILE: join(here, "prompts", `${id}.txt`), SETUP: setup };
  if (setup === "graph") {
    const config = { mcpServers: { graph: { type: "stdio", command: "node", args: [join(here, "mcp-server.cjs"), join(here, "out", `${repo}.rl`)] } } };
    writeFileSync(join(dir, "mcp.json"), JSON.stringify(config));
    env.MCP_CONFIG = join(dir, "mcp.json");
  } else {
    // A cross-project question gets one folder per project.
    const projects = repo === "all" ? JSON.parse(readFileSync(join(here, "repos.json"), "utf8")).map((r) => r.id) : [null];
    for (const p of projects) {
      const to = p ? join(dir, p) : dir;
      mkdirSync(to, { recursive: true });
      for (const f of ["package.json", "package-lock.json"]) copyFileSync(join(here, "out", p ?? repo, f), join(to, f));
    }
  }
  const rawPath = join(here, "out/raw", `${id}.jsonl`);
  const out = createWriteStream(rawPath);
  const started = Date.now();
  const code = await new Promise((resolve) => {
    const child = spawn("bash", ["-c", process.env.AGENT_CMD], { cwd: dir, env, stdio: ["ignore", "pipe", "inherit"] });
    child.stdout.pipe(out);
    const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
    child.on("close", (c) => { clearTimeout(timer); resolve(c); });
  });
  const seconds = Math.round((Date.now() - started) / 1000);
  await new Promise((r) => out.end(r));
  clean({ id, repo, question: q, setup, rawPath, seconds, exitCode: code, workdir: dir, out: join(here, "runs", `${id}.json`) });
  console.log(`${id}: ${seconds} s, exit ${code}`);
}

const queue = [...runs];
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
  while (queue.length) await runOne(queue.shift());
}));
