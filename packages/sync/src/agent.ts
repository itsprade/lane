// Headless agent runs (deep pass), MCP registration, hand-off scripts.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { APP_SLUG, shellQuote, type AgentName } from "@mellow/core";
import type { Runner } from "./run.ts";

export const AGENT_LABEL: Record<AgentName, string> = { "claude-code": "Claude Code", codex: "Codex" };
export const AGENT_BIN: Record<AgentName, string> = { "claude-code": "claude", codex: "codex" };

// ───────────────────────────── MCP server command ─────────────────────────────

/** How agents launch mellow-mcp: a binary, or `bun main.ts` in dev. */
export type McpLaunch = { command: string; args: string[]; env: Record<string, string> };

const needsQuote = (s: string) => !/^[\w@%+=:,./-]+$/.test(s);
export const displayCommand = (l: McpLaunch) => [l.command, ...l.args].map((s) => (needsQuote(s) ? shellQuote(s) : s)).join(" ");

const dq = (s: string) => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;

export function mcpCommands(l: McpLaunch): { path: string; claude: string; codex_toml: string } {
  const envFlags = Object.entries(l.env).map(([k, v]) => ` -e ${k}=${dq(v)}`).join("");
  const claude = `claude mcp add ${APP_SLUG} --scope user${envFlags} -- ${[l.command, ...l.args].map(dq).join(" ")}`;
  const lines = [`[mcp_servers.${APP_SLUG}]`, `command = ${JSON.stringify(l.command)}`];
  if (l.args.length) lines.push(`args = [${l.args.map((a) => JSON.stringify(a)).join(", ")}]`);
  if (Object.keys(l.env).length) lines.push(`env = { ${Object.entries(l.env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ")} }`);
  return { path: displayCommand(l), claude, codex_toml: lines.join("\n") };
}

export function claudeAddArgv(claude: string, l: McpLaunch): string[] {
  return [claude, "mcp", "add", APP_SLUG, "--scope", "user", ...Object.entries(l.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "--", l.command, ...l.args];
}

export function codexConfigPath(home = homedir()): string {
  return join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml");
}

export function codexHasMellow(toml: string): boolean {
  return new RegExp(`^\\s*\\[\\s*mcp_servers\\.(?:${APP_SLUG}|"${APP_SLUG}"|'${APP_SLUG}')\\s*\\]`, "m").test(toml);
}

/** `claude auth status` prints JSON with loggedIn; `codex login status` exits 0 when signed in. */
export async function agentSignedIn(agent: AgentName, bin: string | null, run: Runner): Promise<boolean | null> {
  if (!bin) return null;
  if (agent === "codex") {
    const r = await run([bin, "login", "status"], { timeoutMs: 10_000 }).catch(() => null);
    return r ? r.code === 0 : null;
  }
  const r = await run([bin, "auth", "status", "--json"], { timeoutMs: 10_000 }).catch(() => null);
  if (!r) return null;
  try {
    return (JSON.parse(r.stdout) as { loggedIn?: boolean }).loggedIn === true;
  } catch {
    return r.code === 0 ? true : /not logged in|logged out/i.test(`${r.stdout}${r.stderr}`) ? false : null;
  }
}

export async function mcpInstalled(agent: AgentName, bin: string | null, run: Runner): Promise<boolean> {
  if (agent === "codex") {
    const p = codexConfigPath();
    return existsSync(p) && codexHasMellow(readFileSync(p, "utf8"));
  }
  if (!bin) return false;
  const r = await run([bin, "mcp", "get", APP_SLUG], { timeoutMs: 10_000 });
  return r.code === 0;
}

// ───────────────────────────── headless run ─────────────────────────────

/** argv for the deep pass, adapted to the flags the installed CLI's --help lists. */
export function agentArgv(agent: AgentName, bin: string, prompt: string, help: string, sessionId?: string | null, resume?: string | null): string[] {
  if (agent === "claude-code") {
    const allowFlag = help.includes("--allowedTools") ? "--allowedTools" : help.includes("--allowed-tools") ? "--allowed-tools" : "--allowedTools";
    const argv = [bin, "-p", prompt, allowFlag, `mcp__${APP_SLUG}`, "Bash(gh:*)", "Bash(git:*)"];
    if (resume) argv.push("--resume", resume);
    else if (sessionId && help.includes("--session-id")) argv.push("--session-id", sessionId);
    if (help.includes("stream-json")) argv.push("--output-format", "stream-json", "--verbose");
    return argv;
  }
  const argv = [bin, "exec"];
  if (help.includes("--skip-git-repo-check")) argv.push("--skip-git-repo-check");
  if (resume) argv.push("resume", resume);
  argv.push(prompt);
  return argv;
}

const clip = (s: string, n = 240) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One stdout line → readable log lines. Claude stream-json is summarised; anything else passes through. */
export function formatAgentLine(line: string): string[] {
  const t = line.trim();
  if (!t) return [];
  if (!t.startsWith("{")) return [clip(t)];
  let ev: Record<string, any>;
  try {
    ev = JSON.parse(t);
  } catch {
    return [clip(t)];
  }
  if (ev.type === "system" && ev.subtype === "init") {
    const lane = (ev.mcp_servers as { name: string; status: string }[] | undefined)?.find((s) => s.name === APP_SLUG);
    return [`Started${ev.model ? ` (${ev.model})` : ""}${lane ? ` · ${APP_SLUG} MCP ${lane.status}` : ""}`];
  }
  if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
    const out: string[] = [];
    for (const c of ev.message.content) {
      if (c.type === "text" && c.text?.trim()) out.push(...String(c.text).trim().split("\n").filter((l: string) => l.trim()).map((l: string) => clip(l)));
      if (c.type === "tool_use") {
        const name = String(c.name ?? "").replace(`mcp__${APP_SLUG}__`, `${APP_SLUG}.`);
        const arg = c.input?.command ?? c.input?.id ?? c.input?.query ?? c.input?.title ?? "";
        out.push(clip(`→ ${name}${arg ? ` ${typeof arg === "string" ? arg : JSON.stringify(arg)}` : ""}`));
      }
    }
    return out;
  }
  if (ev.type === "user" && Array.isArray(ev.message?.content)) {
    return ev.message.content.filter((c: any) => c.type === "tool_result" && c.is_error).map((c: any) => clip(`  ! ${typeof c.content === "string" ? c.content : JSON.stringify(c.content)}`));
  }
  if (ev.type === "result") {
    const head = ev.is_error || ev.subtype !== "success" ? `Finished with ${ev.subtype ?? "an error"}` : `Finished${ev.num_turns ? ` in ${ev.num_turns} turns` : ""}`;
    return [head];
  }
  // Codex --json and other event shapes: surface any text we can find.
  const text = ev.item?.text ?? ev.msg?.message ?? ev.message ?? ev.text;
  return typeof text === "string" && text.trim() ? [clip(text.trim())] : [];
}

// ───────────────────────────── hand-off ─────────────────────────────

/** The .command script Terminal runs: login shell, cd into the repo, exec the agent with the prompt. */
export function handoffScript(repo: string, agentBin: string, prompt: string, extraArgs: string[] = []): string {
  const args = [...extraArgs, prompt].map(shellQuote).join(" ");
  return ["#!/bin/zsh -l", `cd ${shellQuote(repo)} || exit 1`, `exec ${shellQuote(agentBin)} ${args}`, ""].join("\n");
}

/**
 * Reopens an agent conversation in its folder: `claude --resume <id>` / `codex resume <id>` (a picker when
 * the id is unknown). With a prompt, that message is sent into the conversation straight away.
 */
export function resumeScript(cwd: string, agent: AgentName, agentBin: string, ref: string | null, prompt?: string): string {
  const args = [...(agent === "codex" ? ["resume"] : ["--resume"]), ...(ref ? [ref] : []), ...(ref && prompt ? [prompt] : [])];
  return ["#!/bin/zsh -l", `cd ${shellQuote(cwd)} || exit 1`, `exec ${shellQuote(agentBin)} ${args.map(shellQuote).join(" ")}`, ""].join("\n");
}

/** Codex prints "session id: <uuid>" when it starts. */
export function codexSessionId(line: string): string | null {
  const m = /session id:\s*([0-9a-f-]{36})/i.exec(line);
  return m ? m[1]! : null;
}

/** Fills the terminal template; {script} becomes the shell-quoted script path. */
export function terminalCommand(template: string, scriptPath: string): string {
  const q = shellQuote(scriptPath);
  return template.includes("{script}") ? template.replaceAll("{script}", q) : `${template} ${q}`;
}
