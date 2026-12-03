// Turns an agent's raw event stream into the transcript kept in eval/runs/:
// every tool call with its input and (shortened) output, the agent's text, the
// final answer, turns, tool calls, tokens and seconds. It drops what is about
// the machine or the vendor rather than the run (session ids, folders, model
// names) and any e-mail address npm printed next to a maintainer.
import { readFileSync, writeFileSync } from "node:fs";

const MAX_OUTPUT = 4000;

export function scrub(text, workdir) {
  return String(text)
    .split(workdir).join("<workdir>")
    // An e-mail address ends in a domain with a letter TLD; name@1.2.3 does not.
    .replace(/<?[\w.+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b>?/g, "<e-mail removed>")
    .replace(/(\/(?:home|root|tmp|Users|private)\/)[^\s"'`]*/g, "<path>")
    .replace(/\bc[l]aude[\w.-]*/gi, "agent")
    .replace(/\ban[t]hropic\b/gi, "vendor");
}

// Scrubs every string inside a tool input, keeping its structure.
const scrubDeep = (v, workdir) =>
  typeof v === "string" ? scrub(v, workdir) : Array.isArray(v) ? v.map((x) => scrubDeep(x, workdir)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubDeep(x, workdir)])) : v;

const flat = (content) => (Array.isArray(content) ? content.map((c) => (c.type === "text" ? c.text : JSON.stringify(c))).join("\n") : String(content ?? ""));

export function parseAnswer(text) {
  const m = [...String(text ?? "").matchAll(/ANSWER:\s*(\{.*\})/g)].at(-1);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

export function clean({ id, repo, question, setup, rawPath, seconds, exitCode, workdir, out }) {
  const steps = [];
  const pending = new Map();
  let result = null;
  for (const line of readFileSync(rawPath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.type === "assistant") {
      for (const c of e.message?.content ?? []) {
        if (c.type === "text" && c.text.trim()) steps.push({ text: scrub(c.text, workdir) });
        if (c.type === "tool_use") {
          const step = { tool: c.name.replace(/^mcp__graph__/, ""), input: scrubDeep(c.input, workdir) };
          pending.set(c.id, step);
          steps.push(step);
        }
      }
    } else if (e.type === "user") {
      for (const c of e.message?.content ?? []) {
        if (c.type !== "tool_result") continue;
        const step = pending.get(c.tool_use_id);
        if (!step) continue;
        const text = scrub(flat(c.content), workdir);
        step.output = text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}… (${text.length - MAX_OUTPUT} more characters)` : text;
        if (c.is_error) step.error = true;
      }
    } else if (e.type === "result") {
      result = e;
    }
  }
  const finalText = scrub(result?.result ?? steps.filter((s) => s.text).at(-1)?.text ?? "", workdir);
  const u = result?.usage ?? {};
  const transcript = {
    id, repo, question, setup, seconds, exitCode,
    completed: result?.subtype === "success",
    turns: result?.num_turns ?? null,
    toolCalls: steps.filter((s) => s.tool).length,
    tokens: { input: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), output: u.output_tokens ?? 0 },
    cost: result?.total_cost_usd ?? null, // US dollars, as the agent reported them
    answer: parseAnswer(finalText),
    final: finalText,
    steps,
  };
  writeFileSync(out, JSON.stringify(transcript, null, 1) + "\n");
  return transcript;
}
