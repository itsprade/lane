// View types shared by the engine, the MCP server and the UI.
// Type-only module: safe to import from the browser bundle.
import type { Bucket, Confidence, ContextKind, Lane, LinkKind, PrState, Priority, ProposalKind, SubtaskOwner, TrustKey, TrustLevel } from "./enums.ts";
import type { ContextRow, FieldChange, LinkRow, McpCallRow, NewTaskDraft, NextAction, ProjectRow, SessionRow, SourceRef, SubtaskRow } from "./schema.ts";

export type * from "./enums.ts";
export type { ContextRow, FieldChange, LinkRow, McpCallRow, NewTaskDraft, NextAction, ProjectRow, SessionRow, SourceRef, SubtaskRow };

export type Project = ProjectRow & { open_count: number };

export type AgentWorking = { session_id: number; agent: string; subtask: string | null; last_call_at: string; branch: string | null };

export type PrSummary = { url: string; title: string; state: PrState | null; number: number | null; repo: string | null };

export type TaskSummary = {
  id: string;
  title: string;
  /** First project (kept for older code). */
  project: string | null;
  project_color: string | null;
  /** All projects, like tags. */
  projects: { key: string; color: string | null }[];
  lane: Lane;
  priority: Priority;
  tags: string[];
  subtasks_total: number;
  subtasks_done: number;
  pr: PrSummary | null;
  waiting_on: string | null;
  next_action: NextAction | null;
  agent: AgentWorking | null;
  open_proposals: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  lane_changed_at: string;
};

export type Task = TaskSummary & {
  goal: string | null;
  done_when: string | null;
  description: string | null;
  blocked_by: string[];
  created_by: string;
  subtasks: SubtaskRow[];
  links: LinkRow[];
  context: ContextRow[];
  sessions: SessionRow[];
  proposals: Proposal[];
};

export type Proposal = {
  id: number;
  kind: ProposalKind;
  task_id: string | null;
  task_title: string | null;
  new_task: NewTaskDraft | null;
  changes: Record<string, FieldChange> | null;
  question: string | null;
  options: string[] | null;
  reason: string;
  source: SourceRef | null;
  confidence: Confidence;
  bucket: Bucket;
  safe: boolean;
  status: "open" | "applied" | "skipped";
  created_by: string;
  created_at: string;
};

export type InboxItem =
  | { type: "proposal"; key: string; bucket: Bucket; proposal: Proposal }
  | { type: "task"; key: string; bucket: Bucket; task: TaskSummary; reason: string };

export type Inbox = { buckets: { bucket: Bucket; items: InboxItem[] }[]; total: number };

export type ApplyResult = { applied: number[]; undo_ids: number[]; errors: { id: number; error: string }[] };

export type Settings = {
  trust: Record<TrustKey, TrustLevel>;
  agent_direct_writes: boolean;
  default_agent: "claude-code" | "codex";
  /** Where hand-offs open. "claude-app": Claude Code opens in the Claude app (Codex still uses Terminal). */
  terminal: "terminal" | "iterm" | "ghostty" | "claude-app" | "custom";
  terminal_template: string;
  sources: { local_repos: boolean; github: boolean; slack: boolean; meetings: boolean };
  deep_sync: boolean;
  last_sync_at: string | null;
  sync_schedule: { on_wake: boolean; at: string | null };
  onboarded: boolean;
  scan_dirs: string[];
  /** Mellow's own folder where agents start when a task has no code folder ("~/Mellow"). */
  agent_home: string;
  /** Your GitHub username, learned on sync. Your own repos are always in. */
  github_login: string | null;
  /** Other GitHub owners (orgs or people) Mellow may pull from. Everything else is ignored. */
  github_owners: string[];
  /** Also count review requests sent to a team you're on (off: only requests to you by name). */
  github_team_reviews: boolean;
  /** What Mellow calls you ("Good morning, Pradeep"). Null: your Mac account's name. */
  user_name: string | null;
  /** What you work on and what matters right now, in your words. Agents use it to pick and word tasks. */
  about_me: string | null;
};

export type WeekRow = {
  task: TaskSummary;
  /** One entry per day Mon..Sun: segment kinds active that day. */
  days: ("in_progress" | "waiting" | "agent" | "merged" | "done")[][];
};

export type SearchHit = TaskSummary & { matched: "id" | "title" | "link" | "context" | "description"; snippet: string | null };

export type ToolInfo = { name: string; kind: "read" | "write" | "propose" | "session" | "direct" };

export type { ContextKind, LinkKind, SubtaskOwner };

export type * from "./engine-api.ts";
