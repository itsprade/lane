import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type {
  Bucket,
  Confidence,
  ContextKind,
  Lane,
  LinkKind,
  NextActionOwner,
  PrState,
  Priority,
  ProposalKind,
  ProposalStatus,
  SubtaskOwner,
} from "./enums.ts";

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;
const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();

export type NextAction = { owner: NextActionOwner; who?: string | null; what: string; bucket: Bucket; set_by?: string; at?: string };
export type SourceRef = { url?: string | null; title?: string | null; kind?: string | null };
export type FieldChange = { from: unknown; to: unknown };
export type NewTaskDraft = {
  title: string;
  /** First of `projects` (kept for older drafts and clients). */
  project: string | null;
  /** Project keys or new names; new names are created on approve. */
  projects?: string[];
  priority: Priority;
  goal?: string | null;
  done_when?: string | null;
  lane?: Lane;
  waiting_on?: string | null;
  tags?: string[];
  links?: { kind: LinkKind; url: string; title: string; state?: PrState | null }[];
  subtasks?: { title: string; owner?: SubtaskOwner }[];
};

export const projects = sqliteTable("projects", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  repo_path: text("repo_path"),
  github: text("github"),
  color: text("color").notNull().default("#B48CF2"),
  default_priority: text("default_priority").$type<Priority>().notNull().default("medium"),
  next_number: integer("next_number").notNull().default(1),
  created_at: text("created_at").notNull().default(now),
});

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    project: text("project").references(() => projects.key, { onUpdate: "cascade", onDelete: "set null" }),
    title: text("title").notNull(),
    goal: text("goal"),
    done_when: text("done_when"),
    description: text("description"),
    lane: text("lane").$type<Lane>().notNull().default("backlog"),
    priority: text("priority").$type<Priority>().notNull().default("none"),
    tags: json<string[]>("tags").notNull().default(sql`'[]'`),
    /** Every project the task belongs to (keys), like tags. `project` mirrors the first one. */
    projects: json<string[]>("projects").notNull().default(sql`'[]'`),
    next_action: json<NextAction | null>("next_action"),
    waiting_on: text("waiting_on"),
    blocked_by: json<string[]>("blocked_by").notNull().default(sql`'[]'`),
    sort_order: integer("sort_order").notNull().default(0),
    created_by: text("created_by").notNull().default("me"),
    created_at: text("created_at").notNull().default(now),
    updated_at: text("updated_at").notNull().default(now),
    lane_changed_at: text("lane_changed_at").notNull().default(now),
  },
  (t) => [index("tasks_lane_idx").on(t.lane), index("tasks_project_idx").on(t.project)],
);

export const subtasks = sqliteTable(
  "subtasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    task_id: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    parent_id: integer("parent_id"),
    title: text("title").notNull(),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    owner: text("owner").$type<SubtaskOwner>().notNull().default("me"),
    notes: text("notes"),
    commit: text("commit"),
    blocks: text("blocks"),
    order: integer("order").notNull().default(0),
    created_by: text("created_by").notNull().default("me"),
    created_at: text("created_at").notNull().default(now),
    updated_at: text("updated_at").notNull().default(now),
  },
  (t) => [index("subtasks_task_idx").on(t.task_id)],
);

export const links = sqliteTable(
  "links",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    task_id: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: text("kind").$type<LinkKind>().notNull(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    state: text("state").$type<PrState>(),
    source: text("source"),
    created_by: text("created_by").notNull().default("me"),
    created_at: text("created_at").notNull().default(now),
    updated_at: text("updated_at").notNull().default(now),
  },
  (t) => [uniqueIndex("links_task_url_uq").on(t.task_id, t.url), index("links_url_idx").on(t.url)],
);

export const context = sqliteTable(
  "context",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    task_id: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    subtask_id: integer("subtask_id"),
    kind: text("kind").$type<ContextKind>().notNull(),
    body: text("body").notNull(),
    source: json<SourceRef | null>("source"),
    author: text("author").notNull(),
    ask_agent: integer("ask_agent", { mode: "boolean" }).notNull().default(false),
    at: text("at").notNull().default(now),
  },
  (t) => [index("context_task_idx").on(t.task_id)],
);

export const proposals = sqliteTable(
  "proposals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind").$type<ProposalKind>().notNull(),
    task_id: text("task_id").references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    new_task: json<NewTaskDraft | null>("new_task"),
    changes: json<Record<string, FieldChange> | null>("changes"),
    question: text("question"),
    options: json<string[] | null>("options"),
    answer: text("answer"),
    reason: text("reason").notNull(),
    source: json<SourceRef | null>("source"),
    confidence: text("confidence").$type<Confidence>().notNull().default("medium"),
    bucket: text("bucket").$type<Bucket>().notNull(),
    safe: integer("safe", { mode: "boolean" }).notNull().default(false),
    status: text("status").$type<ProposalStatus>().notNull().default("open"),
    /** Skipped by the user (not just superseded): never re-proposed. */
    dismissed: integer("dismissed", { mode: "boolean" }).notNull().default(false),
    created_by: text("created_by").notNull(),
    created_at: text("created_at").notNull().default(now),
    applied_at: text("applied_at"),
    result_task_id: text("result_task_id"),
  },
  (t) => [index("proposals_status_idx").on(t.status)],
);

/**
 * What the user plans to do each week ("This week"). One row per task; app-only, not part of the
 * MCP task model. `week` is the local date (YYYY-MM-DD) of that week's Monday.
 */
export const weekPlan = sqliteTable(
  "week_plan",
  {
    task_id: text("task_id")
      .primaryKey()
      .references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    week: text("week").notNull(),
    added_at: text("added_at").notNull().default(now),
  },
  (t) => [index("week_plan_week_idx").on(t.week)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    task_id: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    agent: text("agent").notNull(),
    session_ref: text("session_ref"),
    branch: text("branch"),
    subtask_id: integer("subtask_id"),
    started_at: text("started_at").notNull().default(now),
    ended_at: text("ended_at"),
    summary: text("summary"),
    last_call_at: text("last_call_at").notNull().default(now),
    confirmed: integer("confirmed", { mode: "boolean" }).notNull().default(false),
    /** Folder the agent ran in; resuming must start there. */
    cwd: text("cwd"),
    /** "handoff" (a Terminal the user watches) or "enrich" (Mellow ran it in the background). */
    kind: text("kind").$type<"handoff" | "enrich">().notNull().default("handoff"),
  },
  (t) => [index("sessions_task_idx").on(t.task_id)],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: json<unknown>("value"),
});

export const undoLog = sqliteTable("undo_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proposal_id: integer("proposal_id").notNull(),
  inverse: json<UndoOp[]>("inverse").notNull(),
  created_at: text("created_at").notNull().default(now),
  undone_at: text("undone_at"),
});

export type UndoOp =
  | { op: "set_task"; id: string; fields: Record<string, unknown> }
  | { op: "delete_task"; id: string }
  | { op: "reopen_proposal"; id: number };

/** Timeline for the Week view: lane moves, PR state changes. Sessions come from `sessions`. */
export const taskEvents = sqliteTable(
  "task_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    task_id: text("task_id").notNull().references(() => tasks.id, { onDelete: "cascade", onUpdate: "cascade" }),
    kind: text("kind").$type<"lane" | "pr_state">().notNull(),
    value: text("value").notNull(),
    at: text("at").notNull().default(now),
  },
  (t) => [index("task_events_task_idx").on(t.task_id, t.at)],
);

export const mcpCalls = sqliteTable(
  "mcp_calls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: text("at").notNull().default(now),
    tool: text("tool").notNull(),
    client: text("client"),
    task_id: text("task_id"),
    ok: integer("ok", { mode: "boolean" }).notNull(),
    error: text("error"),
    ms: integer("ms"),
  },
  (t) => [index("mcp_calls_at_idx").on(t.at)],
);

export type ProjectRow = typeof projects.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type SubtaskRow = typeof subtasks.$inferSelect;
export type LinkRow = typeof links.$inferSelect;
export type ContextRow = typeof context.$inferSelect;
export type ProposalRow = typeof proposals.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type McpCallRow = typeof mcpCalls.$inferSelect;
