import { beforeEach, describe, expect, test } from "bun:test";
import { openDb } from "./db.ts";
import { MellowService } from "./service.ts";

let clock = new Date("2026-12-08T09:00:00Z");
let lane: MellowService;
const src = { url: "https://github.com/acme/app/pull/42" };

beforeEach(() => {
  clock = new Date("2026-12-08T09:00:00Z");
  lane = new MellowService(openDb(":memory:"), { now: () => clock });
  lane.createProject({ key: "app", name: "Mac app", github: "acme/app", repo_path: "/tmp/app" });
});

const tick = (ms: number) => (clock = new Date(clock.getTime() + ms));

describe("ids", () => {
  test("one running number whatever the projects; older IDs still resolve", () => {
    expect(lane.createTask({ title: "One", project: "APP" }).id).toBe("M-1");
    expect(lane.createTask({ title: "Two", projects: ["app", "Hiring"] }).id).toBe("M-2");
    expect(lane.createTask({ title: "Loose" }).id).toBe("M-3");
    expect(lane.getTask("m-2").projects.map((p) => p.key)).toEqual(["APP", "HIRI"]);
  });
  test("projects work like tags: several per task, filter and counts match any, delete just untags", () => {
    const t = lane.createTask({ title: "Both", projects: ["APP", "Launch"] });
    expect(t.project).toBe("APP");
    lane.createTask({ title: "Only launch", project: "Launch" });
    expect(lane.listTasks({ project: "LAUN" }).map((x) => x.title).sort()).toEqual(["Both", "Only launch"]);
    expect(lane.listTasks({ project: "launch" })).toHaveLength(2);
    expect(lane.listProjects().find((p) => p.key === "APP")?.open_count).toBe(1);
    expect(lane.listTasks({ project: "APP" })[0]!.projects.map((p) => p.key)).toEqual(["APP", "LAUN"]);
    const u = lane.updateTask(t.id, { projects: ["Launch", "Ops"] });
    expect(u.projects.map((p) => p.key)).toEqual(["LAUN", "OPS"]);
    expect(u.project).toBe("LAUN");
    lane.deleteProject("LAUN");
    expect(lane.getTask(t.id).projects.map((p) => p.key)).toEqual(["OPS"]);
    expect(lane.getTask(t.id).project).toBe("OPS");
  });
  test("a project is just a name: unknown names are created, names and keys both match", () => {
    const t = lane.createTask({ title: "x", project: "Design review" });
    expect(t.project).toBe("DESI");
    expect(lane.getProject("DESI")?.name).toBe("Design review");
    expect(lane.createTask({ title: "y", project: "design REVIEW" }).project).toBe("DESI");
    expect(lane.createTask({ title: "z", project: "app" }).project).toBe("APP");
    expect(lane.updateTask(t.id, { project: "Hiring" }).project).toBe("HIRI");
  });
});

describe("ensureProject", () => {
  test("creates once per repo, matches by github or path, fills missing fields", () => {
    const lane = new MellowService(openDb(":memory:"));
    const a = lane.ensureProject({ github: "acme/mac-app" });
    expect(a).toMatchObject({ created: true, project: { key: "MACA", name: "Mac app", github: "acme/mac-app", repo_path: null } });
    const b = lane.ensureProject({ github: "ACME/Mac-App.git", repo_path: "/code/mac-app/" });
    expect(b.created).toBe(false);
    expect(b.project.repo_path).toBe("/code/mac-app");
    expect(lane.ensureProject({ repo_path: "/code/mac-app" }).project.key).toBe("MACA");
    expect(lane.ensureProject({ repo_path: "/code/task", key: "TASK" }).project.key).not.toBe("TASK");
    expect(lane.ensureProject({ name: "Hiring" })).toMatchObject({ created: true, project: { name: "Hiring", repo_path: null, github: null } });
    expect(lane.ensureProject({ name: "hiring" }).created).toBe(false);
    expect(() => lane.ensureProject({})).toThrow(/github/);
    expect(() => lane.updateProject("MACA", { github: "itsprade" })).toThrow(/owner\/repo/);
  });
});

describe("validation", () => {
  test("unknown fields and enums give clear errors", () => {
    const t = lane.createTask({ title: "A", project: "APP" });
    expect(() => lane.updateTask(t.id, { owner: "me" } as never)).toThrow('Unknown field "owner". Allowed:');
    expect(() => lane.updateTask(t.id, { lane: "doing" as never })).toThrow(/Invalid lane "doing". Allowed: backlog, in_progress/);
  });
  test("writes need a source and reason", () => {
    const t = lane.createTask({ title: "A", project: "APP" });
    expect(() => lane.proposeChange(t.id, { changes: { lane: "waiting" }, reason: "", source: src, confidence: "high" }, "claude-code")).toThrow(/reason is required/);
    expect(() => lane.proposeChange(t.id, { changes: { lane: "waiting" }, reason: "x", source: {}, confidence: "high" }, "claude-code")).toThrow(/source is required/);
  });
  test("pr links must be real PR URLs", () => {
    const t = lane.createTask({ title: "A", project: "APP" });
    expect(() => lane.addLink(t.id, { kind: "pr", url: "https://example.com/x", title: "x" })).toThrow(/GitHub pull request URL/);
  });
});

describe("proposals", () => {
  test("new task proposal → approve → lands in lane with link; undo removes it", () => {
    const { proposal } = lane.proposeTask(
      { title: "Fix sync", project: "APP", priority: "high", lane: "waiting", links: [{ kind: "pr", url: src.url, title: "Fix sync", state: "open" }], reason: "my open PR", source: src, confidence: "high" },
      "claude-code",
    );
    expect(proposal.bucket).toBe("approve");
    expect(lane.getInbox().buckets[0]!.items).toHaveLength(1);
    const undoId = lane.applyProposal(proposal.id);
    const t = lane.getTask("M-1");
    expect(t.lane).toBe("waiting");
    expect(t.priority).toBe("high");
    expect(t.pr?.number).toBe(42);
    expect(lane.getInbox().total).toBe(0);
    lane.undo([undoId]);
    expect(() => lane.getTask("M-1")).toThrow(/not found/);
    expect(lane.getProposal(proposal.id).status).toBe("open");
  });

  test("search before create: a linked URL blocks a duplicate task", () => {
    const t = lane.createTask({ title: "A", project: "APP", links: [{ kind: "pr", url: src.url, title: "A" }] });
    expect(() => lane.proposeTask({ title: "Dup", project: "APP", priority: "low", links: [{ kind: "pr", url: src.url, title: "x" }], reason: "r", source: src, confidence: "high" }, "codex")).toThrow(
      new RegExp(`already linked to ${t.id}`),
    );
    expect(lane.search(src.url)[0]?.id).toBe(t.id);
    expect(lane.search("https://github.com/acme/app/pull/42/files")[0]?.id).toBe(t.id);
  });

  test("change proposal: apply moves lane, undo restores within 30s only", () => {
    const t = lane.createTask({ title: "A", project: "APP", lane: "in_progress" });
    const { proposal } = lane.proposeChange(t.id, { changes: { lane: "waiting", waiting_on: "Arjun" }, reason: "review requested", source: src, confidence: "high" }, "claude-code");
    expect(proposal!.changes).toEqual({ lane: { from: "in_progress", to: "waiting" }, waiting_on: { from: null, to: "Arjun" } });
    const u1 = lane.applyProposal(proposal!.id);
    expect(lane.getTask(t.id).lane).toBe("waiting");
    expect(lane.getTask(t.id).waiting_on).toBe("Arjun");
    lane.undo([u1]);
    expect(lane.getTask(t.id).lane).toBe("in_progress");
    expect(lane.getTask(t.id).waiting_on).toBeNull();
    const u2 = lane.applyProposal(proposal!.id);
    tick(31_000);
    expect(lane.undo([u2]).errors[0]?.error).toMatch(/30 s/);
  });

  test("safe flag only for lane moves backed by the task's own PR", () => {
    const t = lane.createTask({ title: "A", project: "APP", links: [{ kind: "pr", url: src.url, title: "A" }] });
    const a = lane.proposeChange(t.id, { changes: { lane: "done_week" }, reason: "merged", source: src, confidence: "high" }, "lane");
    expect(a.proposal!.safe).toBe(true);
    const b = lane.proposeChange(t.id, { changes: { priority: "urgent" }, reason: "x", source: src, confidence: "high" }, "lane");
    expect(b.proposal!.safe).toBe(false);
  });

  test("trust auto applies directly; title never auto", () => {
    lane.setSetting("trust", { ...lane.getSettings().trust, lane_pr_event: "auto", priority_project_waiting: "auto" });
    const t = lane.createTask({ title: "A", project: "APP", links: [{ kind: "pr", url: src.url, title: "A" }] });
    const r = lane.proposeChange(t.id, { changes: { lane: "done_week" }, reason: "merged", source: src, confidence: "high" }, "lane");
    expect(r.applied).toBe(true);
    expect(lane.getTask(t.id).lane).toBe("done_week");
    const r2 = lane.proposeChange(t.id, { changes: { title: "Renamed" }, reason: "clearer", source: src, confidence: "high" }, "lane");
    expect(r2.applied).toBe(false);
  });

  test("an unknown project never blocks: it's created when the task is approved", () => {
    const a = lane.proposeTask({ title: "X", project: "Website", priority: "low", reason: "r", source: src, confidence: "high" }, "codex");
    expect(a.proposal.bucket).toBe("approve");
    expect(a.proposal.reason).toBe("r");
    expect(a.proposal.new_task?.project).toBe("Website");
    expect(lane.getProject("WEBS")).toBeUndefined();
    lane.applyProposal(a.proposal.id);
    expect(lane.getProject("WEBS")?.name).toBe("Website");
    const b = lane.proposeTask({ title: "Y", project: "app", priority: "low", reason: "r", source: src, confidence: "high" }, "codex");
    expect(b.proposal.new_task?.project).toBe("APP");
  });

  test("no project is fine; only low confidence needs input", () => {
    const a = lane.proposeTask({ title: "No project", priority: "low", reason: "r", source: src, confidence: "high" }, "codex");
    expect(a.proposal.bucket).toBe("approve");
    lane.applyProposal(a.proposal.id);
    const low = lane.proposeTask({ title: "Maybe", priority: "low", reason: "r", source: src, confidence: "low" }, "codex");
    expect(low.proposal.bucket).toBe("needs_input");
    lane.editProposal(low.proposal.id, { new_task: { project: "Ops" } });
    expect(lane.getProposal(low.proposal.id).new_task?.project).toBe("Ops");
  });

  test("question → needs_input; answering writes a decision", () => {
    const t = lane.createTask({ title: "A", project: "APP" });
    const q = lane.askQuestion(t.id, { question: "Ship behind a flag?", options: ["yes", "no"] }, "claude-code");
    expect(q.bucket).toBe("needs_input");
    const after = lane.answerQuestion(q.id, "yes");
    expect(after.context.at(-1)?.kind).toBe("decision");
    expect(lane.getInbox().total).toBe(0);
  });
});

describe("buckets", () => {
  test("next_action drives bucket; drifting computed", () => {
    const a = lane.createTask({ title: "A", project: "APP", lane: "in_progress" });
    lane.setNextAction(a.id, { owner: "agent", what: "implement step 2" }, "claude-code");
    const b = lane.createTask({ title: "B", project: "APP", lane: "in_progress" });
    tick(4 * 86_400_000);
    const inbox = lane.getInbox();
    expect(inbox.buckets.find((x) => x.bucket === "ready_to_hand_off")?.items[0]?.key).toBe(`t${a.id}`);
    expect(inbox.buckets.find((x) => x.bucket === "drifting")?.items.map((i) => i.key)).toContain(`t${b.id}`);
  });
});

describe("subtasks", () => {
  test("agent set_subtasks adds/ticks/renames, never deletes", () => {
    const t = lane.createTask({ title: "A", project: "APP", subtasks: [{ title: "Write tests" }, { title: "Ship" }] });
    const ids = t.subtasks.map((s) => s.id);
    const after = lane.setSubtasks(t.id, [{ title: "write tests", done: true }, { id: ids[1]!, title: "Ship it" }, { title: "Update docs" }], "claude-code");
    expect(after.subtasks.map((s) => [s.title, s.done])).toEqual([
      ["Write tests", true],
      ["Ship it", false],
      ["Update docs", false],
    ]);
    expect(after.subtasks[2]!.owner).toBe("agent");
  });
});

describe("sessions", () => {
  test("hand-off → start_session confirms → working → end_session writes left_off", () => {
    const t = lane.createTask({ title: "A", project: "APP" });
    lane.handoffSession(t.id, "claude-code", null);
    let x = lane.startSession(t.id, { agent: "claude-code", branch: "feat/a" });
    expect(x.sessions).toHaveLength(1);
    expect(x.agent?.branch).toBe("feat/a");
    expect(x.lane).toBe("in_progress");
    tick(11 * 60_000);
    expect(lane.getTask(t.id).agent).toBeNull();
    lane.touchSessions(t.id);
    expect(lane.getTask(t.id).agent).not.toBeNull();
    x = lane.endSession(t.id, { agent: "claude-code", summary: "did it", left_off: "abc123, tests next", next_action: { owner: "me", what: "review PR" } });
    expect(x.agent).toBeNull();
    expect(x.context.at(-1)?.kind).toBe("left_off");
    expect(x.next_action?.bucket).toBe("review");
  });
});

describe("week", () => {
  test("rollWeek archives last week's done_week; week rows show segments", () => {
    const t = lane.createTask({ title: "A", project: "APP", lane: "in_progress" });
    lane.moveTask(t.id, "done_week");
    expect(lane.getWeek().rows[0]!.days[1]).toContain("done"); // 8 Dec 2026 is a Tuesday
    tick(7 * 86_400_000);
    expect(lane.rollWeek()).toEqual([t.id]);
    expect(lane.getTask(t.id).lane).toBe("done");
  });
});

describe("core follow-ups", () => {
  test("PR search is exact: pull/1 doesn't match pull/12", () => {
    const a = lane.createTask({ title: "A", project: "APP", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/12", title: "A" }] });
    expect(lane.search("https://github.com/acme/app/pull/1")).toHaveLength(0);
    expect(lane.search("https://github.com/acme/app/pull/12#discussion")[0]?.id).toBe(a.id);
  });
  test("dismissed proposals are not re-proposed; superseded ones are", () => {
    const args = { title: "Branch x", project: "APP", priority: "low" as const, reason: "r", source: src, confidence: "high" as const };
    const p = lane.proposeTask(args, "git").proposal;
    lane.skipProposals([p.id]);
    expect(() => lane.proposeTask(args, "git")).toThrow(/dismissed this before/);
    const t = lane.createTask({ title: "T", project: "APP" });
    const c = lane.proposeChange(t.id, { changes: { priority: "high" }, reason: "r", source: src, confidence: "high" }, "lane").proposal!;
    lane.proposeChange(t.id, { changes: { priority: "urgent" }, reason: "r", source: src, confidence: "high" }, "lane"); // supersedes c, not a dismissal
    expect(lane.getProposal(c.id).status).toBe("skipped");
    expect(lane.proposeChange(t.id, { changes: { priority: "high" }, reason: "r", source: src, confidence: "high" }, "lane").proposal).not.toBeNull();
  });
  test("new-task proposals carry waiting_on; listProposals includes applied", () => {
    const since = lane.iso();
    const { proposal } = lane.proposeTask({ title: "W", project: "APP", priority: "low", lane: "waiting", waiting_on: "maya", reason: "r", source: src, confidence: "high" }, "github");
    lane.applyProposal(proposal.id);
    expect(lane.getTask("M-1").waiting_on).toBe("maya");
    expect(lane.listProposals(since).map((p) => p.status)).toEqual(["applied"]);
  });
});

describe("taking back an answer", () => {
  test("reopenQuestion opens the question again and removes its decision note; restoreProposals undoes Dismiss", () => {
    const lane = new MellowService(openDb(":memory:"));
    const t = lane.createTask({ title: "Fix sheet" });
    const q = lane.askQuestion(t.id, { question: "Which screen?", options: ["History", "Events"] }, "claude-code");
    lane.answerQuestion(q.id, "History");
    const note = lane.getTask(t.id).context.find((c) => c.kind === "decision")!;
    expect(lane.questionForDecision(note.id)).toBe(q.id);
    lane.reopenQuestion(q.id);
    expect(lane.getProposal(q.id).status).toBe("open");
    expect(lane.getTask(t.id).context.some((c) => c.kind === "decision")).toBe(false);
    lane.answerQuestion(q.id, "Events");
    expect(lane.getTask(t.id).context.find((c) => c.kind === "decision")!.body).toContain("A: Events");
    expect(() => lane.reopenQuestion(q.id + 99)).toThrow();

    const c = lane.proposeChange(t.id, { changes: { priority: "high" }, reason: "r", source: { title: "s" }, confidence: "high" }, "claude-code").proposal!;
    lane.skipProposals([c.id]);
    lane.restoreProposals([c.id]);
    expect(lane.getProposal(c.id).status).toBe("open");
  });
});

describe("agent sessions", () => {
  test("the id Mellow started with survives the agent's start_session; listSessions shows titles", () => {
    const lane = new MellowService(openDb(":memory:"));
    const t = lane.createTask({ title: "Fix sheet" });
    const id = lane.handoffSession(t.id, "claude-code", null, { session_ref: "abc", cwd: "/r", kind: "enrich" });
    lane.startSession(t.id, { agent: "claude-code" });
    expect(lane.getSession(id)).toMatchObject({ session_ref: "abc", cwd: "/r", kind: "enrich", confirmed: true });
    lane.closeSession(id);
    expect(lane.getSession(id).ended_at).not.toBeNull();
    expect(lane.listSessions()[0]).toMatchObject({ id, task_title: "Fix sheet" });
  });

  test("an answer finds the session that asked, so that conversation can carry on", () => {
    const lane = new MellowService(openDb(":memory:"));
    const t = lane.createTask({ title: "Ship build" });
    const sid = lane.handoffSession(t.id, "claude-code", null, { session_ref: "abc", cwd: "/r" });
    lane.startSession(t.id, { agent: "claude-code" });
    const q = lane.askQuestion(t.id, { question: "Which branch?", options: ["main", "trial"] }, "claude-code");
    lane.endSession(t.id, { agent: "claude-code", summary: "Asked about the branch", left_off: "Waiting on the answer" });
    expect(lane.questionContinuation(q.id)).toBeNull(); // not answered yet
    lane.answerQuestion(q.id, "trial");
    const c = lane.questionContinuation(q.id)!;
    expect(c.session.id).toBe(sid);
    expect(c.prompt).toContain("Which branch?");
    expect(c.prompt).toContain('"trial"');
    // Reopened, the agent's start_session attaches to the same row instead of adding one.
    lane.resumeSession(sid);
    lane.startSession(t.id, { agent: "claude-code" });
    expect(lane.listSessions().length).toBe(1);
    expect(lane.getSession(sid)).toMatchObject({ ended_at: null, confirmed: true, session_ref: "abc" });
  });

  test("a question from no known session (e.g. Get updates) has nothing to continue", () => {
    const lane = new MellowService(openDb(":memory:"));
    const t = lane.createTask({ title: "Ship build" });
    const q = lane.askQuestion(t.id, { question: "Which branch?" }, "claude-code");
    lane.answerQuestion(q.id, "main");
    expect(lane.questionContinuation(q.id)).toBeNull();
  });

  test("a new hand-off picks up the agent's last finished session on that task", () => {
    const lane = new MellowService(openDb(":memory:"));
    const t = lane.createTask({ title: "Ship build" });
    expect(lane.lastResumableSession(t.id, "claude-code", null)).toBeNull();
    const sid = lane.handoffSession(t.id, "claude-code", null, { session_ref: "abc", cwd: "/r" });
    expect(lane.lastResumableSession(t.id, "claude-code", null)).toBeNull(); // still running
    lane.closeSession(sid);
    expect(lane.lastResumableSession(t.id, "claude-code", null)?.id).toBe(sid);
    expect(lane.lastResumableSession(t.id, "codex", null)).toBeNull();
  });
});

describe("this week", () => {
  test("plan, carry over unfinished work, count it, and undo", () => {
    let clock = new Date(2026, 11, 8, 10); // Tue 8 Dec 2026
    const lane = new MellowService(openDb(":memory:"), { now: () => clock });
    const a = lane.createTask({ title: "Ship build" });
    const b = lane.createTask({ title: "Fix sheet" });
    const c = lane.createTask({ title: "Write notes" });
    expect(lane.weekKey()).toBe("2026-12-07");
    const before = lane.planTasks([a.id, b.id]);
    expect(before).toEqual({ [a.id]: null, [b.id]: null });
    expect(lane.counts().this_week).toBe(2);
    lane.moveTask(b.id, "done_week");
    let plan = lane.getPlan();
    expect(plan.tasks.map((t) => t.id)).toEqual([a.id, b.id]); // done stays, to show progress
    expect(plan.candidates.map((t) => t.id)).toEqual([c.id]);
    expect(lane.counts().this_week).toBe(1);
    // Next week: the unfinished one carries over, the done one drops off.
    clock = new Date(2026, 11, 15, 10);
    plan = lane.getPlan();
    expect(plan.tasks.map((t) => [t.id, t.carried])).toEqual([[a.id, true]]);
    lane.planTasks([a.id]);
    expect(lane.getPlan().tasks[0]!.carried).toBe(false);
    lane.planTasks([a.id], null);
    expect(lane.plannedIds()).toEqual([]);
    expect(() => lane.planTasks([a.id], "next week")).toThrow();
  });
});

describe("rename to Mellow", () => {
  test("first start copies the Lane database (WAL included) and leaves the old one as a backup", async () => {
    const { mkdtempSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { adoptLegacyDb } = await import("./db.ts");
    const dir = mkdtempSync(join(tmpdir(), "mellow-adopt-"));
    const legacy = join(dir, "Lane", "lane.db");
    const fresh = join(dir, "Mellow", "mellow.db");
    const old = new MellowService(openDb(legacy));
    old.createProject({ key: "APP", name: "App" });
    old.createTask({ title: "Carried over", project: "APP" });
    // Still open, so the task may only be in the WAL: the copy must include it.
    expect(adoptLegacyDb(fresh, legacy)).toBe(true);
    const copy = new MellowService(openDb(fresh));
    expect(copy.listTasks({}).map((t) => t.title)).toEqual(["Carried over"]);
    expect(existsSync(legacy)).toBe(true);
    // Never overwrites an existing Mellow database.
    expect(adoptLegacyDb(fresh, legacy)).toBe(false);
  });
});
