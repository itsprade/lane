// What the user's agent can read through its own MCP servers (Slack, meeting notes, calendar, issues).
// Mellow never reads these itself: the agent does, during the deep pass. Knowing what's there lets
// Settings say so and lets the sync prompt skip a source instead of guessing.
import { existsSync, readFileSync } from "node:fs";
import { APP_SLUG, type AgentConnectors, type AgentName, type ConnectorKind } from "@mellow/core";
import { codexConfigPath } from "./agent.ts";
import type { Runner } from "./run.ts";

export type McpServer = { name: string; target: string; ok: boolean };

const KIND_RE: Record<ConnectorKind, RegExp> = {
  slack: /slack/i,
  // Notion is where Notion AI meeting notes live.
  meetings: /granola|fireflies|otter|fathom|tl;?dv|notion|meeting|transcript/i,
  calendar: /calendar|gcal|google[-_ ]?cal/i,
  issues: /linear|jira|atlassian|asana|github/i,
};

export const CONNECTOR_KINDS = Object.keys(KIND_RE) as ConnectorKind[];

/** Kinds a server covers, from its name and the command or URL it runs. */
export function classifyServer(name: string, target = ""): ConnectorKind[] {
  const text = `${name} ${target}`;
  return CONNECTOR_KINDS.filter((k) => KIND_RE[k].test(text));
}

/**
 * `claude mcp list` prints one line per server, e.g.
 *   slack: https://mcp.slack.com/sse (SSE) - ✓ Connected
 *   claude.ai Granola: https://mcp.granola.ai/mcp - ✓ Connected
 *   jira: npx -y jira-mcp - ✗ Failed to connect
 * Lenient: anything that isn't "name: target" is ignored, and a line without a status counts as ok.
 */
export function parseClaudeMcpList(out: string): McpServer[] {
  const servers: McpServer[] = [];
  for (const raw of out.split("\n")) {
    const line = raw.trim();
    const i = line.indexOf(": ");
    if (i <= 0) continue;
    const name = line.slice(0, i).trim();
    if (/^(checking|no mcp servers|error|warning)/i.test(name)) continue;
    let rest = line.slice(i + 2).trim();
    const dash = rest.lastIndexOf(" - ");
    const status = dash >= 0 ? rest.slice(dash + 3) : "";
    if (dash >= 0) rest = rest.slice(0, dash);
    const failed = /✗|✘|failed|needs auth|not connected|error|disconnected/i.test(status);
    servers.push({ name, target: rest.trim(), ok: !failed });
  }
  return servers;
}

/** [mcp_servers.<name>] tables in ~/.codex/config.toml; `enabled = false` turns one off. */
export function parseCodexServers(toml: string): McpServer[] {
  const byName = new Map<string, McpServer>();
  let cur: McpServer | null = null;
  for (const raw of toml.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    const head = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
    if (head) {
      const m = /^mcp_servers\.(?:"([^"]+)"|'([^']+)'|([\w-]+))(\..+)?$/.exec(head[1]!);
      if (!m) {
        cur = null;
        continue;
      }
      const name = m[1] ?? m[2] ?? m[3]!;
      // A sub-table ([mcp_servers.x.env]) belongs to the same server but holds no command or url.
      if (m[4]) {
        cur = null;
        continue;
      }
      cur = byName.get(name) ?? { name, target: "", ok: true };
      byName.set(name, cur);
      continue;
    }
    if (!cur) continue;
    const kv = /^(command|url|args)\s*=\s*(.+)$/.exec(line);
    if (kv) cur.target = `${cur.target} ${kv[2]!.replace(/["'[\],]/g, " ")}`.replace(/\s+/g, " ").trim();
    if (/^enabled\s*=\s*false\b/.test(line)) cur.ok = false;
  }
  return [...byName.values()];
}

/** Sorts servers into kinds. Mellow's own server is left out; a failing server doesn't count. */
export function summarizeConnectors(agent: AgentName, servers: McpServer[], checked = true): AgentConnectors {
  const has: Record<ConnectorKind, boolean> = { slack: false, meetings: false, calendar: false, issues: false };
  const out: AgentConnectors["servers"] = [];
  for (const s of servers) {
    if (s.name.toLowerCase() === APP_SLUG) continue;
    const kinds = classifyServer(s.name, s.target);
    out.push({ name: s.name, ok: s.ok, kinds });
    if (s.ok) for (const k of kinds) has[k] = true;
  }
  return { agent, checked, servers: out, has };
}

/** Looks at the agent's own MCP servers. `checked: false` when the CLI is missing or the check failed. */
export async function agentConnectors(agent: AgentName, bin: string | null, run: Runner): Promise<AgentConnectors> {
  if (agent === "codex") {
    const p = codexConfigPath();
    if (!existsSync(p)) return summarizeConnectors(agent, [], !!bin);
    try {
      return summarizeConnectors(agent, parseCodexServers(readFileSync(p, "utf8")));
    } catch {
      return summarizeConnectors(agent, [], false);
    }
  }
  if (!bin) return summarizeConnectors(agent, [], false);
  // `mcp list` checks each server's health, which can take a while.
  const r = await run([bin, "mcp", "list"], { timeoutMs: 45_000 }).catch(() => null);
  if (!r || r.code !== 0) return summarizeConnectors(agent, [], false);
  return summarizeConnectors(agent, parseClaudeMcpList(`${r.stdout}\n${r.stderr}`));
}

const KIND_LABEL: Record<"slack" | "meetings", string> = { slack: "Slack", meetings: "meeting notes" };

/**
 * Sources that are on in Mellow but the agent has no connector for. Empty when Mellow couldn't tell,
 * so a failed check never hides a source the agent might still reach.
 */
export function missingSources(c: AgentConnectors | null, on: { slack: boolean; meetings: boolean }): ("slack" | "meetings")[] {
  if (!c?.checked) return [];
  return (["slack", "meetings"] as const).filter((k) => on[k] && !c.has[k]);
}

export const sourceLabel = (k: "slack" | "meetings") => KIND_LABEL[k];
