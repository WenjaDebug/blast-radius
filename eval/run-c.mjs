// Runs set C: every prompt eval/prompts/<project>-c<n>-<setup>.txt through a
// headless coding agent, once per model size. AGENT_CMD is a shell command
// that reads the prompt from $PROMPT_FILE and runs in the current folder with
// the tools of $SETUP and the model named by $MODEL_SIZE (large or small):
//   graph  only the MCP server in $MCP_CONFIG (get_schema, read_cypher)
//   files  file reading and searching only, no code execution
//   shell  a shell, plus file tools
// It prints its event stream (one JSON object per line) on stdout.
//
//   AGENT_CMD=./my-agent.sh node eval/run-c.mjs --size large [--only juice-shop-c1] [--setup graph] [--jobs 6] [--skip-done]
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clean } from "./clean.mjs";

const here = new URL(".", import.meta.url).pathname;
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
const only = arg("--only");
const setupOnly = arg("--setup");
const size = arg("--size", "large");
const set = arg("--set", "c"); // d: the whole lockfile, with a fourth setup (tools); e: the registry data of build-e.ts
const jobs = Number(arg("--jobs", "6"));
const timeoutMs = Number(arg("--timeout", String(15 * 60 * 1000)));
if (!process.env.AGENT_CMD) throw new Error("set AGENT_CMD to your agent's headless command");

const outDir = join(here, `runs-${set}`, size);
const rawDir = join(here, `out/raw-${set}`, size);
mkdirSync(outDir, { recursive: true });
mkdirSync(rawDir, { recursive: true });
const runs = readdirSync(join(here, "prompts"))
  .filter((f) => new RegExp(`-${set}\\d+-(tools|graph|files|shell)\\.txt$`).test(f))
  .map((f) => f.replace(/\.txt$/, ""))
  .filter((id) => (!only || id.startsWith(only)) && (!setupOnly || id.endsWith(`-${setupOnly}`)))
  .filter((id) => !process.argv.includes("--skip-done") || !existsSync(join(outDir, `${id}.json`)))
  .sort();

const work = join(tmpdir(), `keyholders-eval-${set}`, size);

async function runOne(id) {
  const [, repo, q, setup] = id.match(/^(.+)-([c-e]\d+)-(tools|graph|files|shell)$/);
  const dir = join(work, id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const env = { ...process.env, PROMPT_FILE: join(here, "prompts", `${id}.txt`), SETUP: setup, MODEL_SIZE: size };
  if (setup === "graph" || setup === "tools") {
    // Each run gets its own copy of the store, outside the agent's folder.
    const store = join(work, `${id}.rl`);
    copyFileSync(join(here, `out/${set}`, `${repo}.rl`), store);
    const config = { mcpServers: { graph: { type: "stdio", command: join(here, "../node_modules/.bin/tsx"), args: [join(here, "mcp-graph.ts"), store, ...(setup === "tools" ? ["--tools"] : [])] } } };
    writeFileSync(join(work, `${id}.mcp.json`), JSON.stringify(config));
    env.MCP_CONFIG = join(work, `${id}.mcp.json`);
  } else {
    for (const f of ["packages.csv", "dependencies.csv", "maintainers.csv"]) copyFileSync(join(here, `out/${set}`, repo, f), join(dir, f));
  }
  const rawPath = join(rawDir, `${id}.jsonl`);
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
  clean({ id, repo, question: q, setup, rawPath, seconds, exitCode: code, workdir: dir, out: join(outDir, `${id}.json`) });
  console.log(`${size} ${id}: ${seconds} s, exit ${code}`);
}

const queue = [...runs];
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, async () => {
  while (queue.length) await runOne(queue.shift());
}));
