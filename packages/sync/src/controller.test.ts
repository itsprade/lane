import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MellowService, openDb, summarizeFound, type SyncState } from "@mellow/core";
import { SyncController, type AgentProcess, type SyncDeps } from "./controller.ts";
import type { Runner } from "./run.ts";

const NOW = new Date("2026-12-08T09:00:00Z");
let lane: MellowService;
let events: SyncState[];

beforeEach(() => {
  lane = new MellowService(openDb(":memory:"), { now: () => NOW });
  events = [];
});

const run: Runner = async (cmd) => {
  const line = cmd.slice(1).join(" ");
  if (line === "auth status") return { code: 0, stdout: "", stderr: "" };
  if (line.startsWith("search prs") || line.startsWith("search issues")) return { code: 0, stdout: "[]", stderr: "" };
  if (line === "mcp get mellow") return { code: 0, stdout: "mellow: connected", stderr: "" };
  if (line === "--help") return { code: 0, stdout: "--allowedTools\n--output-format stream-json", stderr: "" };
  return { code: 1, stdout: "", stderr: "unexpected" };
};

function deps(over: Partial<SyncDeps> = {}): SyncDeps {
  return {
    lane,
    run,
    emit: (s) => events.push(s),
    bins: () => ({ gh: "/x/gh", git: "/x/git", claude: null, codex: null }),
    prompt: ({ since, first, leads }) => `sync since ${since} first=${first} leads=${leads.length}`,
    pollMs: 5,
    throttleMs: 0,
    ...over,
  };
}

/** A fake child whose output we push line by line. */
function fakeChild() {
  const lines: string[] = [];
  let push: (() => void) | null = null;
  let exit!: (code: number) => void;
  let closed = false;
  const exited = new Promise<number>((r) => (exit = r));
  const proc: AgentProcess & { write(l: string): void; end(code: number): void; killed: boolean } = {
    killed: false,
    lines: (async function* () {
      while (true) {
        if (lines.length) yield lines.shift()!;
        else if (closed) return;
        else await new Promise<void>((r) => (push = r));
      }
    })(),
    exited,
    kill() {
      proc.killed = true;
      proc.end(143);
    },
    write(l) {
      lines.push(l);
      push?.();
    },
    end(code) {
      closed = true;
      push?.();
      exit(code);
    },
  };
  return proc;
}

test("deep sync with no agent CLI: fast pass runs, agent row says connect one, last_sync_at kept", async () => {
  lane.setSetting("sources", { github: true, local_repos: true, slack: true, meetings: false });
  const c = new SyncController(deps());
  const s0 = c.start();
  expect(s0.running).toBe(true);
  expect(s0.deep).toBe(true);
  expect(c.start().started_at).toBe(s0.started_at); // one at a time
  await c.whenDone();
  const s = c.get();
  expect(s.running).toBe(false);
  expect(s.error).toBeNull();
  expect(s.progress).toBe(1);
  const by = Object.fromEntries(s.sources.map((x) => [x.source, x]));
  expect(by.github!.state).toBe("done");
  expect(by.local_repos).toMatchObject({ state: "done", detail: "No repos with your recent commits" });
  expect(by.agent).toMatchObject({ state: "error", label: "Claude Code" });
  expect(by.agent!.detail).toContain("isn't installed");
  expect(by.agent!.detail).toContain("Connect Claude Code in Settings");
  // Slack / meeting notes are read by the agent, not listed as sources of their own.
  expect(s.sources.map((x) => x.source)).toEqual(["github", "local_repos", "agent"]);
  // The agent never ran, so the next run still looks back over the whole window.
  expect(lane.getSettings().last_sync_at).toBeNull();
  expect(events.at(-1)!.running).toBe(false);
});

test("fast only: agent skipped; only Mellow's own sources and the agent are listed", async () => {
  lane.setSetting("sources", { github: false, local_repos: false, slack: true, meetings: true });
  const c = new SyncController(deps());
  c.start({ deep: false });
  await c.whenDone();
  expect(c.get().sources.map((s) => [s.source, s.state, s.detail])).toEqual([
    ["github", "skipped", "Off in Settings"],
    ["local_repos", "skipped", "Off in Settings"],
    ["agent", "skipped", "Off in Settings: only tasks you already have were updated"],
  ]);
});

test("agent row mentions Slack / meeting notes when they're on", () => {
  lane.setSetting("sources", { github: false, local_repos: false, slack: true, meetings: false });
  const c = new SyncController(deps());
  const s = c.start({ deep: true });
  expect(s.sources.find((x) => x.source === "agent")!.detail).toBe("Builds tasks, also reads Slack");
  c.cancel();
});

test("deep pass streams the log, picks up the agent's proposals, and finishes", async () => {
  lane.setSetting("last_sync_at", "2026-12-07T09:00:00.000Z");
  const child = fakeChild();
  let argv: string[] = [];
  let cwd = "";
  const c = new SyncController(
    deps({
      bins: () => ({ gh: "/x/gh", git: "/x/git", claude: "/x/claude", codex: null }),
      spawn: (a, d) => {
        argv = a;
        cwd = d;
        return child;
      },
    }),
  );
  c.start({ deep: true });
  while (!argv.length) await Bun.sleep(2);
  expect(argv.slice(0, 3)).toEqual(["/x/claude", "-p", "sync since 2026-12-07T09:00:00.000Z first=false leads=0"]);
  expect(argv).toContain("stream-json");
  expect(cwd).toBe(require("node:os").homedir());
  child.write(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Looking at Slack" }] } }));
  lane.proposeTask({ title: "Reply to Maya", priority: "medium", reason: "Slack ask", source: { url: "https://x.slack.com/archives/C1/p1" }, confidence: "high" }, "claude-code");
  await Bun.sleep(30);
  expect(c.get().found.map((f) => [f.title, f.from])).toEqual([["Reply to Maya", "claude-code"]]);
  expect(c.get().sources.find((s) => s.source === "agent")!.state).toBe("reading");
  child.write('{"type":"result","subtype":"success","num_turns":3}');
  child.end(0);
  await c.whenDone();
  const s = c.get();
  expect(s.log).toContain("Looking at Slack");
  expect(s.log).toContain("Finished in 3 turns");
  expect(s.sources.find((x) => x.source === "agent")).toMatchObject({ state: "done", detail: "1 proposals" });
  expect(s.error).toBeNull();
  expect(lane.getSettings().last_sync_at).toBe(NOW.toISOString());
});

test("agent without the lane MCP server registered is skipped", async () => {
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: null }),
      run: async (cmd) => (cmd[1] === "mcp" ? { code: 1, stdout: "", stderr: "No MCP server named lane" } : { code: 0, stdout: "", stderr: "" }),
      spawn: () => {
        throw new Error("should not spawn");
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  expect(c.get().sources.find((s) => s.source === "agent")!.detail).toContain("isn't connected to Mellow");
});

test("cancel kills the child and leaves last_sync_at alone", async () => {
  const child = fakeChild();
  let spawned = false;
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: null }),
      spawn: () => {
        spawned = true;
        return child;
      },
    }),
  );
  c.start({ deep: true });
  while (!spawned) await Bun.sleep(2);
  c.cancel();
  await c.whenDone();
  expect(child.killed).toBe(true);
  expect(c.get()).toMatchObject({ running: false, error: "Cancelled" });
  expect(c.get().sources.find((s) => s.source === "agent")!.detail).toBe("Cancelled");
  expect(lane.getSettings().last_sync_at).toBeNull();
});

test("first run: the agent gets bootstrap over the 45-day window, with the fast pass's leads", async () => {
  lane.createProject({ key: "APP", name: "App", github: "acme/app" });
  const review = [{ number: 7, title: "Add export", url: "https://github.com/acme/app/pull/7", createdAt: "2026-12-06T09:00:00Z", updatedAt: "2026-12-07T09:00:00Z", repository: { nameWithOwner: "acme/app" }, author: { login: "maya" } }];
  let got = null as Parameters<SyncDeps["prompt"]>[0] | null;
  const child = fakeChild();
  const c = new SyncController(
    deps({
      bins: () => ({ gh: "/x/gh", git: null, claude: "/x/claude", codex: null }),
      run: async (cmd) => {
        const line = cmd.slice(1).join(" ");
        if (line.startsWith("search prs user-review-requested:@me")) return { code: 0, stdout: JSON.stringify(review), stderr: "" };
        return run(cmd);
      },
      prompt: (input) => {
        got = input;
        return "go";
      },
      spawn: () => child,
    }),
  );
  c.start({ deep: true });
  while (!got) await Bun.sleep(2);
  child.end(0);
  await c.whenDone();
  const input = got as unknown as Parameters<SyncDeps["prompt"]>[0];
  expect(input.first).toBe(true);
  expect(input.since).toBe(new Date(NOW.getTime() - 45 * 86_400_000).toISOString());
  expect(input.leads.map((l) => [l.kind, l.url])).toEqual([["review", "https://github.com/acme/app/pull/7"]]);
  // The fast pass made no task out of it: that's the agent's job.
  expect(lane.getInbox().total).toBe(0);
  expect(lane.getSettings().last_sync_at).toBe(NOW.toISOString());
});

test("new items but no agent: the run says so instead of making raw tasks", async () => {
  lane.createProject({ key: "APP", name: "App", github: "acme/app" });
  const mine = [{ number: 3, title: "Fix login", url: "https://github.com/acme/app/pull/3", createdAt: "2026-12-06T09:00:00Z", updatedAt: "2026-12-07T09:00:00Z", repository: { nameWithOwner: "acme/app" }, author: { login: "me" } }];
  const pr = { number: 3, title: "Fix login", url: "https://github.com/acme/app/pull/3", state: "OPEN", isDraft: false, reviewDecision: "", reviewRequests: [], updatedAt: "2026-12-07T09:00:00Z", createdAt: "2026-12-06T09:00:00Z" };
  const c = new SyncController(
    deps({
      run: async (cmd) => {
        const line = cmd.slice(1).join(" ");
        if (line.startsWith("search prs --author=@me")) return { code: 0, stdout: JSON.stringify(mine), stderr: "" };
        if (line.startsWith("pr list --repo acme/app")) return { code: 0, stdout: JSON.stringify([pr]), stderr: "" };
        return run(cmd);
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  expect(c.get().error).toContain("1 new item found");
  expect(lane.getInbox().total).toBe(0);
});

test("agent not signed in: doesn't run it, asks for one clear step instead of an error", async () => {
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: null }),
      run: async (cmd) => {
        const line = cmd.slice(1).join(" ");
        if (line === "mcp get mellow") return { code: 0, stdout: "mellow: connected", stderr: "" };
        if (line === "auth status --json") return { code: 1, stdout: '{"loggedIn": false}', stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      },
      spawn: () => {
        throw new Error("should not spawn");
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  const s = c.get();
  expect(s.action).toEqual({ kind: "sign_in", agent: "claude-code" });
  expect(s.error).toBeNull();
  expect(s.sources.find((x) => x.source === "agent")!.detail).toContain("isn't signed in");
  expect(lane.getSettings().last_sync_at).toBeNull();
});

// ── Falling back to the other agent ──

const CODEX_HOME = process.env.CODEX_HOME;
afterEach(() => {
  if (CODEX_HOME === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = CODEX_HOME;
});

/** Codex reads its MCP servers from $CODEX_HOME/config.toml: point it at a temp one. */
function codexConfig(withMellow: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "codex-"));
  writeFileSync(join(dir, "config.toml"), withMellow ? '[mcp_servers.mellow]\ncommand = "mellow-mcp"\n' : "");
  process.env.CODEX_HOME = dir;
}

/** Claude Code that's connected to Mellow; signed in or not. Codex `login status` exits 0 (signed in). */
const agentsRun =
  (claudeSignedIn: boolean): Runner =>
  async (cmd) => {
    const line = cmd.slice(1).join(" ");
    if (line === "mcp get mellow") return { code: 0, stdout: "mellow: connected", stderr: "" };
    if (line === "auth status --json") return { code: claudeSignedIn ? 0 : 1, stdout: JSON.stringify({ loggedIn: claudeSignedIn }), stderr: "" };
    if (line === "login status") return { code: 0, stdout: "Logged in", stderr: "" };
    if (line === "--help" || line === "exec --help") return { code: 0, stdout: "--allowedTools --skip-git-repo-check", stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };

test("default agent not signed in, the other one ready: Get updates uses the other one and says so", async () => {
  codexConfig(true);
  let argv: string[] = [];
  let got = null as Parameters<SyncDeps["prompt"]>[0] | null;
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: "/x/codex" }),
      run: agentsRun(false),
      prompt: (input) => {
        got = input;
        return "go";
      },
      spawn: (a) => {
        argv = a;
        const child = fakeChild();
        child.end(0);
        return child;
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  const s = c.get();
  expect(argv.slice(0, 2)).toEqual(["/x/codex", "exec"]);
  expect(got!.agent).toBe("codex");
  expect(s.action).toBeNull();
  const row = s.sources.find((x) => x.source === "agent")!;
  expect(row).toMatchObject({ label: "Codex", state: "done" });
  expect(row.notes).toEqual(["Using Codex: Claude Code isn't signed in"]);
  expect(s.log).toContain("Using Codex: Claude Code isn't signed in");
  expect(lane.getSettings().last_sync_at).toBe(NOW.toISOString());
});

test("default Codex not installed, Claude Code ready: uses Claude Code", async () => {
  lane.setSetting("default_agent", "codex");
  let argv: string[] = [];
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: null }),
      run: agentsRun(true),
      spawn: (a) => {
        argv = a;
        const child = fakeChild();
        child.end(0);
        return child;
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  expect(argv[0]).toBe("/x/claude");
  expect(c.get().sources.find((x) => x.source === "agent")!.notes).toEqual(["Using Claude Code: Codex isn't installed"]);
  expect(c.get().action).toBeNull();
});

test("neither agent ready: the default agent's step, as before", async () => {
  codexConfig(false); // Codex installed but not connected to Mellow
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: "/x/codex" }),
      run: agentsRun(false),
      spawn: () => {
        throw new Error("should not spawn");
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  const s = c.get();
  expect(s.action).toEqual({ kind: "sign_in", agent: "claude-code" });
  expect(s.sources.find((x) => x.source === "agent")).toMatchObject({ label: "Claude Code", state: "error" });
  expect(s.sources.find((x) => x.source === "agent")!.notes).toBeUndefined();
});

// ── The agent's own connectors ──

test("Slack on in Mellow but not connected in the agent: skipped, said on the row and passed to the prompt", async () => {
  lane.setSetting("sources", { github: false, local_repos: false, slack: true, meetings: true });
  let got = null as Parameters<SyncDeps["prompt"]>[0] | null;
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: null }),
      run: agentsRun(true),
      connectors: async (agent) => ({ agent, checked: true, servers: [{ name: "granola", ok: true, kinds: ["meetings"] }], has: { slack: false, meetings: true, calendar: false, issues: false } }),
      prompt: (input) => {
        got = input;
        return "go";
      },
      spawn: () => {
        const child = fakeChild();
        child.end(0);
        return child;
      },
    }),
  );
  c.start({ deep: true });
  await c.whenDone();
  expect(got!.missing).toEqual(["slack"]);
  const row = c.get().sources.find((x) => x.source === "agent")!;
  expect(row.notes).toEqual(["Slack isn't connected in Claude Code, so it was skipped"]);
  expect(c.get().log).toContain("Slack isn't connected in Claude Code, so it was skipped");
});

test("found items carry kind and lane, for the end-of-run summary", async () => {
  lane.setSetting("last_sync_at", "2026-12-07T09:00:00.000Z");
  const child = fakeChild();
  let spawned = false;
  const c = new SyncController(
    deps({
      bins: () => ({ gh: null, git: null, claude: "/x/claude", codex: null }),
      run: agentsRun(true),
      spawn: () => {
        spawned = true;
        return child;
      },
    }),
  );
  c.start({ deep: true });
  while (!spawned) await Bun.sleep(2);
  lane.proposeTask({ title: "Review Maya's export PR", priority: "high", tags: ["review"], reason: "Review asked of you", source: { url: "https://github.com/acme/app/pull/9" }, confidence: "high" }, "claude-code");
  lane.proposeTask({ title: "Ship billing export", priority: "medium", lane: "done_week", reason: "Merged Tuesday", source: { url: "https://github.com/acme/app/pull/8" }, confidence: "high" }, "claude-code");
  child.end(0);
  await c.whenDone();
  const found = c.get().found;
  expect(found.map((f) => [f.kind, f.lane ?? null])).toEqual([
    ["new_task", "backlog"],
    ["new_task", "done_week"],
  ]);
  expect(summarizeFound(found).line).toBe("2 suggestions: 1 waiting on you, 1 finished");
});
