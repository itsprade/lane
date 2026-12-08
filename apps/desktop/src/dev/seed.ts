// "Seed demo data" (Settings → Developer). Everything the engine allows goes through call();
// proposals, an agent session and MCP call logs need the dev bridge (/__dev/seed-extras), since
// the engine doesn't expose propose_* / start_session to the app.
import type { Lane, Priority, Project, Task, TaskSummary } from "@mellow/core/types";
import { call, isTauri } from "../lib/engine";

type DemoTask = {
  project: string;
  title: string;
  lane: Lane;
  priority: Priority;
  goal?: string;
  done_when?: string;
  waiting_on?: string;
  tags?: string[];
  links?: { kind: "pr" | "slack" | "meeting" | "doc"; url: string; title: string; state?: "draft" | "open" | "changes" | "approved" | "merged" | "closed" }[];
  subtasks?: { title: string; owner?: "me" | "agent"; done?: boolean }[];
  context?: { kind: "finding" | "decision" | "left_off" | "comment"; body: string; author?: string }[];
  next_action?: { owner: "me" | "agent" | "person"; who?: string; what: string };
};

export const DEMO_PROJECTS = [
  { key: "APP", name: "Mac app", repo_path: "~/code/lane-app", github: "acme/mac-app" },
  { key: "WEB", name: "Website", repo_path: "~/code/web", github: "acme/web" },
];

const gh = (repo: string, n: number) => `https://github.com/acme/${repo}/pull/${n}`;

export const DEMO_TASKS: DemoTask[] = [
  {
    project: "APP",
    title: "Add menu bar popover with quick add",
    lane: "in_progress",
    priority: "high",
    goal: "Capture a task or PR from anywhere without opening the main window.",
    done_when: "Popover opens from the tray, pasting a PR URL attaches it, and the In progress list is live.",
    tags: ["tray", "ux"],
    links: [{ kind: "pr", url: gh("mac-app", 142), title: "Tray popover + quick add", state: "open" }],
    subtasks: [
      { title: "Tray icon with badge", done: true },
      { title: "Popover window 400×600", done: true },
      { title: "Quick-add field attaches pasted PRs", owner: "agent" },
      { title: "In progress / Waiting lists" },
    ],
    context: [
      { kind: "finding", body: "Tray window must be created hidden and shown on click, or macOS steals focus from the frontmost app.", author: "claude-code" },
      { kind: "left_off", body: "Last commit 3f2a9c1 wires the badge. Quick-add parses PR URLs but doesn't attach yet. Next: call addLink after createTask.", author: "claude-code" },
    ],
  },
  {
    project: "APP",
    title: "Fix crash when the database is locked on wake",
    lane: "in_progress",
    priority: "urgent",
    goal: "No crash when another process holds the write lock after sleep.",
    done_when: "busy_timeout honoured; repro script passes 50 times.",
    links: [{ kind: "pr", url: gh("mac-app", 151), title: "Retry on SQLITE_BUSY", state: "changes" }],
    subtasks: [{ title: "Write a repro script", done: true }, { title: "Retry with backoff in the engine" }],
    context: [{ kind: "comment", body: "Maya: please add a test for the wake path before merging." }],
  },
  {
    project: "APP",
    title: "Ship signed DMG via GitHub Actions",
    lane: "waiting",
    priority: "high",
    waiting_on: "Maya",
    links: [{ kind: "pr", url: gh("mac-app", 138), title: "Release workflow", state: "open" }],
    subtasks: [{ title: "Notarise in CI", done: true }, { title: "Upload to GitHub Releases", done: true }, { title: "Homebrew cask bump" }],
  },
  { project: "APP", title: "Command palette (⌘K)", lane: "backlog", priority: "medium", tags: ["ux"] },
  {
    project: "APP",
    title: "Migrate settings to SQLite",
    lane: "done_week",
    priority: "medium",
    links: [{ kind: "pr", url: gh("mac-app", 120), title: "Settings table", state: "merged" }],
  },
  {
    project: "APP",
    title: "Investigate flaky e2e test on CI",
    lane: "backlog",
    priority: "none",
    next_action: { owner: "person", who: "Arjun", what: "Share the failing CI logs" },
  },
  {
    project: "WEB",
    title: "Redesign pricing page hero",
    lane: "in_progress",
    priority: "high",
    goal: "Make the free tier obvious above the fold.",
    links: [
      { kind: "pr", url: gh("web", 88), title: "Pricing hero v2", state: "draft" },
      { kind: "slack", url: "https://acme.slack.com/archives/C01/p1733650000", title: "#design thread" },
    ],
    subtasks: [{ title: "New copy from Priya", done: true }, { title: "Responsive layout" }, { title: "Screenshot tests", owner: "agent" }],
    context: [{ kind: "decision", body: "Keep annual toggle; default to monthly." }],
  },
  {
    project: "WEB",
    title: "Update OG images for launch",
    lane: "waiting",
    priority: "medium",
    waiting_on: "Design review",
    links: [{ kind: "meeting", url: "https://meet.google.com/abc-defg-hij", title: "Launch sync 5 Dec" }],
  },
  { project: "WEB", title: "Audit Lighthouse scores", lane: "backlog", priority: "low" },
  {
    project: "WEB",
    title: "Write launch blog post",
    lane: "backlog",
    priority: "high",
    goal: "Announce Mellow 0.1 with a 90-second GIF.",
    done_when: "Draft in Notion reviewed by Maya.",
    subtasks: [{ title: "Outline", owner: "agent" }, { title: "Record GIF" }],
    next_action: { owner: "agent", what: "Draft the outline from the README" },
  },
  {
    project: "WEB",
    title: "Set up Vercel preview deploys",
    lane: "done",
    priority: "medium",
    links: [{ kind: "pr", url: gh("web", 70), title: "Preview deploys", state: "merged" }],
  },
];

export async function seedDemoData(log: (m: string) => void = () => {}) {
  const existing = await call<Project[]>("listProjects");
  for (const p of DEMO_PROJECTS) {
    if (existing.some((x) => x.key === p.key)) log(`project ${p.key} exists`);
    else {
      await call("createProject", p);
      log(`project ${p.key} created`);
    }
  }
  const tasks = await call<TaskSummary[]>("listTasks", { include_done: true });
  for (const d of DEMO_TASKS) {
    if (tasks.some((t) => t.title === d.title)) {
      log(`skip "${d.title}"`);
      continue;
    }
    const t = await call<Task>("createTask", {
      title: d.title,
      project: d.project,
      lane: d.lane,
      priority: d.priority,
      goal: d.goal ?? null,
      done_when: d.done_when ?? null,
      waiting_on: d.waiting_on ?? null,
      tags: d.tags ?? [],
      links: d.links ?? [],
      subtasks: (d.subtasks ?? []).map((s) => ({ title: s.title, owner: s.owner ?? "me" })),
      ...(d.next_action ? { next_action: d.next_action } : {}),
    });
    const done = d.subtasks?.map((s, i) => (s.done ? t.subtasks[i]?.id : null)).filter((x): x is number => !!x) ?? [];
    for (const id of done) await call("updateSubtask", id, { done: true });
    for (const c of d.context ?? []) await call("addContext", t.id, { kind: c.kind, body: c.body }, c.author ?? "me");
    log(`${t.id} ${d.title}`);
  }
  if (!isTauri) {
    const r = await fetch("/__dev/seed-extras", { method: "POST" });
    const body = (await r.json()) as { ok: boolean; output: string };
    log(body.output.trim());
    if (!body.ok) throw new Error("seed-extras failed");
  } else {
    log("proposals / agent session skipped: they need the dev server (bun run dev:web)");
  }
}
