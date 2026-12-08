import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentConnectors, classifyServer, missingSources, parseClaudeMcpList, parseCodexServers, summarizeConnectors } from "./connectors.ts";
import type { Runner } from "./run.ts";

const CLAUDE_LIST = `Checking MCP server health…

mellow: /Applications/Mellow.app/Contents/MacOS/mellow-mcp  - ✓ Connected
claude.ai Slack: https://mcp.slack.com/mcp - ✔ Connected
granola: npx -y @granola/mcp - ✘ Failed to connect
linear: https://mcp.linear.app/sse (SSE) - ✓ Connected
gcal: https://calendar.example.com/mcp (HTTP) - ⚠ Needs authentication
plain: some-command
`;

test("claude mcp list: one server per line, status read leniently", () => {
  expect(parseClaudeMcpList(CLAUDE_LIST)).toEqual([
    { name: "mellow", target: "/Applications/Mellow.app/Contents/MacOS/mellow-mcp", ok: true },
    { name: "claude.ai Slack", target: "https://mcp.slack.com/mcp", ok: true },
    { name: "granola", target: "npx -y @granola/mcp", ok: false },
    { name: "linear", target: "https://mcp.linear.app/sse (SSE)", ok: true },
    { name: "gcal", target: "https://calendar.example.com/mcp (HTTP)", ok: false },
    { name: "plain", target: "some-command", ok: true },
  ]);
  expect(parseClaudeMcpList("No MCP servers configured. Use `claude mcp add` to add a server.")).toEqual([]);
});

test("codex config.toml: [mcp_servers.*] tables, quoted names, sub-tables, enabled = false", () => {
  const toml = `model = "o4"

[mcp_servers.mellow]
command = "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"

[mcp_servers."slack-bot"]
command = "npx"
args = ["-y", "@modelcontextprotocol/server-slack"]

[mcp_servers.slack-bot.env]
SLACK_TOKEN = "x"

[mcp_servers.fireflies]
url = "https://api.fireflies.ai/mcp"
enabled = false # paused

[profiles.work]
model = "o3"
`;
  expect(parseCodexServers(toml)).toEqual([
    { name: "mellow", target: "/Applications/Mellow.app/Contents/MacOS/mellow-mcp", ok: true },
    { name: "slack-bot", target: "npx -y @modelcontextprotocol/server-slack", ok: true },
    { name: "fireflies", target: "https://api.fireflies.ai/mcp", ok: false },
  ]);
});

test("servers are sorted into Slack, meetings, calendar and issues by name or command", () => {
  expect(classifyServer("claude.ai Slack")).toEqual(["slack"]);
  expect(classifyServer("notes", "npx -y granola-mcp")).toEqual(["meetings"]);
  for (const n of ["fireflies", "otter", "Fathom", "tldv", "Notion", "meeting-notes", "zoom-transcripts"]) expect(classifyServer(n)).toEqual(["meetings"]);
  expect(classifyServer("Google Calendar")).toEqual(["calendar"]);
  expect(classifyServer("gcal")).toEqual(["calendar"]);
  for (const n of ["linear", "jira", "Atlassian", "asana", "github"]) expect(classifyServer(n)).toEqual(["issues"]);
  expect(classifyServer("filesystem", "npx @modelcontextprotocol/server-filesystem")).toEqual([]);
});

test("summary leaves Mellow out and only counts working servers", () => {
  const c = summarizeConnectors("claude-code", parseClaudeMcpList(CLAUDE_LIST));
  expect(c.servers.map((s) => s.name)).not.toContain("mellow");
  expect(c.has).toEqual({ slack: true, meetings: false, calendar: false, issues: true });
  expect(c.servers.find((s) => s.name === "granola")).toEqual({ name: "granola", ok: false, kinds: ["meetings"] });
  expect(missingSources(c, { slack: true, meetings: true })).toEqual(["meetings"]);
  expect(missingSources(c, { slack: true, meetings: false })).toEqual([]);
  // When Mellow couldn't tell, nothing is skipped.
  expect(missingSources(summarizeConnectors("claude-code", [], false), { slack: true, meetings: true })).toEqual([]);
});

const CODEX_HOME = process.env.CODEX_HOME;
afterEach(() => {
  if (CODEX_HOME === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = CODEX_HOME;
});

test("agentConnectors runs `claude mcp list`, reads Codex's config, and says when it couldn't check", async () => {
  const run: Runner = async (cmd) => (cmd.slice(1).join(" ") === "mcp list" ? { code: 0, stdout: CLAUDE_LIST, stderr: "" } : { code: 1, stdout: "", stderr: "" });
  expect((await agentConnectors("claude-code", "/x/claude", run)).has.slack).toBe(true);
  expect((await agentConnectors("claude-code", null, run)).checked).toBe(false);
  expect((await agentConnectors("claude-code", "/x/claude", async () => ({ code: 1, stdout: "", stderr: "boom" }))).checked).toBe(false);
  const dir = mkdtempSync(join(tmpdir(), "codex-"));
  process.env.CODEX_HOME = dir;
  writeFileSync(join(dir, "config.toml"), '[mcp_servers.granola]\ncommand = "granola-mcp"\n');
  const c = await agentConnectors("codex", "/x/codex", run);
  expect(c).toMatchObject({ agent: "codex", checked: true, has: { slack: false, meetings: true } });
});
