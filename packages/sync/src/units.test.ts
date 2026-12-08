import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentArgv, codexHasMellow, formatAgentLine, handoffScript, mcpCommands, terminalCommand } from "./agent.ts";
import { branchTitle, githubFromRemote, parseBranches, taskIdsInBranch } from "./git.ts";
import { ciSummary, decideLane, prState, type GhPr } from "./github.ts";
import { findRepos, suggestKey } from "./repos.ts";
import { augmentedPath, which } from "./run.ts";

const pr = (over: Partial<GhPr>): GhPr => ({ number: 1, title: "t", url: "https://github.com/a/b/pull/1", state: "OPEN", isDraft: false, ...over });

describe("gh mapping", () => {
  test("prState", () => {
    expect(prState(pr({ state: "MERGED" }))).toBe("merged");
    expect(prState(pr({ state: "CLOSED" }))).toBe("closed");
    expect(prState(pr({ isDraft: true }))).toBe("draft");
    expect(prState(pr({ reviewDecision: "CHANGES_REQUESTED" }))).toBe("changes");
    expect(prState(pr({ reviewDecision: "APPROVED" }))).toBe("approved");
    expect(prState(pr({ reviewDecision: "REVIEW_REQUIRED" }))).toBe("open");
  });
  test("decideLane", () => {
    expect(decideLane({ lane: "done_week", waiting_on: null }, pr({ state: "MERGED" }))).toBeNull();
    expect(decideLane({ lane: "in_progress", waiting_on: null }, pr({ isDraft: true, reviewRequests: [{ login: "x" }] }))).toBeNull();
    expect(decideLane({ lane: "in_progress", waiting_on: null }, pr({ state: "CLOSED" }))).toBeNull();
    // Re-requested review after changes → waiting.
    expect(decideLane({ lane: "in_progress", waiting_on: null }, pr({ reviewDecision: "CHANGES_REQUESTED", reviewRequests: [{ login: "x" }] }))?.changes).toEqual({ lane: "waiting", waiting_on: "x" });
    expect(decideLane({ lane: "waiting", waiting_on: "x" }, pr({ reviewDecision: "CHANGES_REQUESTED" }))?.changes).toEqual({ lane: "in_progress" });
    expect(decideLane({ lane: "waiting", waiting_on: null }, pr({ reviewDecision: "APPROVED" }))).toBeNull();
  });
  test("ciSummary", () => {
    expect(ciSummary(pr({ statusCheckRollup: [] }))).toBeNull();
    expect(ciSummary(pr({ statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }] }))).toBe("failing");
    expect(ciSummary(pr({ statusCheckRollup: [{ status: "IN_PROGRESS", conclusion: null }] }))).toBe("pending");
    expect(ciSummary(pr({ statusCheckRollup: [{ state: "SUCCESS" }, { status: "COMPLETED", conclusion: "SUCCESS" }] }))).toBe("passing");
  });
});

describe("git helpers", () => {
  test("parseBranches", () => {
    const b = parseBranches("feat/a\u001f2026-12-07T10:00:00+01:00\u001forigin/feat/a\u001f<Me@X.dev>\u001fsubject \u001f with sep\n\n");
    expect(b).toEqual([{ name: "feat/a", date: "2026-12-07T10:00:00+01:00", upstream: "origin/feat/a", author_email: "me@x.dev", subject: "subject \u001f with sep" }]);
  });
  test("githubFromRemote", () => {
    expect(githubFromRemote("git@github.com:acme/app.git\n")).toBe("acme/app");
    expect(githubFromRemote("https://github.com/acme/app")).toBe("acme/app");
    expect(githubFromRemote("ssh://git@github.com/acme/my.repo.git")).toBe("acme/my.repo");
    expect(githubFromRemote("git@gitlab.com:acme/app.git")).toBeNull();
  });
  test("branchTitle / taskIdsInBranch", () => {
    expect(branchTitle("pradeep/fix-sync_retry")).toBe("Fix sync retry");
    expect(branchTitle("/")).toBe("/");
    expect(taskIdsInBranch("app-12-fix")).toEqual(["APP-12"]);
    expect(taskIdsInBranch("feat/MCP-3_thing")).toEqual(["MCP-3"]);
    expect(taskIdsInBranch("v2-2024")).toEqual(["V2-2024"]);
  });
});

describe("repos", () => {
  test("suggestKey: 2–6 letters, unique, never the no-project prefix", () => {
    const taken = new Set<string>(["APP"]);
    expect(suggestKey("lane", taken)).toBe("LANE");
    expect(suggestKey("task", taken)).not.toBe("TASK");
    expect(suggestKey("mac-app", taken)).toBe("MACA");
    expect(suggestKey("app", taken)).toMatch(/^[A-Z]{2,6}$/);
    expect(suggestKey("app", taken)).not.toBe("APP");
    expect(suggestKey("x", new Set())).toMatch(/^[A-Z]{2,6}$/);
    expect(suggestKey("123", new Set())).toMatch(/^[A-Z]{2,6}$/);
  });
  test("findRepos looks two levels deep and stops at repos", () => {
    const root = mkdtempSync(join(tmpdir(), "mellow-scan-"));
    for (const p of ["a/.git", "group/b/.git", "group/b/nested/.git", "deep/x/y/.git", "node_modules/z/.git"]) mkdirSync(join(root, p), { recursive: true });
    expect(findRepos(root).map((p) => p.slice(root.length + 1))).toEqual(["a", "group/b"]);
    expect(findRepos(join(root, "missing"))).toEqual([]);
  });
});

describe("agent + mcp", () => {
  const dev = { command: "/Users/me/.bun/bin/bun", args: ["/Users/me/lane/packages/mcp/src/main.ts"], env: {} };
  test("mcpCommands splits the dev form into command + args", () => {
    const c = mcpCommands(dev);
    expect(c.path).toBe("/Users/me/.bun/bin/bun /Users/me/lane/packages/mcp/src/main.ts");
    expect(c.claude).toBe('claude mcp add mellow --scope user -- "/Users/me/.bun/bin/bun" "/Users/me/lane/packages/mcp/src/main.ts"');
    expect(c.codex_toml).toBe('[mcp_servers.mellow]\ncommand = "/Users/me/.bun/bin/bun"\nargs = ["/Users/me/lane/packages/mcp/src/main.ts"]');
    const bin = mcpCommands({ command: "/Applications/Mellow.app/Contents/MacOS/mellow-mcp", args: [], env: { MELLOW_DB: "/tmp/x.db" } });
    expect(bin.claude).toBe('claude mcp add mellow --scope user -e MELLOW_DB="/tmp/x.db" -- "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"');
    expect(bin.codex_toml).toBe('[mcp_servers.mellow]\ncommand = "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"\nenv = { MELLOW_DB = "/tmp/x.db" }');
  });
  test("codexHasMellow", () => {
    expect(codexHasMellow('model = "x"\n\n[mcp_servers.mellow]\ncommand = "y"')).toBe(true);
    expect(codexHasMellow('[mcp_servers."mellow"]')).toBe(true);
    expect(codexHasMellow("[mcp_servers.mellows]\n# [mcp_servers.mellow]")).toBe(false);
  });
  test("agentArgv follows --help", () => {
    expect(agentArgv("claude-code", "/c", "P", "--allowedTools <tools...>\n--output-format <format> (text, json, stream-json)")).toEqual(["/c", "-p", "P", "--allowedTools", "mcp__mellow", "Bash(gh:*)", "Bash(git:*)", "--output-format", "stream-json", "--verbose"]);
    expect(agentArgv("claude-code", "/c", "P", "--allowed-tools")).toEqual(["/c", "-p", "P", "--allowed-tools", "mcp__mellow", "Bash(gh:*)", "Bash(git:*)"]);
    expect(agentArgv("codex", "/x", "P", "--skip-git-repo-check")).toEqual(["/x", "exec", "--skip-git-repo-check", "P"]);
  });
  test("formatAgentLine summarises claude stream-json", () => {
    expect(formatAgentLine('{"type":"system","subtype":"init","model":"m","mcp_servers":[{"name":"mellow","status":"connected"}]}')).toEqual(["Started (m) · mellow MCP connected"]);
    expect(formatAgentLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Checking PRs\n" }, { type: "tool_use", name: "mcp__mellow__get_task", input: { id: "APP-1" } }] } }))).toEqual(["Checking PRs", "→ mellow.get_task APP-1"]);
    expect(formatAgentLine('{"type":"result","subtype":"success","num_turns":4}')).toEqual(["Finished in 4 turns"]);
    expect(formatAgentLine("plain text")).toEqual(["plain text"]);
    expect(formatAgentLine("   ")).toEqual([]);
  });
});

describe("hand-off script", () => {
  test("prompt with quotes, $(), backticks and newlines reaches the agent verbatim", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lane-handoff-"));
    const repo = join(dir, "my repo's dir");
    mkdirSync(repo);
    const out = join(dir, "out.txt");
    const agent = join(dir, "fake agent");
    writeFileSync(agent, `#!/bin/sh\npwd > "${out}.pwd"\nprintf '%s' "$1" > "${out}"\n`);
    chmodSync(agent, 0o755);
    const prompt = `Work on APP-1. Start with "it's $(touch ${dir}/pwned) \`id\` $HOME"\nline two\\n 'single' ;& | > <`;
    const script = join(dir, "s.command");
    writeFileSync(script, handoffScript(repo, agent, prompt), { mode: 0o755 });
    expect(readFileSync(script, "utf8").startsWith("#!/bin/zsh -l\n")).toBe(true);
    const p = Bun.spawn(["/bin/zsh", "-f", script], { stdout: "pipe", stderr: "pipe" });
    expect(await p.exited).toBe(0);
    expect(readFileSync(out, "utf8")).toBe(prompt);
    expect(readFileSync(`${out}.pwd`, "utf8").trim()).toEndWith("my repo's dir");
    expect(() => readFileSync(join(dir, "pwned"))).toThrow();
  });
  test("terminalCommand quotes the script path", () => {
    expect(terminalCommand("open -a Terminal {script}", "/a b/it's.command")).toBe(`open -a Terminal '/a b/it'\\''s.command'`);
    expect(terminalCommand("my-term", "/x.command")).toBe("my-term '/x.command'");
  });
});

describe("PATH", () => {
  test("augmentedPath adds GUI-missing dirs; which finds sh", () => {
    const p = augmentedPath("/usr/bin:/bin", "/Users/u");
    expect(p.split(":")).toContain("/opt/homebrew/bin");
    expect(p.split(":")).toContain("/Users/u/.claude/local");
    expect(p.split(":").filter((d) => d === "/usr/bin")).toHaveLength(1);
    expect(which("sh", "/nope:/bin")).toBe("/bin/sh");
    expect(which("definitely-not-a-binary-xyz")).toBeNull();
  });
});

import { explainAgentFailure } from "./controller.ts";
test("agent failures explain themselves", () => {
  expect(explainAgentFailure("Claude Code", "claude-code", ["Not logged in · Please run /login"], 0)).toMatch(/Claude Code isn't signed in. Sign in/);
  expect(explainAgentFailure("Codex", "codex", ["error: Not logged in"], 1)).toMatch(/Codex isn't signed in/);
  expect(explainAgentFailure("Claude Code", "claude-code", ["working…", "Error: rate limited"], 1)).toBe("Claude Code exited with code 1: Error: rate limited");
  expect(explainAgentFailure("Claude Code", "claude-code", ["done"], 0)).toBeNull();
});

describe("reopening agent sessions", () => {
  test("Claude Code gets the session id Mellow picked; resume scripts cd into the folder first", async () => {
    const { agentArgv, resumeScript, codexSessionId, handoffScript } = await import("./agent.ts");
    expect(agentArgv("claude-code", "/b/claude", "p", "--session-id <uuid>", "abc")).toContain("--session-id");
    expect(agentArgv("claude-code", "/b/claude", "p", "old help", "abc")).not.toContain("--session-id");
    expect(handoffScript("/r", "/b/claude", "go", ["--session-id", "abc"])).toContain("exec '/b/claude' '--session-id' 'abc' 'go'");
    expect(resumeScript("/r p", "claude-code", "/b/claude", "abc")).toBe("#!/bin/zsh -l\ncd '/r p' || exit 1\nexec '/b/claude' '--resume' 'abc'\n");
    expect(resumeScript("/r", "codex", "/b/codex", null)).toContain("exec '/b/codex' 'resume'\n");
    expect(resumeScript("/r", "claude-code", "/b/claude", "abc", "go on")).toContain("exec '/b/claude' '--resume' 'abc' 'go on'\n");
    expect(agentArgv("claude-code", "/b/claude", "go on", "--session-id", "new", "abc")).toEqual(expect.arrayContaining(["--resume", "abc"]));
    expect(agentArgv("claude-code", "/b/claude", "go on", "--session-id", "new", "abc")).not.toContain("--session-id");
    expect(agentArgv("codex", "/b/codex", "go on", "", null, "abc")).toEqual(["/b/codex", "exec", "resume", "abc", "go on"]);
    expect(codexSessionId("session id: 0199a1b2-1111-2222-3333-444455556666")).toBe("0199a1b2-1111-2222-3333-444455556666");
  });
});
