#!/usr/bin/env bun
// Dev/test helper: writes what the app engine can't (proposals, an agent session, MCP call log,
// a few backdated lane events for the Week view) straight through MellowService. Uses MELLOW_DB.
// Run by the Vite bridge (POST /__dev/seed-extras) and by the e2e tests. Idempotent-ish: duplicates are skipped.
import { MellowService, openDb, schema } from "@mellow/core";

const lane = new MellowService(openDb(process.env.MELLOW_DB));
const byTitle = (title: string) => lane.listTasks({ include_done: true }).find((t) => t.title === title);
const out: string[] = [];
const attempt = (label: string, fn: () => unknown) => {
  try {
    fn();
    out.push(`ok   ${label}`);
  } catch (e) {
    out.push(`skip ${label}: ${(e as Error).message}`);
  }
};

const mode = process.argv[2] ?? "demo";

if (mode === "proposals-only") {
  // e2e: approvable change proposals on the first two tasks (optionally of project argv[3]).
  const tasks = lane.listTasks(process.argv[3] ? { project: process.argv[3] } : {});
  for (const t of tasks.slice(0, 2)) {
    attempt(`propose ${t.id}`, () =>
      lane.proposeChange(t.id, { changes: { priority: t.priority === "urgent" ? "low" : "urgent" }, reason: "e2e: bump priority", source: { title: "e2e" }, confidence: "high" }, "claude-code"),
    );
  }
} else if (mode === "new-task") {
  // e2e: one suggested task (argv[4]) in a project name (argv[3]) that may not exist yet.
  attempt("new task", () =>
    lane.proposeTask({ title: process.argv[4]!, project: process.argv[3] || undefined, priority: "medium", reason: "e2e: from standup", source: { title: "Standup" }, confidence: "high" }, "claude-code"),
  );
} else {
  const tray = byTitle("Add menu bar popover with quick add");
  const crash = byTitle("Fix crash when the database is locked on wake");
  const dmg = byTitle("Ship signed DMG via GitHub Actions");
  const hero = byTitle("Redesign pricing page hero");
  const lighthouse = byTitle("Audit Lighthouse scores");

  if (dmg)
    attempt("dmg → done_week (PR merged)", () =>
      lane.proposeChange(dmg.id, { changes: { lane: "done_week", waiting_on: null }, reason: "PR #138 merged", source: { url: "https://github.com/acme/mac-app/pull/138", title: "PR #138" }, confidence: "high" }, "github"),
    );
  if (crash)
    attempt("crash → waiting on Maya", () =>
      lane.proposeChange(crash.id, { changes: { lane: "waiting", waiting_on: "Maya" }, reason: "Review requested from Maya on #151", source: { url: "https://github.com/acme/mac-app/pull/151", title: "PR #151" }, confidence: "high" }, "github"),
    );
  if (lighthouse)
    attempt("lighthouse priority", () =>
      lane.proposeChange(lighthouse.id, { changes: { priority: "medium" }, reason: "Mentioned as a launch blocker in standup", source: { url: "https://meet.google.com/abc-defg-hij", title: "Standup 8 Dec", kind: "meeting" }, confidence: "medium" }, "claude-code"),
    );
  attempt("new task from branch", () =>
    lane.proposeTask(
      { title: "Add dark mode tokens to the website", project: "WEB", priority: "medium", lane: "in_progress", links: [{ kind: "pr", url: "https://github.com/acme/web/pull/91", title: "Dark mode tokens", state: "open" }], reason: "Branch feat/dark-tokens has 4 commits and an open PR", source: { url: "https://github.com/acme/web/pull/91", title: "PR #91" }, confidence: "high" },
      "git",
    ),
  );
  attempt("new task, unknown project", () =>
    lane.proposeTask(
      { title: "Document the MCP tools in docs/MCP.md", project: "DOCS", priority: "low", reason: "Maya asked in #lane-dev", source: { url: "https://acme.slack.com/archives/C02/p1733660000", title: "#lane-dev", kind: "slack" }, confidence: "medium" },
      "claude-code",
    ),
  );
  if (hero)
    attempt("question", () => lane.askQuestion(hero.id, { question: "Use the new illustration or the product screenshot in the hero?", options: ["Illustration", "Screenshot"] }, "claude-code"));

  if (tray && !tray.agent) {
    attempt("agent session", () => {
      const full = lane.getTask(tray.id);
      const sub = full.subtasks.find((s) => !s.done);
      lane.startSession(tray.id, { agent: "claude-code", branch: "feat/tray-popover", subtask_id: sub?.id ?? null });
    });
  }
  for (const [tool, client, task] of [
    ["get_guide", "claude-code", null],
    ["get_task", "claude-code", tray?.id ?? null],
    ["set_subtasks", "claude-code", tray?.id ?? null],
    ["list_tasks", "codex", null],
    ["propose_change", "claude-code", crash?.id ?? null],
  ] as const) {
    lane.logCall({ tool, client, task_id: task, ok: true, ms: 4 + Math.round(Math.random() * 30) });
  }
  out.push("ok   mcp call log");

  // Backdated lane history so the Week view has shape (Mon..today).
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const at = (d: number, h = 10) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + d, h).toISOString();
  const ev = (id: string | undefined, kind: "lane" | "pr_state", value: string, day: number) => {
    if (!id) return;
    const d = new Date(at(day));
    if (d > now) return;
    lane.db.insert(schema.taskEvents).values({ task_id: id, kind, value, at: d.toISOString() }).run();
  };
  const already = lane.db.select().from(schema.taskEvents).all().some((e) => e.at === at(0, 10));
  if (!already) {
    ev(tray?.id, "lane", "in_progress", 0);
    ev(crash?.id, "lane", "in_progress", 1);
    ev(dmg?.id, "lane", "in_progress", 0);
    ev(dmg?.id, "lane", "waiting", 2);
    ev(hero?.id, "lane", "in_progress", 1);
    const settings = byTitle("Migrate settings to SQLite");
    ev(settings?.id, "lane", "in_progress", 0);
    ev(settings?.id, "pr_state", "merged", 1);
    ev(settings?.id, "lane", "done_week", 1);
    out.push("ok   week history");
  }
}

console.log(out.join("\n"));
process.exit(0);
