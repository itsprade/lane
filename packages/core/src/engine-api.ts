// Contract between the app (UI + Rust shell) and the engine (`mellow-mcp engine`).
// Type-only: safe to import from the browser bundle.
//
// Transport: JSON lines on the engine's stdin/stdout.
//   request  {"id":1,"method":"listTasks","params":[{"lane":"in_progress"}]}
//   response {"id":1,"result":...} | {"id":1,"error":{"message":"…","code":"invalid|not_found|conflict|forbidden|internal"}}
//   event    {"event":"ready","data":{"db":"…"}} | {"event":"db-changed"} | {"event":"sync","data":SyncState}
//
// Rust shell: Tauri command `engine_call(method: String, params: Vec<Value>) -> Result<Value, EngineError>`
// and re-emits engine events to the webview as Tauri events with the same names
// ("db-changed", "sync", "engine-ready").
//
// Methods = the MellowService methods listed in packages/mcp/src/engine.ts (SERVICE_METHODS)
// plus the EngineExtras below.
import type { AgentName, Bucket, Lane, Priority, ProposalKind } from "./enums.ts";
import type { Proposal } from "./types.ts";

export type SyncSource = "github" | "local_repos" | "agent" | "slack" | "meetings";
export type SyncSourceStatus = {
  source: SyncSource;
  label: string;
  state: "next" | "reading" | "done" | "skipped" | "error";
  detail: string | null;
  /** Plain-words notes that stay on the row whatever its state ("Using Codex: Claude Code isn't signed in"). */
  notes?: string[];
};
export type SyncFound = {
  proposal_id: number | null;
  task_id: string | null;
  title: string;
  from: "github" | "git" | "claude-code" | "codex" | "slack" | "meeting";
  bucket: Bucket;
  kind?: ProposalKind;
  /** The lane a new task starts in, or the lane a change moves the task to. */
  lane?: Lane | null;
  priority?: Priority | null;
  tags?: string[];
};

/** What a Get updates run found, from a proposal. */
export function foundFromProposal(p: Proposal, from: SyncFound["from"], title?: string): SyncFound {
  const lane = p.new_task ? (p.new_task.lane ?? null) : ((p.changes?.lane?.to as Lane | undefined) ?? null);
  const priority = p.new_task ? p.new_task.priority : ((p.changes?.priority?.to as Priority | undefined) ?? null);
  return {
    proposal_id: p.id,
    task_id: p.task_id,
    title: title ?? p.new_task?.title ?? p.task_title ?? p.question ?? p.reason,
    from,
    bucket: p.bucket,
    kind: p.kind,
    lane,
    priority,
    tags: p.new_task?.tags ?? [],
  };
}

/**
 * One plain line for the end of a run: "7 suggestions: 3 waiting on you, 2 finished, 2 new".
 * Counts only proposals (and, when `open` is given, only ones still waiting in the inbox).
 * Each suggestion lands in one group: finished, then waiting on you (a question, a review asked of you,
 * or urgent), then new tasks, then updates to tasks you have.
 */
export function summarizeFound(found: SyncFound[], open?: ReadonlySet<number>): { total: number; line: string } {
  const seen = new Set<number>();
  const n = { waiting: 0, finished: 0, fresh: 0, updates: 0 };
  for (const f of found) {
    if (f.proposal_id == null || seen.has(f.proposal_id) || (open && !open.has(f.proposal_id))) continue;
    seen.add(f.proposal_id);
    if (f.lane === "done_week" || f.lane === "done") n.finished++;
    else if (f.kind === "question" || f.tags?.includes("review") || f.priority === "urgent") n.waiting++;
    else if (f.kind === "new_task" || (!f.kind && !f.task_id)) n.fresh++;
    else n.updates++;
  }
  const total = seen.size;
  if (!total) return { total, line: "" };
  const parts = [
    n.waiting && `${n.waiting} waiting on you`,
    n.finished && `${n.finished} finished`,
    n.fresh && `${n.fresh} new`,
    n.updates && `${n.updates} ${n.updates === 1 ? "update" : "updates"}`,
  ].filter(Boolean) as string[];
  const head = `${total} ${total === 1 ? "suggestion" : "suggestions"}`;
  return { total, line: parts.length > 1 ? `${head}: ${parts.join(", ")}` : `${head}: ${parts[0]}` };
}

/** Kinds of the agent's own connectors (MCP servers) that matter to Get updates. */
export type ConnectorKind = "slack" | "meetings" | "calendar" | "issues";
/** What the agent can read through its own MCP servers. `checked` is false when Mellow couldn't tell. */
export type AgentConnectors = { agent: AgentName; checked: boolean; servers: { name: string; ok: boolean; kinds: ConnectorKind[] }[]; has: Record<ConnectorKind, boolean> };
export type EnrichJob = { task_id: string; agent: AgentName; started_at: string };

export type SyncState = {
  running: boolean;
  deep: boolean;
  started_at: string | null;
  finished_at: string | null;
  /** 0..1 */
  progress: number;
  sources: SyncSourceStatus[];
  found: SyncFound[];
  /** Tail of the headless agent's stdout (last ~200 lines). */
  log: string[];
  error: string | null;
  /** Something only the user can fix before the agent can run (shown as one clear step, not an error). */
  action: { kind: "sign_in" | "connect" | "install"; agent: AgentName } | null;
};

export type EnvInfo = {
  claude: string | null; // absolute path or null if not on PATH
  codex: string | null;
  gh: string | null;
  gh_user: string | null; // null when not authenticated
  git: string | null;
  mellow_mcp_path: string; // what agents should launch
  mcp_installed: { "claude-code": boolean; codex: boolean };
  /** Whether the agent CLI is signed in to its account; null when the CLI isn't installed or can't tell. */
  signed_in: { "claude-code": boolean | null; codex: boolean | null };
  db_path: string;
};

/** What signIn can open a login for. */
export type SignInTarget = "claude-code" | "codex" | "github";

export type RepoCandidate = { path: string; name: string; github: string | null; suggested_key: string; already_added: boolean };

export type PromptInfo = { name: string; title: string; description: string; args: { name: string; required: boolean; default?: string }[] };

export type HandoffResult = { session_id: number; prompt: string; script_path: string; command: string; /** Carried on the agent's last session on this task instead of starting a new one. */ resumed?: boolean; /** Opened in the Claude app. */ in_app?: boolean; /** The prompt is on the clipboard to paste. */ copied?: boolean };
/** "app": opened in the Claude app with the answer copied to paste (the app can't take a message from Mellow). */
export type Continuation = { continued: "terminal" | "app" | "background" | null; agent?: AgentName };

export interface EngineExtras {
  env(): Promise<EnvInfo>;
  scanRepos(dirs?: string[]): Promise<RepoCandidate[]>;
  startSync(opts?: { deep?: boolean }): SyncState;
  cancelSync(): SyncState;
  /** Run the user's agent in the background to add links, context and subtasks to one task. */
  enrichTask(taskId: string): Promise<EnrichJob[]>;
  /** Tasks being enriched right now. */
  enrichState(): EnrichJob[];
  syncState(): SyncState;
  listPrompts(): PromptInfo[];
  renderPrompt(name: string, values?: Record<string, string>): string;
  /** work_on_task filled for this task / subtask. */
  handoffPrompt(taskId: string, subtaskId?: number | null): string;
  /** Your full name from this Mac's account (`id -F`), for the greeting before you set one. */
  macUserName(): Promise<string | null>;
  /** Signed-in GitHub user and their orgs, for Settings → GitHub accounts. Also stores the login. */
  githubAccounts(): Promise<{ login: string | null; orgs: string[] }>;
  /** Where a hand-off starts: the project's folder, else Mellow's agent home (~/Mellow). */
  handoffFolder(taskId: string): { path: string; from: "project" | "home" };
  /** Writes a .command script (cd repo && <agent> '<prompt>'), runs the terminal template, records a session. */
  launchHandoff(taskId: string, agent: AgentName, subtaskId?: number | null): Promise<HandoffResult>;
  /**
   * After an answer: carries on the agent session that asked, in the same conversation. A hand-off reopens
   * in Terminal, a background run resumes in the background. `continued: null` when Mellow can't reach it.
   */
  continueAfterAnswer(questionId: number): Promise<Continuation>;
  /** Reopens an agent session in Terminal (exact conversation when Mellow knows its id, else the agent's picker). */
  openSession(sessionId: number): Promise<{ exact: boolean }>;
  /** Shell commands shown in Settings → MCP. */
  mcpCommands(): { path: string; claude: string; codex_toml: string };
  /** Runs `claude mcp add …` or appends to ~/.codex/config.toml. */
  installMcp(agent: AgentName): Promise<{ ok: boolean; output: string }>;
  /** The agent's own MCP servers (`claude mcp list` / ~/.codex/config.toml), sorted into Slack, meetings, calendar and issues. */
  agentConnectors(agent: AgentName): Promise<AgentConnectors>;
  /** Opens the CLI's own sign-in (browser login) in a Terminal window. Poll env() for the result. */
  signIn(target: SignInTarget): Promise<void>;
}

export const IDLE_SYNC: SyncState = { running: false, deep: false, started_at: null, finished_at: null, progress: 0, sources: [], found: [], log: [], error: null, action: null };
