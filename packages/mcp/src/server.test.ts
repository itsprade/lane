import { beforeEach, expect, test } from "bun:test";
import { MellowService, openDb } from "@mellow/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "./server.ts";

let lane: MellowService;
let client: Client;
const PR = "https://github.com/acme/mac/pull/7";

beforeEach(async () => {
  lane = new MellowService(openDb(":memory:"));
  lane.createProject({ key: "MAC", name: "mac-app", github: "acme/mac" });
  const server = createServer(lane);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "claude-code", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const text = r.content[0]!.text;
  if (r.isError) throw new Error(text);
  return JSON.parse(text);
};

test("lists the 17 tools; direct tools hidden by default", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  expect(names).toHaveLength(17);
  expect(names).toContain("get_week_plan");
  expect(names).not.toContain("create_task");
  expect(names).toContain("propose_change");
});

test("get_week_plan shows what the user planned", async () => {
  const t = lane.createTask({ title: "Plan me" });
  lane.planTasks([t.id]);
  const plan = await call("get_week_plan");
  expect(plan.week).toBe(lane.weekKey());
  expect(plan.tasks.map((x: { id: string }) => x.id)).toContain(t.id);
  expect(plan.candidates).toBeUndefined();
});

test("acceptance: 'add a task for PR <url> in mac-app, high' → proposal → approve → lane", async () => {
  const r = await call("propose_task", {
    title: "Fix window restore",
    project: "MAC",
    priority: "high",
    lane: "waiting",
    links: [{ kind: "pr", url: PR, title: "Fix window restore", state: "open" }],
    reason: "user asked in Claude Code",
    source: { url: PR },
    confidence: "high",
  });
  expect(r.proposal.bucket).toBe("approve");
  const inbox = await call("get_inbox");
  expect(inbox.total).toBe(1);
  lane.applyProposal(r.proposal.id);
  const t = await call("get_task", { id: "mac-1" });
  expect(t.lane).toBe("waiting");
  expect(t.priority).toBe("high");
  expect(t.links[0].url).toBe(PR);
  expect(t.created_by).toBe("claude-code");
});

test("clear errors for unknown fields and invalid enums", async () => {
  lane.createTask({ title: "A", project: "MAC" });
  await expect(call("add_context", { id: "MAC-1", kind: "comment", body: "x", source: { title: "me" }, owner: "me" })).rejects.toThrow('Unknown field "owner". Allowed:');
  await expect(call("propose_change", { id: "MAC-1", changes: { lane: "doing" }, reason: "r", source: { url: PR }, confidence: "high" })).rejects.toThrow(/Invalid lane. Allowed: backlog/);
  await expect(call("propose_change", { id: "MAC-1", changes: { owner: "x" }, reason: "r", source: { url: PR }, confidence: "high" })).rejects.toThrow('Unknown field "owner"');
});

test("sessions: start → working → end writes left_off and logs calls", async () => {
  lane.createTask({ title: "A", project: "MAC" });
  await call("start_session", { id: "MAC-1", branch: "fix/a" });
  expect(lane.getTask("MAC-1").agent?.agent).toBe("claude-code");
  await call("end_session", { id: "MAC-1", summary: "done", left_off: "abc123; next: tests", next_action: { owner: "me", what: "review" } });
  const t = lane.getTask("MAC-1");
  expect(t.agent).toBeNull();
  expect(t.context.at(-1)!.kind).toBe("left_off");
  expect(lane.recentCalls(5).map((c) => c.tool)).toEqual(["end_session", "start_session"]);
});

test("get_guide, prompts and resources", async () => {
  const guide = await call("get_guide");
  expect(guide).toContain("Agents propose, the human approves");
  const { prompts } = await client.listPrompts();
  expect(prompts.map((p) => p.name)).toContain("morning_sync");
  const p = await client.getPrompt({ name: "work_on_task", arguments: { id: "mac-1" } });
  expect((p.messages[0]!.content as { text: string }).text).toStartWith("Work on MAC-1 from Mellow.");
  lane.createTask({ title: "Res", project: "MAC" });
  const r = await client.readResource({ uri: "mellow://task/MAC-1" });
  expect((r.contents[0] as { text: string }).text).toStartWith("# MAC-1 · Res");
});

test("direct tools appear when the user enables them", async () => {
  lane.setSetting("agent_direct_writes", true);
  const server = createServer(lane);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const c2 = new Client({ name: "codex-mcp-client", version: "1" });
  await Promise.all([server.connect(a), c2.connect(b)]);
  const names = (await c2.listTools()).tools.map((t) => t.name);
  expect(names).toContain("move_task");
  expect(names).toHaveLength(20);
});
