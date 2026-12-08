// TanStack Query over call(). Every query refetches on "db-changed" (see main.tsx),
// except those marked meta.static (environment probes).
import { pushUndo } from "./undo";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AgentConnectors,
  AgentName,
  ApplyResult,
  EnrichJob,
  EnvInfo,
  Inbox,
  Lane,
  McpCallRow,
  Project,
  PromptInfo,
  RepoCandidate,
  Settings,
  SubtaskRow,
  SyncState,
  Task,
  TaskSummary,
} from "@mellow/core/types";
import { call } from "./engine";
import { toastError } from "./toast";

export type ListFilter = { lane?: Lane | Lane[]; project?: string; include_done?: boolean };
export type Counts = { lanes: Record<Lane, number>; inbox: number; inbox_attention: number; all: number; this_week: number };
export type TaskPatch = Partial<Pick<Task, "title" | "goal" | "done_when" | "description" | "lane" | "priority" | "project" | "tags" | "waiting_on" | "blocked_by">> & { projects?: string[] };
export type SubtaskPatch = Partial<Pick<SubtaskRow, "title" | "done" | "owner" | "notes" | "commit" | "blocks" | "parent_id" | "order">>;

export const qk = {
  tasks: (f: ListFilter = {}) => ["tasks", f] as const,
  task: (id: string) => ["task", id] as const,
  counts: ["counts"] as const,
  projects: ["projects"] as const,
  inbox: ["inbox"] as const,
  settings: ["settings"] as const,
  sync: ["sync"] as const,
  clients: ["recentClients"] as const,
  calls: ["recentCalls"] as const,
  env: ["env"] as const,
  mcpCommands: ["mcpCommands"] as const,
  prompts: ["prompts"] as const,
  handoffPrompt: (id: string, sub: number | null) => ["handoffPrompt", id, sub] as const,
  handoffFolder: (id: string) => ["handoffFolder", id] as const,
  search: (q: string) => ["search", q] as const,
};

const staticMeta = { meta: { static: true }, staleTime: Infinity, retry: false } as const;

export const useTasks = (f: ListFilter = {}) => useQuery({ queryKey: qk.tasks(f), queryFn: () => call<TaskSummary[]>("listTasks", f) });
export const useTask = (id: string | null) =>
  useQuery({ queryKey: qk.task(id ?? ""), queryFn: () => call<Task>("getTask", id), enabled: !!id, retry: false });
export const useCounts = () => useQuery({ queryKey: qk.counts, queryFn: () => call<Counts>("counts") });
export const useProjects = () => useQuery({ queryKey: qk.projects, queryFn: () => call<Project[]>("listProjects") });
export const useInbox = () => useQuery({ queryKey: qk.inbox, queryFn: () => call<Inbox>("getInbox") });
export const useSettings = () => useQuery({ queryKey: qk.settings, queryFn: () => call<Settings>("getSettings") });
export const useSyncState = () => useQuery({ queryKey: qk.sync, queryFn: () => call<SyncState>("syncState"), meta: { static: true }, staleTime: Infinity });
/** Tasks the agent is enriching; polls only while something is running. */
export const useEnrichState = () =>
  useQuery({
    queryKey: ["enrich"] as const,
    queryFn: () => call<EnrichJob[]>("enrichState"),
    meta: { static: true },
    refetchInterval: (q) => ((q.state.data?.length ?? 0) > 0 ? 2000 : false),
  });
export const useRecentClients = () => useQuery({ queryKey: qk.clients, queryFn: () => call<{ client: string; last_at: string }[]>("recentClients") });
export const useRecentCalls = () => useQuery({ queryKey: qk.calls, queryFn: () => call<McpCallRow[]>("recentCalls", 50) });
export const useEnv = () => useQuery({ queryKey: qk.env, queryFn: () => call<EnvInfo>("env"), ...staticMeta });
/** The agent's own MCP servers (Slack, meeting notes…). Slow to check (`claude mcp list`), so kept for a few minutes. */
export const useAgentConnectors = (agent: AgentName) =>
  useQuery({ queryKey: ["agentConnectors", agent] as const, queryFn: () => call<AgentConnectors>("agentConnectors", agent), meta: { static: true }, staleTime: 5 * 60_000, retry: false });
export const useMcpCommands = () =>
  useQuery({ queryKey: qk.mcpCommands, queryFn: () => call<{ path: string; claude: string; codex_toml: string }>("mcpCommands"), ...staticMeta });
export const usePrompts = () => useQuery({ queryKey: qk.prompts, queryFn: () => call<PromptInfo[]>("listPrompts"), ...staticMeta });
export const useScanRepos = (enabled: boolean, dirs?: string[]) =>
  useQuery({ queryKey: ["scanRepos", dirs ?? null], queryFn: () => call<RepoCandidate[]>("scanRepos", dirs), enabled, ...staticMeta });

// ───────────────────────── optimistic helpers ─────────────────────────

type Snapshot = [readonly unknown[], unknown][];

function snapshot(qc: QueryClient, keys: (readonly unknown[])[]): Snapshot {
  return keys.flatMap((k) => qc.getQueriesData({ queryKey: k }) as Snapshot);
}
function restore(qc: QueryClient, snap: Snapshot) {
  for (const [k, v] of snap) qc.setQueryData(k, v);
}

/** The cached values of these task fields before an edit (for ⌘Z), or null if the task isn't cached. */
function previousFields(qc: QueryClient, id: string, keys: string[]): Record<string, unknown> | null {
  const t = (qc.getQueryData<Task>(qk.task(id)) ??
    qc.getQueriesData<TaskSummary[]>({ queryKey: ["tasks"] }).flatMap(([, l]) => l ?? []).find((x) => x.id === id)) as Record<string, unknown> | undefined;
  if (!t) return null;
  const out: Record<string, unknown> = {};
  for (const k of keys) if (k in t) out[k] = t[k];
  return Object.keys(out).length === keys.length ? out : null;
}

function patchTaskEverywhere(qc: QueryClient, id: string, rawPatch: Partial<TaskSummary> & Partial<Task>) {
  // `projects` is sent as keys/names but stored on tasks as { key, color }: shape it before patching the cache.
  const sent = (rawPatch as { projects?: unknown[] }).projects;
  const patch = sent ? { ...rawPatch, projects: sent.map((p) => (typeof p === "string" ? { key: p, color: null } : p)) as TaskSummary["projects"] } : rawPatch;
  qc.setQueryData<Task>(qk.task(id), (t) => (t ? { ...t, ...patch } : t));
  qc.setQueriesData<TaskSummary[]>({ queryKey: ["tasks"] }, (list) => list?.map((t) => (t.id === id ? { ...t, ...patch } : t)));
}

/** Direct user edit with optimistic update + rollback. */
export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: TaskPatch }) => call<Task>("updateTask", id, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: ["tasks"] });
      await qc.cancelQueries({ queryKey: qk.task(id) });
      const snap = snapshot(qc, [["tasks"], qk.task(id)]);
      const before = previousFields(qc, id, Object.keys(patch));
      patchTaskEverywhere(qc, id, patch as Partial<Task>);
      return { snap, before };
    },
    onError: (e, _v, ctx) => {
      if (ctx) restore(qc, ctx.snap);
      toastError(e);
    },
    onSuccess: (task, { id }, ctx) => {
      qc.setQueryData(qk.task(task.id), task);
      if (ctx?.before) pushUndo("the edit", () => call("updateTask", id, ctx.before));
    },
  });
}

export function useMoveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, lane, waiting_on }: { id: string; lane: Lane; waiting_on?: string | null }) =>
      call<Task>("moveTask", id, lane, "me", waiting_on),
    onMutate: async ({ id, lane, waiting_on }) => {
      await qc.cancelQueries({ queryKey: ["tasks"] });
      const snap = snapshot(qc, [["tasks"], qk.task(id)]);
      const before = previousFields(qc, id, ["lane", "waiting_on"]) as { lane?: Lane; waiting_on?: string | null } | null;
      const patch: Partial<Task> = { lane };
      if (waiting_on !== undefined) patch.waiting_on = waiting_on;
      patchTaskEverywhere(qc, id, patch);
      return { snap, before };
    },
    onError: (e, _v, ctx) => {
      if (ctx) restore(qc, ctx.snap);
      toastError(e);
    },
    onSuccess: (task, { id }, ctx) => {
      qc.setQueryData(qk.task(task.id), task);
      const b = ctx?.before;
      if (b?.lane && b.lane !== task.lane) pushUndo("the move", () => call("moveTask", id, b.lane, "me", b.waiting_on ?? null));
    },
  });
}

export function useUpdateSubtask(taskId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: SubtaskPatch }) => call<SubtaskRow>("updateSubtask", id, patch),
    onMutate: async ({ id, patch }) => {
      await qc.cancelQueries({ queryKey: qk.task(taskId) });
      const snap = snapshot(qc, [qk.task(taskId), ["tasks"]]);
      qc.setQueryData<Task>(qk.task(taskId), (t) => {
        if (!t) return t;
        const subtasks = t.subtasks.map((s) => (s.id === id ? { ...s, ...patch } : s));
        return { ...t, subtasks, subtasks_done: subtasks.filter((s) => s.done).length };
      });
      if (patch.done !== undefined) {
        const t = qc.getQueryData<Task>(qk.task(taskId));
        if (t) qc.setQueriesData<TaskSummary[]>({ queryKey: ["tasks"] }, (list) => list?.map((x) => (x.id === taskId ? { ...x, subtasks_done: t.subtasks_done } : x)));
      }
      return { snap };
    },
    onError: (e, _v, ctx) => {
      if (ctx) restore(qc, ctx.snap);
      toastError(e);
    },
  });
}

/** Plain mutation: call + toast on error. Data refreshes via db-changed. */
export function useCall<A extends unknown[], R = unknown>(method: string, opts: { onSuccess?: (r: R, args: A) => void } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (args: A) => call<R>(method, ...args),
    onError: (e) => toastError(e),
    onSuccess: (r, args) => {
      void qc.invalidateQueries({ predicate: (q) => !q.meta?.static });
      opts.onSuccess?.(r, args);
    },
  });
}

export function applyProposals(ids: number[]) {
  return call<ApplyResult>("applyProposals", ids);
}
export function undo(undoIds: number[]) {
  return call<{ undone: number[]; errors: { id: number; error: string }[] }>("undo", undoIds);
}
