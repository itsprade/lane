import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./db.ts";
import {
  BUCKETS,
  CHANGEABLE_FIELDS,
  CONFIDENCES,
  CONTEXT_KINDS,
  LANES,
  LINK_KINDS,
  NEXT_ACTION_OWNERS,
  PR_STATES,
  PRIORITIES,
  SUBTASK_OWNERS,
  TRUST_KEYS,
  type Bucket,
  type ChangeableField,
  type Confidence,
  type ContextKind,
  type Lane,
  type LinkKind,
  type NextActionOwner,
  type PrState,
  type Priority,
  type SubtaskOwner,
  type TrustKey,
} from "./enums.ts";
import { assertEnum, assertKnownFields, MellowError, notFound } from "./errors.ts";
import { TASK_PREFIX, UNPROJECTED_PREFIX } from "./name.ts";
import {
  context,
  links,
  mcpCalls,
  projects,
  proposals,
  sessions,
  settings,
  subtasks,
  taskEvents,
  tasks,
  undoLog,
  weekPlan,
  type FieldChange,
  type NewTaskDraft,
  type NextAction,
  type ProjectRow,
  type ProposalRow,
  type SessionRow,
  type SourceRef,
  type TaskRow,
  type UndoOp,
} from "./schema.ts";
import type {
  AgentWorking,
  ApplyResult,
  Inbox,
  InboxItem,
  Project,
  Proposal,
  SearchHit,
  Settings,
  Task,
  TaskSummary,
  WeekRow,
} from "./types.ts";
import { cleanOwner, daysAgo, githubOwnerAllowed, isPrUrl, normalizeTags, parsePrUrl, prSummary, startOfWeek, suggestKey } from "./util.ts";

export const UNDO_WINDOW_MS = 30_000;
export const WORKING_WINDOW_MS = 10 * 60_000;
export const DRIFT_DAYS = 3;
export const WIP_LIMIT = 3;

/** Pastel candy: lavender, sky, mint, peach, pink, aqua, apricot, lime. */
const PROJECT_COLORS = ["#C3AEFF", "#86C8FF", "#86E3B4", "#FFC27A", "#FF9EC4", "#8EE3E0", "#FFAE9E", "#D7E58A"];

export const DEFAULT_SETTINGS: Settings = {
  trust: { lane_pr_event: "propose", new_task: "propose", priority_project_waiting: "propose", lane_other: "propose" },
  agent_direct_writes: false,
  default_agent: "claude-code",
  terminal: "terminal",
  terminal_template: "open -a Terminal {script}",
  sources: { local_repos: true, github: true, slack: true, meetings: true },
  deep_sync: true,
  last_sync_at: null,
  sync_schedule: { on_wake: false, at: null },
  onboarded: false,
  scan_dirs: ["~/code", "~/Developer", "~/Projects"],
  agent_home: "~/Mellow",
  github_login: null,
  github_owners: [],
  github_team_reviews: false,
  user_name: null,
  about_me: null,
};

export const TERMINAL_TEMPLATES: Record<Exclude<Settings["terminal"], "custom">, string> = {
  terminal: "open -a Terminal {script}",
  iterm: "open -a iTerm {script}",
  ghostty: "open -na Ghostty --args -e {script}",
  // Claude Code opens in the Claude app; this template is only for agents the app can't run (Codex).
  "claude-app": "open -a Terminal {script}",
};

export type Actor = string; // "me" | "claude-code" | "codex" | "lane" | client name

export type CreateTaskInput = {
  title: string;
  /** One project (legacy, still accepted). Merged with `projects`. */
  project?: string | null;
  /** Projects are names, like tags: keys or names; new names are created. */
  projects?: string[];
  priority?: Priority;
  lane?: Lane;
  goal?: string | null;
  done_when?: string | null;
  description?: string | null;
  tags?: string[];
  waiting_on?: string | null;
  links?: { kind: LinkKind; url: string; title: string; state?: PrState | null }[];
  subtasks?: { title: string; owner?: SubtaskOwner }[];
  next_action?: Omit<NextAction, "bucket"> & { bucket?: Bucket };
};

export type TaskPatch = Partial<{
  title: string;
  goal: string | null;
  done_when: string | null;
  description: string | null;
  lane: Lane;
  priority: Priority;
  project: string | null;
  projects: string[];
  tags: string[];
  waiting_on: string | null;
  blocked_by: string[];
  sort_order: number;
}>;

const TASK_PATCH_FIELDS = ["title", "goal", "done_when", "description", "lane", "priority", "project", "projects", "tags", "waiting_on", "blocked_by", "sort_order"] as const;

export type ListFilter = { lane?: Lane | Lane[]; project?: string; priority?: Priority; has_pr?: boolean; updated_since?: string; include_done?: boolean };

export class MellowService {
  private depth = 0;
  private readonly clock: () => Date;
  private readonly onWrite: (() => void) | undefined;

  constructor(
    public readonly db: Db,
    opts: { now?: () => Date; onWrite?: () => void } = {},
  ) {
    this.clock = opts.now ?? (() => new Date());
    this.onWrite = opts.onWrite;
  }

  now(): Date {
    return this.clock();
  }
  iso(): string {
    return this.clock().toISOString();
  }

  /** Re-entrant write transaction (BEGIN IMMEDIATE so concurrent processes queue on busy_timeout). */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    const c = this.db.$client;
    c.exec("BEGIN IMMEDIATE");
    this.depth++;
    try {
      const r = fn();
      c.exec("COMMIT");
      this.depth--;
      this.onWrite?.();
      return r;
    } catch (e) {
      this.depth--;
      c.exec("ROLLBACK");
      throw e;
    }
  }

  // ───────────────────────────── settings ─────────────────────────────

  getSettings(): Settings {
    const rows = this.db.select().from(settings).all();
    const out: Record<string, unknown> = structuredClone(DEFAULT_SETTINGS);
    for (const r of rows) {
      if (r.key in out) {
        const def = (DEFAULT_SETTINGS as Record<string, unknown>)[r.key];
        out[r.key] = def && typeof def === "object" && !Array.isArray(def) && r.value && typeof r.value === "object" ? { ...def, ...(r.value as object) } : r.value;
      }
    }
    return out as Settings;
  }

  setSetting<K extends keyof Settings>(key: K, value: Settings[K]): Settings {
    if (!(key in DEFAULT_SETTINGS)) throw new MellowError(`Unknown setting "${key}". Allowed: ${Object.keys(DEFAULT_SETTINGS).join(", ")}`);
    if (key === "github_owners") {
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new MellowError("github_owners must be a list of GitHub owner names");
      value = [...new Set((value as string[]).map(cleanOwner).filter(Boolean))] as Settings[K];
    }
    if (key === "trust") {
      const t = value as Settings["trust"];
      assertKnownFields(t, TRUST_KEYS, "trust key");
      for (const v of Object.values(t)) assertEnum("trust level", v, ["auto", "propose"] as const);
    }
    this.tx(() => {
      this.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
    });
    return this.getSettings();
  }

  private kv<T>(key: string): T | undefined {
    return this.db.select().from(settings).where(eq(settings.key, key)).get()?.value as T | undefined;
  }
  private setKv(key: string, value: unknown) {
    this.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
  }

  // ───────────────────────────── projects ─────────────────────────────

  listProjects(): Project[] {
    const rows = this.db.select().from(projects).orderBy(asc(projects.created_at)).all();
    const counts = this.db.$client
      .query("SELECT j.value AS project, count(*) AS n FROM tasks, json_each(tasks.projects) j WHERE tasks.lane != 'done' GROUP BY j.value")
      .all() as { project: string; n: number }[];
    const m = new Map(counts.map((c) => [c.project, c.n]));
    return rows.map((p) => ({ ...p, open_count: m.get(p.key) ?? 0 }));
  }

  getProject(key: string): ProjectRow | undefined {
    return this.db.select().from(projects).where(eq(projects.key, key.toUpperCase())).get();
  }

  /** Finds a project by key or name (case-insensitive). With create, a new name becomes a project. */
  resolveProject(ref: string | null | undefined, create = false): ProjectRow | undefined {
    const r = ref?.trim();
    if (!r) return undefined;
    const found = this.getProject(r) ?? this.listProjects().find((p) => p.name.toLowerCase() === r.toLowerCase());
    if (found || !create) return found;
    return this.createProject({ name: r });
  }

  /** projectRef for a list, without duplicates. */
  private projectRefs(refs: (string | null | undefined)[]): string[] {
    const out: string[] = [];
    for (const r of refs) {
      const v = this.projectRef(r);
      if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
    }
    return out;
  }

  /** The stored form of a project reference: the key if it exists, otherwise the name as given. */
  private projectRef(ref: string | null | undefined): string | null {
    const r = ref?.trim();
    if (!r) return null;
    return this.resolveProject(r)?.key ?? r;
  }

  private freeKey(key: string | null | undefined): string | null {
    const k = key?.trim().toUpperCase();
    return k && /^[A-Z][A-Z0-9]{1,9}$/.test(k) && k !== UNPROJECTED_PREFIX && !this.getProject(k) ? k : null;
  }

  createProject(input: { key?: string | null; name: string; repo_path?: string | null; github?: string | null; color?: string; default_priority?: Priority }): ProjectRow {
    if (!input.key?.trim() && !input.name?.trim()) throw new MellowError("A project needs a name");
    const key = input.key?.trim() ? input.key.trim().toUpperCase() : suggestKey(input.name, new Set(this.listProjects().map((p) => p.key)));
    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(key)) throw new MellowError(`Project key "${input.key}" must be 2–10 letters/digits, starting with a letter (e.g. APP).`);
    if (key === UNPROJECTED_PREFIX) throw new MellowError(`"${UNPROJECTED_PREFIX}" is reserved for tasks without a project.`);
    if (this.getProject(key)) throw new MellowError(`Project ${key} already exists`, "conflict");
    if (input.github && !/^[^/\s]+\/[^/\s]+$/.test(input.github)) throw new MellowError(`github must be "owner/repo", got "${input.github}"`);
    const count = this.db.select({ n: sql<number>`count(*)` }).from(projects).get()!.n;
    return this.tx(() =>
      this.db
        .insert(projects)
        .values({
          key,
          name: input.name.trim() || key,
          repo_path: input.repo_path ?? null,
          github: input.github ?? null,
          color: input.color ?? PROJECT_COLORS[count % PROJECT_COLORS.length]!,
          default_priority: input.default_priority ? assertEnum("default_priority", input.default_priority, PRIORITIES) : "medium",
        })
        .returning()
        .get(),
    );
  }

  updateProject(key: string, patch: Partial<Pick<ProjectRow, "name" | "repo_path" | "github" | "color" | "default_priority">>): ProjectRow {
    assertKnownFields(patch, ["name", "repo_path", "github", "color", "default_priority"]);
    const p = this.getProject(key);
    if (!p) throw notFound("Project", key);
    if (patch.github && !/^[^/\s]+\/[^/\s]+$/.test(patch.github)) throw new MellowError(`GitHub repo must look like "owner/repo", got "${patch.github}"`);
    return this.tx(() => this.db.update(projects).set(patch).where(eq(projects.key, p.key)).returning().get());
  }

  /**
   * Find or create the project for a repo (by GitHub "owner/repo" or local path). Used by sync and
   * agents so projects appear on their own. Fills a missing github/repo_path on an existing match.
   */
  ensureProject(input: { github?: string | null; repo_path?: string | null; name?: string | null; key?: string | null }): { project: ProjectRow; created: boolean } {
    const github = input.github?.trim().replace(/\.git$/, "") || null;
    const repoPath = input.repo_path?.trim().replace(/\/+$/, "") || null;
    if (!github && !repoPath) {
      if (!input.name?.trim()) throw new MellowError("add_project needs a name (or github / repo_path)");
      const existing = this.resolveProject(input.name);
      return existing ? { project: existing, created: false } : { project: this.createProject({ name: input.name, key: this.freeKey(input.key) }), created: true };
    }
    if (github && !/^[^/\s]+\/[^/\s]+$/.test(github)) throw new MellowError(`github must be "owner/repo", got "${github}"`);
    if (github && !githubOwnerAllowed(github, this.getSettings()))
      throw new MellowError(`${github.split("/")[0]} isn't one of the user's GitHub accounts in Mellow, so Mellow ignores it. Don't add it; the user can allow it in Settings → Get updates.`);
    const all = this.listProjects();
    const match =
      (github && all.find((p) => p.github?.toLowerCase() === github.toLowerCase())) || (repoPath && all.find((p) => p.repo_path?.replace(/\/+$/, "") === repoPath)) || null;
    if (match) {
      const patch: { github?: string; repo_path?: string } = {};
      if (github && !match.github) patch.github = github;
      if (repoPath && !match.repo_path) patch.repo_path = repoPath;
      const project = Object.keys(patch).length ? this.updateProject(match.key, patch) : match;
      return { project, created: false };
    }
    const repoName = github?.split("/")[1] ?? repoPath!.split("/").filter(Boolean).at(-1) ?? "repo";
    const taken = new Set(all.map((p) => p.key));
    const wanted = input.key?.trim().toUpperCase();
    const key = wanted && /^[A-Z][A-Z0-9]{1,9}$/.test(wanted) && wanted !== UNPROJECTED_PREFIX && !taken.has(wanted) ? wanted : suggestKey(repoName, taken);
    const name = input.name?.trim() || repoName.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
    return { project: this.createProject({ key, name, github, repo_path: repoPath }), created: true };
  }

  deleteProject(key: string): void {
    this.tx(() => {
      const k = key.toUpperCase();
      this.db.delete(projects).where(eq(projects.key, k)).run();
      // Projects are tags: deleting one takes it off its tasks, nothing else.
      const hit = this.db.select({ id: tasks.id, projects: tasks.projects }).from(tasks).where(sql`exists (select 1 from json_each(${tasks.projects}) j where j.value = ${k})`).all();
      for (const t of hit) {
        const next = t.projects.filter((x) => x !== k);
        this.db.update(tasks).set({ projects: next, project: next[0] ?? null }).where(eq(tasks.id, t.id)).run();
      }
    });
  }

  /** Task IDs are one running number (M-1, M-2…), whatever projects a task is in. Older IDs (APP-12, TASK-3) stay as they are. */
  private nextId(): string {
    let n = this.kv<number>("next_number.task") ?? 1;
    while (this.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, `${TASK_PREFIX}-${n}`)).get()) n++;
    this.setKv("next_number.task", n + 1);
    return `${TASK_PREFIX}-${n}`;
  }

  /** Resolves project refs (keys or names; new names are created) into unique keys, in order. */
  private resolveProjects(refs: (string | null | undefined)[], create = true): string[] {
    const out: string[] = [];
    for (const r of refs) {
      const key = this.resolveProject(r, create)?.key;
      if (key && !out.includes(key)) out.push(key);
    }
    return out;
  }

  // ───────────────────────────── tasks: read ─────────────────────────────

  private row(id: string): TaskRow {
    const t = this.db.select().from(tasks).where(eq(tasks.id, id.toUpperCase())).get();
    if (!t) throw notFound("Task", id);
    return t;
  }

  private summarize(rows: TaskRow[]): TaskSummary[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const projColors = new Map(this.db.select({ key: projects.key, color: projects.color }).from(projects).all().map((p) => [p.key, p.color]));
    const subCounts = new Map(
      this.db
        .select({ task_id: subtasks.task_id, total: sql<number>`count(*)`, done: sql<number>`sum(${subtasks.done})` })
        .from(subtasks)
        .where(inArray(subtasks.task_id, ids))
        .groupBy(subtasks.task_id)
        .all()
        .map((r) => [r.task_id, r]),
    );
    const prs = new Map<string, ReturnType<typeof prSummary>>();
    for (const l of this.db.select().from(links).where(and(inArray(links.task_id, ids), eq(links.kind, "pr"))).orderBy(asc(links.id)).all()) {
      if (!prs.has(l.task_id)) prs.set(l.task_id, prSummary(l));
    }
    const working = this.workingSessions(ids);
    const propCounts = new Map(
      this.db
        .select({ task_id: proposals.task_id, n: sql<number>`count(*)` })
        .from(proposals)
        .where(and(inArray(proposals.task_id, ids), eq(proposals.status, "open")))
        .groupBy(proposals.task_id)
        .all()
        .map((r) => [r.task_id, r.n]),
    );
    return rows.map((t) => {
      const sc = subCounts.get(t.id);
      return {
        id: t.id,
        title: t.title,
        project: t.project,
        project_color: t.project ? (projColors.get(t.project) ?? null) : null,
        projects: t.projects.map((key) => ({ key, color: projColors.get(key) ?? null })),
        lane: t.lane,
        priority: t.priority,
        tags: t.tags,
        subtasks_total: sc?.total ?? 0,
        subtasks_done: sc?.done ?? 0,
        pr: prs.get(t.id) ?? null,
        waiting_on: t.waiting_on,
        next_action: t.next_action,
        agent: working.get(t.id) ?? null,
        open_proposals: propCounts.get(t.id) ?? 0,
        sort_order: t.sort_order,
        created_at: t.created_at,
        updated_at: t.updated_at,
        lane_changed_at: t.lane_changed_at,
      };
    });
  }

  private workingSessions(ids: string[]): Map<string, AgentWorking> {
    const cutoff = new Date(this.now().getTime() - WORKING_WINDOW_MS).toISOString();
    const rows = this.db
      .select({ s: sessions, subtitle: subtasks.title })
      .from(sessions)
      .leftJoin(subtasks, eq(subtasks.id, sessions.subtask_id))
      .where(and(inArray(sessions.task_id, ids), isNull(sessions.ended_at), sql`${sessions.last_call_at} >= ${cutoff}`))
      .orderBy(desc(sessions.last_call_at))
      .all();
    const m = new Map<string, AgentWorking>();
    for (const { s, subtitle } of rows) {
      if (!m.has(s.task_id)) m.set(s.task_id, { session_id: s.id, agent: s.agent, subtask: subtitle ?? null, last_call_at: s.last_call_at, branch: s.branch });
    }
    return m;
  }

  listTasks(filter: ListFilter = {}): TaskSummary[] {
    const conds = [];
    if (filter.lane) {
      const lanes = Array.isArray(filter.lane) ? filter.lane : [filter.lane];
      lanes.forEach((l) => assertEnum("lane", l, LANES));
      conds.push(inArray(tasks.lane, lanes));
    } else if (!filter.include_done) {
      conds.push(sql`${tasks.lane} != 'done'`);
    }
    if (filter.project) {
      const key = this.resolveProject(filter.project)?.key ?? filter.project.toUpperCase();
      conds.push(sql`exists (select 1 from json_each(${tasks.projects}) j where j.value = ${key})`);
    }
    if (filter.priority) conds.push(eq(tasks.priority, assertEnum("priority", filter.priority, PRIORITIES)));
    if (filter.updated_since) conds.push(sql`${tasks.updated_at} >= ${filter.updated_since}`);
    if (filter.has_pr !== undefined) {
      const sub = sql`exists (select 1 from ${links} where ${links.task_id} = ${tasks.id} and ${links.kind} = 'pr')`;
      conds.push(filter.has_pr ? sub : sql`not ${sub}`);
    }
    const rows = this.db
      .select()
      .from(tasks)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(asc(tasks.sort_order), sql`case ${tasks.priority} when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`, desc(tasks.updated_at))
      .all();
    return this.summarize(rows);
  }

  getTask(id: string): Task {
    const t = this.row(id);
    const [summary] = this.summarize([t]);
    return {
      ...summary!,
      goal: t.goal,
      done_when: t.done_when,
      description: t.description,
      blocked_by: t.blocked_by,
      created_by: t.created_by,
      subtasks: this.db.select().from(subtasks).where(eq(subtasks.task_id, t.id)).orderBy(asc(subtasks.order), asc(subtasks.id)).all(),
      links: this.db.select().from(links).where(eq(links.task_id, t.id)).orderBy(asc(links.id)).all(),
      context: this.db.select().from(context).where(eq(context.task_id, t.id)).orderBy(asc(context.at), asc(context.id)).all(),
      sessions: this.db.select().from(sessions).where(eq(sessions.task_id, t.id)).orderBy(desc(sessions.started_at)).all(),
      proposals: this.db
        .select()
        .from(proposals)
        .where(and(eq(proposals.task_id, t.id), eq(proposals.status, "open")))
        .orderBy(asc(proposals.id))
        .all()
        .map((p) => this.toProposal(p, t.title)),
    };
  }

  search(query: string, includeDone = false): SearchHit[] {
    const q = query.trim();
    if (!q) return [];
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const hits = new Map<string, { matched: SearchHit["matched"]; snippet: string | null }>();
    const add = (id: string, matched: SearchHit["matched"], snippet: string | null) => {
      if (!hits.has(id)) hits.set(id, { matched, snippet });
    };
    const byId = this.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, q.toUpperCase())).get();
    if (byId) add(byId.id, "id", null);
    for (const r of this.db.select({ id: tasks.id, title: tasks.title }).from(tasks).where(sql`${tasks.title} like ${like} escape '\\'`).all()) add(r.id, "title", r.title);
    // Link match also normalises trailing slashes / fragments of PR URLs.
    const pr = parsePrUrl(q);
    if (pr) {
      // Exact PR match: pull/1 must not match pull/12; ignore /files, #anchors, ?query.
      const key = `${pr.repo}#${pr.number}`.toLowerCase();
      for (const r of this.db.select({ id: links.task_id, url: links.url }).from(links).where(sql`${links.url} like ${`%/pull/${pr.number}%`}`).all()) {
        const p = parsePrUrl(r.url);
        if (p && `${p.repo}#${p.number}`.toLowerCase() === key) add(r.id, "link", r.url);
      }
    } else {
      for (const r of this.db.select({ id: links.task_id, url: links.url }).from(links).where(sql`(${links.url} like ${like} escape '\\' or ${links.title} like ${like} escape '\\')`).all()) add(r.id, "link", r.url);
    }
    for (const r of this.db.select({ id: tasks.id, d: tasks.description }).from(tasks).where(sql`(${tasks.description} like ${like} escape '\\' or ${tasks.goal} like ${like} escape '\\')`).all()) add(r.id, "description", r.d);
    for (const r of this.db.select({ id: context.task_id, body: context.body }).from(context).where(sql`${context.body} like ${like} escape '\\'`).all()) add(r.id, "context", r.body);
    if (hits.size === 0) return [];
    const rows = this.db.select().from(tasks).where(inArray(tasks.id, [...hits.keys()])).all().filter((t) => includeDone || t.lane !== "done");
    const order = [...hits.keys()];
    return this.summarize(rows)
      .map((s) => ({ ...s, ...hits.get(s.id)! }))
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }

  // ───────────────────────────── tasks: write ─────────────────────────────

  createTask(input: CreateTaskInput, actor: Actor = "me"): Task {
    const title = input.title?.trim();
    if (!title) throw new MellowError("title is required");
    const lane = input.lane ? assertEnum("lane", input.lane, LANES) : "backlog";
    const projectKeys = this.resolveProjects([input.project, ...(input.projects ?? [])]);
    const projectKey = projectKeys[0] ?? null;
    const proj = projectKey ? this.getProject(projectKey) : undefined;
    const priority = input.priority ? assertEnum("priority", input.priority, PRIORITIES) : (proj?.default_priority ?? "none");
    for (const l of input.links ?? []) this.validateLink(l);
    const id = this.tx(() => {
      const id = this.nextId();
      const ts = this.iso();
      const minOrder = this.db.select({ m: sql<number>`coalesce(min(${tasks.sort_order}), 0)` }).from(tasks).where(eq(tasks.lane, lane)).get()!.m;
      this.db
        .insert(tasks)
        .values({
          id,
          project: projectKey,
          projects: projectKeys,
          title,
          goal: input.goal ?? null,
          done_when: input.done_when ?? null,
          description: input.description ?? null,
          lane,
          priority,
          tags: normalizeTags(input.tags),
          waiting_on: input.waiting_on ?? null,
          next_action: input.next_action ? this.buildNextAction(input.next_action, actor) : null,
          sort_order: minOrder - 1,
          created_by: actor,
          created_at: ts,
          updated_at: ts,
          lane_changed_at: ts,
        })
        .run();
      this.db.insert(taskEvents).values({ task_id: id, kind: "lane", value: lane, at: ts }).run();
      for (const l of input.links ?? []) this.upsertLink(id, l, actor, null);
      (input.subtasks ?? []).forEach((s, i) => {
        this.db.insert(subtasks).values({ task_id: id, title: s.title.trim(), owner: s.owner ?? "me", order: i, created_by: actor }).run();
      });
      this.db.insert(context).values({ task_id: id, kind: "created", body: actor === "me" ? "Created" : `Created by ${actor}`, author: actor, at: ts }).run();
      return id;
    });
    return this.getTask(id);
  }

  /** Direct edit (user, or agent with direct writes enabled). */
  updateTask(id: string, patch: TaskPatch, actor: Actor = "me"): Task {
    assertKnownFields(patch as Record<string, unknown>, TASK_PATCH_FIELDS);
    const t = this.row(id);
    this.tx(() => this.applyFields(t, patch as Record<string, unknown>, actor));
    return this.getTask(t.id);
  }

  moveTask(id: string, lane: Lane, actor: Actor = "me", waiting_on?: string | null): Task {
    const patch: TaskPatch = { lane };
    if (waiting_on !== undefined) patch.waiting_on = waiting_on;
    return this.updateTask(id, patch, actor);
  }

  /** Sets fields on a task; returns the inverse (old values) for undo. */
  private applyFields(t: TaskRow, patch: Record<string, unknown>, actor: Actor): Record<string, unknown> {
    const set: Record<string, unknown> = {};
    const inverse: Record<string, unknown> = {};
    const ts = this.iso();
    for (const [k, raw] of Object.entries(patch)) {
      let v = raw;
      switch (k) {
        case "title":
          if (typeof v !== "string" || !v.trim()) throw new MellowError("title cannot be empty");
          v = v.trim();
          break;
        case "lane":
          v = assertEnum("lane", v, LANES);
          break;
        case "priority":
          v = assertEnum("priority", v, PRIORITIES);
          break;
        case "project":
        case "projects": {
          // Setting `project` replaces the list with that one; `projects` sets the whole list.
          const list = k === "project" ? (v ? [String(v)] : []) : Array.isArray(v) ? v.map(String) : v ? [String(v)] : [];
          const next = this.resolveProjects(list);
          if (JSON.stringify(next) !== JSON.stringify(t.projects)) {
            set.projects = next;
            inverse.projects = t.projects;
            set.project = next[0] ?? null;
            inverse.project = t.project;
          }
          continue;
        }
        case "tags":
          v = normalizeTags(v);
          break;
        case "blocked_by":
          if (!Array.isArray(v)) throw new MellowError("blocked_by must be a list");
          break;
        case "goal":
        case "done_when":
        case "description":
        case "waiting_on":
          v = typeof v === "string" && v.trim() ? v.trim() : null;
          break;
        case "sort_order":
          v = Number(v);
          break;
      }
      const old = (t as Record<string, unknown>)[k];
      if (JSON.stringify(old) === JSON.stringify(v)) continue;
      set[k] = v;
      inverse[k] = old;
    }
    if (Object.keys(set).length === 0) return {};
    if ("lane" in set) {
      set.lane_changed_at = ts;
      inverse.lane_changed_at = t.lane_changed_at;
      this.db.insert(taskEvents).values({ task_id: t.id, kind: "lane", value: set.lane as string, at: ts }).run();
      // Leaving "waiting" clears waiting_on unless set explicitly.
      if (t.lane === "waiting" && !("waiting_on" in set) && t.waiting_on) {
        set.waiting_on = null;
        inverse.waiting_on = t.waiting_on;
      }
      // Finished work has no next action.
      if ((set.lane === "done_week" || set.lane === "done") && t.next_action) {
        set.next_action = null;
        inverse.next_action = t.next_action;
      }
    }
    set.updated_at = ts;
    inverse.updated_at = t.updated_at;
    this.db.update(tasks).set(set).where(eq(tasks.id, t.id)).run();
    void actor;
    return inverse;
  }

  deleteTask(id: string): void {
    const t = this.row(id);
    this.tx(() => {
      this.db.delete(tasks).where(eq(tasks.id, t.id)).run();
    });
  }

  /** Moves done_week tasks from before this week into done. Returns ids moved. */
  rollWeek(): string[] {
    const cutoff = startOfWeek(this.now()).toISOString();
    const stale = this.db.select().from(tasks).where(and(eq(tasks.lane, "done_week"), sql`${tasks.lane_changed_at} < ${cutoff}`)).all();
    if (stale.length === 0) return [];
    this.tx(() => {
      for (const t of stale) this.applyFields(t, { lane: "done" }, "mellow");
    });
    return stale.map((t) => t.id);
  }

  reorder(lane: Lane, orderedIds: string[]): void {
    this.tx(() => {
      orderedIds.forEach((id, i) => this.db.update(tasks).set({ sort_order: i }).where(and(eq(tasks.id, id), eq(tasks.lane, lane))).run());
    });
  }

  // ───────────────────────────── subtasks ─────────────────────────────

  addSubtask(taskId: string, input: { title: string; owner?: SubtaskOwner; parent_id?: number | null; after_id?: number | null }, actor: Actor = "me") {
    const t = this.row(taskId);
    if (!input.title?.trim()) throw new MellowError("subtask title is required");
    const owner = input.owner ? assertEnum("owner", input.owner, SUBTASK_OWNERS) : "me";
    return this.tx(() => {
      const max = this.db.select({ m: sql<number>`coalesce(max(${subtasks.order}), -1)` }).from(subtasks).where(eq(subtasks.task_id, t.id)).get()!.m;
      let order = max + 1;
      if (input.after_id) {
        const after = this.db.select().from(subtasks).where(eq(subtasks.id, input.after_id)).get();
        if (after) {
          order = after.order + 1;
          this.db.update(subtasks).set({ order: sql`${subtasks.order} + 1` }).where(and(eq(subtasks.task_id, t.id), sql`${subtasks.order} >= ${order}`)).run();
        }
      }
      const row = this.db
        .insert(subtasks)
        .values({ task_id: t.id, title: input.title.trim(), owner, parent_id: input.parent_id ?? null, order, created_by: actor })
        .returning()
        .get();
      this.touchTask(t.id);
      return row;
    });
  }

  updateSubtask(id: number, patch: Partial<{ title: string; done: boolean; owner: SubtaskOwner; notes: string | null; commit: string | null; blocks: string | null; parent_id: number | null; order: number }>) {
    assertKnownFields(patch, ["title", "done", "owner", "notes", "commit", "blocks", "parent_id", "order"]);
    if (patch.owner) assertEnum("owner", patch.owner, SUBTASK_OWNERS);
    if (patch.title !== undefined && !patch.title.trim()) throw new MellowError("subtask title cannot be empty");
    return this.tx(() => {
      const row = this.db
        .update(subtasks)
        .set({ ...patch, updated_at: this.iso() })
        .where(eq(subtasks.id, id))
        .returning()
        .get();
      if (!row) throw notFound("Subtask", id);
      this.touchTask(row.task_id);
      return row;
    });
  }

  deleteSubtask(id: number): void {
    this.tx(() => {
      const row = this.db.select().from(subtasks).where(eq(subtasks.id, id)).get();
      if (!row) throw notFound("Subtask", id);
      this.db.update(subtasks).set({ parent_id: row.parent_id }).where(eq(subtasks.parent_id, id)).run();
      this.db.delete(subtasks).where(eq(subtasks.id, id)).run();
      this.touchTask(row.task_id);
    });
  }

  /** Promotes a subtask into its own task (same project), linking back. */
  subtaskToTask(id: number, actor: Actor = "me"): Task {
    const st = this.db.select().from(subtasks).where(eq(subtasks.id, id)).get();
    if (!st) throw notFound("Subtask", id);
    const parent = this.row(st.task_id);
    let created!: Task;
    this.tx(() => {
      created = this.createTask({ title: st.title, projects: parent.projects, priority: parent.priority, description: st.notes, lane: "backlog" }, actor);
      this.db.insert(context).values({ task_id: created.id, kind: "note", body: `Split out of ${parent.id}`, author: actor }).run();
      this.db.insert(context).values({ task_id: parent.id, kind: "note", body: `Subtask "${st.title}" became ${created.id}`, author: actor }).run();
      this.db.delete(subtasks).where(eq(subtasks.id, id)).run();
    });
    return this.getTask(created.id);
  }

  /** Agent merge: add / tick / rename. Never deletes. Matches by id, then by title. */
  setSubtasks(taskId: string, items: { id?: number; title: string; done?: boolean; owner?: SubtaskOwner; notes?: string | null; commit?: string | null }[], actor: Actor): Task {
    const t = this.row(taskId);
    if (!Array.isArray(items)) throw new MellowError("subtasks must be a list");
    this.tx(() => {
      const existing = this.db.select().from(subtasks).where(eq(subtasks.task_id, t.id)).all();
      let max = existing.reduce((m, s) => Math.max(m, s.order), -1);
      for (const it of items) {
        assertKnownFields(it as Record<string, unknown>, ["id", "title", "done", "owner", "notes", "commit"], "subtask field");
        if (it.owner) assertEnum("owner", it.owner, SUBTASK_OWNERS);
        const title = it.title?.trim();
        const match = it.id != null ? existing.find((s) => s.id === it.id) : existing.find((s) => s.title.toLowerCase() === title?.toLowerCase());
        if (it.id != null && !match) throw new MellowError(`Subtask ${it.id} is not on ${t.id}`, "not_found");
        if (match) {
          const set: Record<string, unknown> = { updated_at: this.iso() };
          // Rename only when addressed by id; a title match means "same subtask".
          if (it.id != null && title && title !== match.title) set.title = title;
          if (it.done !== undefined) set.done = it.done;
          if (it.owner) set.owner = it.owner;
          if (it.notes !== undefined) set.notes = it.notes;
          if (it.commit !== undefined) set.commit = it.commit;
          this.db.update(subtasks).set(set).where(eq(subtasks.id, match.id)).run();
        } else {
          if (!title) throw new MellowError("new subtasks need a title");
          this.db
            .insert(subtasks)
            .values({ task_id: t.id, title, done: it.done ?? false, owner: it.owner ?? "agent", notes: it.notes ?? null, commit: it.commit ?? null, order: ++max, created_by: actor })
            .run();
        }
      }
      this.touchTask(t.id);
    });
    return this.getTask(t.id);
  }

  // ───────────────────────────── links & context ─────────────────────────────

  private validateLink(l: { kind: string; url: string; title: string; state?: string | null }) {
    assertEnum("link kind", l.kind, LINK_KINDS);
    if (l.state != null) assertEnum("link state", l.state, PR_STATES);
    if (!/^https?:\/\/\S+$/i.test(l.url ?? "")) throw new MellowError(`Link url must be an http(s) URL, got ${JSON.stringify(l.url)}`);
    if (l.kind === "pr" && !isPrUrl(l.url)) throw new MellowError(`A pr link must be a GitHub pull request URL (https://github.com/owner/repo/pull/N), got ${l.url}`);
  }

  private upsertLink(taskId: string, l: { kind: LinkKind; url: string; title: string; state?: PrState | null }, actor: Actor, source: string | null) {
    const existing = this.db.select().from(links).where(and(eq(links.task_id, taskId), eq(links.url, l.url))).get();
    const ts = this.iso();
    if (existing) {
      const set: Record<string, unknown> = { updated_at: ts };
      if (l.state !== undefined && l.state !== existing.state) {
        set.state = l.state;
        if (l.state) this.db.insert(taskEvents).values({ task_id: taskId, kind: "pr_state", value: l.state, at: ts }).run();
      }
      if (l.title && l.title !== existing.title) set.title = l.title;
      return this.db.update(links).set(set).where(eq(links.id, existing.id)).returning().get();
    }
    if (l.state) this.db.insert(taskEvents).values({ task_id: taskId, kind: "pr_state", value: l.state, at: ts }).run();
    return this.db
      .insert(links)
      .values({ task_id: taskId, kind: l.kind, url: l.url, title: l.title?.trim() || l.url, state: l.state ?? null, source, created_by: actor, created_at: ts, updated_at: ts })
      .returning()
      .get();
  }

  addLink(taskId: string, l: { kind: LinkKind; url: string; title: string; state?: PrState | null }, actor: Actor = "me", source: string | null = null): Task {
    const t = this.row(taskId);
    this.validateLink(l);
    this.tx(() => {
      this.upsertLink(t.id, l, actor, source);
      this.touchTask(t.id);
    });
    return this.getTask(t.id);
  }

  removeLink(linkId: number): void {
    this.tx(() => {
      const l = this.db.select().from(links).where(eq(links.id, linkId)).get();
      if (!l) throw notFound("Link", linkId);
      this.db.delete(links).where(eq(links.id, linkId)).run();
      this.touchTask(l.task_id);
    });
  }

  addContext(taskId: string, input: { kind: ContextKind; body: string; source?: SourceRef | null; ask_agent?: boolean; subtask_id?: number | null }, actor: Actor = "me"): Task {
    const t = this.row(taskId);
    const kind = assertEnum("kind", input.kind, CONTEXT_KINDS);
    if (!input.body?.trim()) throw new MellowError("body is required");
    this.tx(() => {
      this.db
        .insert(context)
        .values({ task_id: t.id, kind, body: input.body.trim(), source: input.source ?? null, author: actor, ask_agent: input.ask_agent ?? false, subtask_id: input.subtask_id ?? null, at: this.iso() })
        .run();
      this.touchTask(t.id);
    });
    return this.getTask(t.id);
  }

  updateContext(id: number, body: string): void {
    if (!body.trim()) throw new MellowError("body is required");
    this.tx(() => {
      this.db.update(context).set({ body: body.trim() }).where(eq(context.id, id)).run();
    });
  }

  deleteContext(id: number): void {
    this.tx(() => {
      this.db.delete(context).where(eq(context.id, id)).run();
    });
  }

  private touchTask(id: string) {
    this.db.update(tasks).set({ updated_at: this.iso() }).where(eq(tasks.id, id)).run();
  }

  // ───────────────────────────── next action ─────────────────────────────

  private buildNextAction(na: { owner: NextActionOwner; who?: string | null; what: string; bucket?: Bucket }, actor: Actor): NextAction {
    const owner = assertEnum("owner", na.owner, NEXT_ACTION_OWNERS);
    if (!na.what?.trim()) throw new MellowError("next_action.what is required");
    const bucket = na.bucket ? assertEnum("bucket", na.bucket, BUCKETS) : defaultBucket(owner);
    if (owner === "person" && !na.who?.trim()) throw new MellowError(`owner "person" needs who (their name)`);
    return { owner, who: na.who?.trim() || null, what: na.what.trim(), bucket, set_by: actor, at: this.iso() };
  }

  setNextAction(taskId: string, na: { owner: NextActionOwner; who?: string | null; what: string; bucket?: Bucket }, actor: Actor): Task {
    const t = this.row(taskId);
    const next = this.buildNextAction(na, actor);
    this.tx(() => {
      this.db.update(tasks).set({ next_action: next, updated_at: this.iso() }).where(eq(tasks.id, t.id)).run();
    });
    return this.getTask(t.id);
  }

  clearNextAction(taskId: string): Task {
    const t = this.row(taskId);
    this.tx(() => {
      this.db.update(tasks).set({ next_action: null }).where(eq(tasks.id, t.id)).run();
    });
    return this.getTask(t.id);
  }

  // ───────────────────────────── proposals ─────────────────────────────

  private toProposal(p: ProposalRow, taskTitle: string | null): Proposal {
    return {
      id: p.id,
      kind: p.kind,
      task_id: p.task_id,
      task_title: taskTitle,
      new_task: p.new_task,
      changes: p.changes,
      question: p.question,
      options: p.options,
      reason: p.reason,
      source: p.source,
      confidence: p.confidence,
      bucket: p.bucket,
      safe: p.safe,
      status: p.status,
      created_by: p.created_by,
      created_at: p.created_at,
    };
  }

  getProposal(id: number): Proposal {
    const p = this.db.select().from(proposals).where(eq(proposals.id, id)).get();
    if (!p) throw notFound("Proposal", id);
    const title = p.task_id ? (this.db.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, p.task_id)).get()?.title ?? null) : null;
    return this.toProposal(p, title);
  }

  private requireSource(source: SourceRef | null | undefined, reason: string | undefined) {
    if (!reason?.trim()) throw new MellowError("reason is required: one line on why");
    if (!source || (!source.url && !source.title)) throw new MellowError("source is required: a link (url) or a named source (title), e.g. {\"url\": \"https://github.com/o/r/pull/12\"}");
    if (source.url && !/^https?:\/\/\S+$|^file:\/\/\S+$/i.test(source.url)) throw new MellowError(`source.url must be an http(s) or file URL, got ${source.url}`);
  }

  proposeTask(
    input: {
      title: string;
      project?: string | null;
      projects?: string[];
      priority: Priority;
      goal?: string | null;
      done_when?: string | null;
      lane?: Lane;
      waiting_on?: string | null;
      tags?: string[];
      links?: { kind: LinkKind; url: string; title: string; state?: PrState | null }[];
      subtasks?: { title: string; owner?: SubtaskOwner }[];
      reason: string;
      source: SourceRef;
      confidence: Confidence;
    },
    actor: Actor,
  ): { proposal: Proposal; applied_task?: Task; duplicate_of?: string } {
    this.assertNotDismissed("new_task", null, input.title, input.links?.map((l) => l.url) ?? [], null);
    this.requireSource(input.source, input.reason);
    if (!input.title?.trim()) throw new MellowError("title is required");
    const priority = assertEnum("priority", input.priority, PRIORITIES);
    const confidence = assertEnum("confidence", input.confidence, CONFIDENCES);
    const lane = input.lane ? assertEnum("lane", input.lane, LANES) : "backlog";
    for (const l of input.links ?? []) this.validateLink(l);
    // Search before create: any link URL already on a task means it's a duplicate.
    for (const l of input.links ?? []) {
      const dup = this.db.select({ task_id: links.task_id }).from(links).where(eq(links.url, l.url)).get();
      if (dup) throw new MellowError(`${l.url} is already linked to ${dup.task_id}. Use add_link / add_context on ${dup.task_id} instead of proposing a new task.`, "conflict");
    }
    const dupOpen = this.db.select().from(proposals).where(and(eq(proposals.status, "open"), eq(proposals.kind, "new_task"))).all().find((p) => {
      const urls = new Set((p.new_task?.links ?? []).map((l) => l.url));
      return (input.links ?? []).some((l) => urls.has(l.url)) || p.new_task?.title.toLowerCase() === input.title.trim().toLowerCase();
    });
    if (dupOpen) throw new MellowError(`An open proposal (#${dupOpen.id}) already covers this. Wait for the user to review it.`, "conflict");
    const refs = this.projectRefs([input.project, ...(input.projects ?? [])]);
    const draft: NewTaskDraft = {
      title: input.title.trim(),
      project: refs[0] ?? null,
      projects: refs,
      priority,
      goal: input.goal ?? null,
      done_when: input.done_when ?? null,
      lane,
      waiting_on: input.waiting_on?.trim() || null,
      tags: normalizeTags(input.tags),
      links: input.links ?? [],
      subtasks: input.subtasks ?? [],
    };
    const bucket: Bucket = confidence === "low" ? "needs_input" : "approve";
    const reason = input.reason.trim();
    const auto = this.getSettings().trust.new_task === "auto" && bucket === "approve";
    const row = this.tx(() =>
      this.db
        .insert(proposals)
        .values({ kind: "new_task", new_task: draft, reason, source: input.source, confidence, bucket, created_by: actor, created_at: this.iso() })
        .returning()
        .get(),
    );
    if (auto) {
      this.applyProposal(row.id, actor);
      const applied = this.db.select().from(proposals).where(eq(proposals.id, row.id)).get()!;
      return { proposal: this.getProposal(row.id), applied_task: this.getTask(applied.result_task_id!) };
    }
    return { proposal: this.getProposal(row.id) };
  }

  proposeChange(
    taskId: string,
    input: { changes: Record<string, unknown>; reason: string; source: SourceRef; confidence: Confidence },
    actor: Actor,
  ): { proposal: Proposal | null; applied: boolean; task: Task } {
    const t = this.row(taskId);
    this.requireSource(input.source, input.reason);
    const confidence = assertEnum("confidence", input.confidence, CONFIDENCES);
    if (!input.changes || typeof input.changes !== "object" || Object.keys(input.changes).length === 0) throw new MellowError(`changes must name at least one field. Allowed: ${CHANGEABLE_FIELDS.join(", ")}`);
    assertKnownFields(input.changes, CHANGEABLE_FIELDS);
    const changes: Record<string, FieldChange> = {};
    for (const [k, v] of Object.entries(input.changes) as [ChangeableField, unknown][]) {
      if (k === "lane") assertEnum("lane", v, LANES);
      if (k === "priority") assertEnum("priority", v, PRIORITIES);
      if (k === "title" && (typeof v !== "string" || !v.trim())) throw new MellowError("title cannot be empty");
      const from = (t as Record<string, unknown>)[k] ?? null;
      const to = k === "projects" ? this.projectRefs(Array.isArray(v) ? v : [v as string]) : typeof v === "string" ? (k === "project" ? this.projectRef(v) : v.trim()) || null : (v ?? null);
      if (JSON.stringify(from) !== JSON.stringify(to)) changes[k] = { from, to };
    }
    if (Object.keys(changes).length === 0) return { proposal: null, applied: false, task: this.getTask(t.id) };
    this.assertNotDismissed("change", t.id, null, [], changes);
    // A lane move backed by the task's own linked PR is a "safe" PR-event change.
    const prLinked = !!input.source.url && isPrUrl(input.source.url) && this.db.select().from(links).where(and(eq(links.task_id, t.id), eq(links.url, input.source.url))).get() !== undefined;
    const keys = Object.keys(changes);
    const safe = prLinked && keys.every((k) => k === "lane" || k === "waiting_on");
    const trust = this.getSettings().trust;
    const level = (k: string): "auto" | "propose" => {
      if (k === "title" || k === "goal" || k === "done_when") return "propose"; // never auto
      if (k === "lane") return safe ? trust.lane_pr_event : trust.lane_other;
      return trust.priority_project_waiting;
    };
    const auto = confidence !== "low" && keys.every((k) => level(k) === "auto");
    // Replace any older open proposal from this actor touching the same fields.
    const row = this.tx(() => {
      const older = this.db.select().from(proposals).where(and(eq(proposals.task_id, t.id), eq(proposals.status, "open"), eq(proposals.kind, "change"))).all();
      for (const o of older) {
        if (o.changes && Object.keys(o.changes).every((k) => k in changes)) {
          this.db.update(proposals).set({ status: "skipped", applied_at: this.iso() }).where(eq(proposals.id, o.id)).run();
        }
      }
      return this.db
        .insert(proposals)
        .values({
          kind: "change",
          task_id: t.id,
          changes,
          reason: input.reason.trim(),
          source: input.source,
          confidence,
          bucket: confidence === "low" ? "needs_input" : "approve",
          safe,
          created_by: actor,
          created_at: this.iso(),
        })
        .returning()
        .get();
    });
    if (auto) {
      this.applyProposal(row.id, actor);
      return { proposal: this.getProposal(row.id), applied: true, task: this.getTask(t.id) };
    }
    return { proposal: this.getProposal(row.id), applied: false, task: this.getTask(t.id) };
  }

  askQuestion(taskId: string, input: { question: string; options?: string[] | null }, actor: Actor): Proposal {
    const t = this.row(taskId);
    if (!input.question?.trim()) throw new MellowError("question is required");
    const row = this.tx(() => {
      this.db.insert(context).values({ task_id: t.id, kind: "question", body: input.question.trim(), author: actor, at: this.iso() }).run();
      return this.db
        .insert(proposals)
        .values({
          kind: "question",
          task_id: t.id,
          question: input.question.trim(),
          options: input.options?.length ? input.options : null,
          reason: input.question.trim(),
          source: { title: actor },
          confidence: "high",
          bucket: "needs_input",
          created_by: actor,
          created_at: this.iso(),
        })
        .returning()
        .get();
    });
    return this.getProposal(row.id);
  }

  /** Edits an open proposal before approving it (e.g. pick the project for a new task). */
  editProposal(id: number, patch: { new_task?: Partial<NewTaskDraft>; changes?: Record<string, unknown> }): Proposal {
    const p = this.db.select().from(proposals).where(eq(proposals.id, id)).get();
    if (!p) throw notFound("Proposal", id);
    if (p.status !== "open") throw new MellowError(`Proposal #${id} is ${p.status}`, "conflict");
    this.tx(() => {
      if (patch.new_task && p.new_task) {
        const nt = { ...p.new_task, ...patch.new_task };
        // Editing `project` alone replaces the list; `projects` sets it.
        const list = patch.new_task.projects !== undefined ? patch.new_task.projects : patch.new_task.project !== undefined ? [patch.new_task.project] : (nt.projects ?? [nt.project]);
        nt.projects = this.projectRefs(list ?? []);
        nt.project = nt.projects[0] ?? null;
        const bucket: Bucket = p.confidence === "low" ? "needs_input" : "approve";
        this.db.update(proposals).set({ new_task: nt, bucket }).where(eq(proposals.id, id)).run();
      }
      if (patch.changes && p.changes) {
        const ch = { ...p.changes };
        for (const [k, v] of Object.entries(patch.changes)) if (ch[k]) ch[k] = { from: ch[k]!.from, to: v };
        this.db.update(proposals).set({ changes: ch }).where(eq(proposals.id, id)).run();
      }
    });
    return this.getProposal(id);
  }

  /** Applies one open proposal in a transaction and writes its undo entry. Returns the undo id. */
  applyProposal(id: number, actor: Actor = "me"): number {
    return this.tx(() => {
      const p = this.db.select().from(proposals).where(eq(proposals.id, id)).get();
      if (!p) throw notFound("Proposal", id);
      if (p.status !== "open") throw new MellowError(`Proposal #${id} is already ${p.status}`, "conflict");
      const inverse: UndoOp[] = [{ op: "reopen_proposal", id }];
      let resultTask: string | null = p.task_id;
      if (p.kind === "new_task") {
        const d = p.new_task!;
        const task = this.createTask({ ...d, next_action: undefined }, p.created_by);
        this.db.insert(context).values({ task_id: task.id, kind: "note", body: p.reason, source: p.source, author: p.created_by, at: this.iso() }).run();
        inverse.push({ op: "delete_task", id: task.id });
        resultTask = task.id;
      } else if (p.kind === "change") {
        const t = this.row(p.task_id!);
        const patch = Object.fromEntries(Object.entries(p.changes ?? {}).map(([k, v]) => [k, v.to]));
        const old = this.applyFields(t, patch, actor);
        if (Object.keys(old).length) inverse.push({ op: "set_task", id: t.id, fields: old });
        this.db.insert(context).values({ task_id: t.id, kind: "note", body: `${describeChanges(p.changes ?? {})}: ${p.reason}`, source: p.source, author: p.created_by, at: this.iso() }).run();
      } else {
        throw new MellowError(`Proposal #${id} is a question: answer it instead`);
      }
      this.db.update(proposals).set({ status: "applied", applied_at: this.iso(), result_task_id: resultTask }).where(eq(proposals.id, id)).run();
      return this.db.insert(undoLog).values({ proposal_id: id, inverse, created_at: this.iso() }).returning().get().id;
    });
  }

  applyProposals(ids: number[], actor: Actor = "me"): ApplyResult {
    const res: ApplyResult = { applied: [], undo_ids: [], errors: [] };
    for (const id of ids) {
      try {
        res.undo_ids.push(this.applyProposal(id, actor));
        res.applied.push(id);
      } catch (e) {
        res.errors.push({ id, error: (e as Error).message });
      }
    }
    return res;
  }

  /**
   * A proposal the user skipped stays dismissed: the same new task (same link URL
   * or title) or the same change (same task, same target values) is refused.
   */
  private assertNotDismissed(kind: "new_task" | "change", taskId: string | null, title: string | null, urls: string[], changes: Record<string, FieldChange> | null) {
    const skipped = this.db
      .select()
      .from(proposals)
      .where(and(eq(proposals.status, "skipped"), eq(proposals.kind, kind), eq(proposals.dismissed, true), taskId ? eq(proposals.task_id, taskId) : undefined))
      .all();
    for (const p of skipped) {
      if (kind === "new_task" && p.new_task) {
        const known = new Set((p.new_task.links ?? []).map((l) => l.url));
        if (urls.some((u) => known.has(u)) || (title && p.new_task.title.toLowerCase() === title.trim().toLowerCase())) {
          throw new MellowError(`The user dismissed this before (proposal #${p.id}). Don't propose it again.`, "conflict");
        }
      }
      if (kind === "change" && p.changes && changes) {
        const a = Object.fromEntries(Object.entries(p.changes).map(([k, v]) => [k, v.to]));
        const b = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to]));
        if (JSON.stringify(a, Object.keys(a).sort()) === JSON.stringify(b, Object.keys(b).sort())) {
          throw new MellowError(`The user dismissed this change before (proposal #${p.id}). Don't propose it again.`, "conflict");
        }
      }
    }
  }

  /** Proposals created at or after `since` (any status), oldest first. */
  listProposals(since: string): Proposal[] {
    const titles = new Map(this.db.select({ id: tasks.id, title: tasks.title }).from(tasks).all().map((t) => [t.id, t.title]));
    return this.db
      .select()
      .from(proposals)
      .where(sql`${proposals.created_at} >= ${since}`)
      .orderBy(asc(proposals.id))
      .all()
      .map((p) => this.toProposal(p, p.task_id ? (titles.get(p.task_id) ?? null) : null));
  }

  /**
   * What the user did with recent suggestions, so agents can learn from it: new tasks they dismissed
   * (newest first), and suggested tasks they renamed after approving them.
   */
  recentFeedback(limit = 20): { dismissed: { title: string; reason: string; at: string }[]; renamed: { from: string; to: string }[] } {
    const dismissed = this.db
      .select()
      .from(proposals)
      .where(and(eq(proposals.kind, "new_task"), eq(proposals.status, "skipped"), eq(proposals.dismissed, true)))
      .orderBy(desc(proposals.applied_at), desc(proposals.id))
      .limit(limit)
      .all()
      .filter((p) => p.new_task?.title)
      .map((p) => ({ title: p.new_task!.title, reason: p.reason, at: p.applied_at ?? p.created_at }));
    const renamed = this.db
      .select({ from: sql<string | null>`json_extract(${proposals.new_task}, '$.title')`, to: tasks.title })
      .from(proposals)
      .innerJoin(tasks, eq(tasks.id, proposals.result_task_id))
      .where(and(eq(proposals.kind, "new_task"), eq(proposals.status, "applied")))
      .orderBy(desc(proposals.applied_at), desc(proposals.id))
      .limit(limit)
      .all()
      .filter((r): r is { from: string; to: string } => !!r.from && !!r.to && r.from.trim() !== r.to.trim())
      .slice(0, 10);
    return { dismissed, renamed };
  }

  /** User dismissed proposals in the inbox: they won't be proposed again. */
  skipProposals(ids: number[]): void {
    this.tx(() => {
      for (const id of ids) this.db.update(proposals).set({ status: "skipped", dismissed: true, applied_at: this.iso() }).where(and(eq(proposals.id, id), eq(proposals.status, "open"))).run();
    });
  }

  answerQuestion(id: number, answer: string, actor: Actor = "me"): Task {
    const p = this.db.select().from(proposals).where(eq(proposals.id, id)).get();
    if (!p || p.kind !== "question") throw notFound("Question", id);
    if (!answer.trim()) throw new MellowError("answer is required");
    this.tx(() => {
      this.db.update(proposals).set({ status: "applied", answer: answer.trim(), applied_at: this.iso() }).where(eq(proposals.id, id)).run();
      this.db.insert(context).values({ task_id: p.task_id!, kind: "decision", body: `Q: ${p.question}\nA: ${answer.trim()}`, author: actor, ask_agent: true, at: this.iso() }).run();
      this.touchTask(p.task_id!);
    });
    return this.getTask(p.task_id!);
  }

  /**
   * Takes back an answer: the question is open again (inbox + task) and its decision note goes away,
   * so the user can pick something else. No time limit: an answer is just a note until someone acts on it.
   */
  reopenQuestion(id: number): Task {
    const p = this.db.select().from(proposals).where(eq(proposals.id, id)).get();
    if (!p || p.kind !== "question") throw notFound("Question", id);
    if (p.status !== "applied") throw new MellowError(`Question #${id} isn't answered`, "conflict");
    this.tx(() => {
      this.db.update(proposals).set({ status: "open", answer: null, applied_at: null }).where(eq(proposals.id, id)).run();
      const body = `Q: ${p.question}\nA: ${p.answer ?? ""}`;
      const note = this.db
        .select()
        .from(context)
        .where(and(eq(context.task_id, p.task_id!), eq(context.kind, "decision"), eq(context.body, body)))
        .orderBy(desc(context.id))
        .get();
      if (note) this.db.delete(context).where(eq(context.id, note.id)).run();
      this.touchTask(p.task_id!);
    });
    return this.getTask(p.task_id!);
  }

  /** The question a decision note answered, if it can still be reopened. */
  questionForDecision(contextId: number): number | null {
    const c = this.db.select().from(context).where(eq(context.id, contextId)).get();
    if (!c || c.kind !== "decision") return null;
    const q = this.db
      .select()
      .from(proposals)
      .where(and(eq(proposals.task_id, c.task_id), eq(proposals.kind, "question"), eq(proposals.status, "applied")))
      .all()
      .find((p) => `Q: ${p.question}\nA: ${p.answer ?? ""}` === c.body);
    return q?.id ?? null;
  }

  /** Brings back dismissed proposals (undo for Dismiss). */
  restoreProposals(ids: number[]): void {
    this.tx(() => {
      for (const id of ids) this.db.update(proposals).set({ status: "open", dismissed: false, applied_at: null }).where(and(eq(proposals.id, id), eq(proposals.status, "skipped"))).run();
    });
  }

  /** Reverts applied proposals by undo id. Fails after the 30 s window. */
  undo(undoIds: number[]): { undone: number[]; errors: { id: number; error: string }[] } {
    const out = { undone: [] as number[], errors: [] as { id: number; error: string }[] };
    const now = this.now().getTime();
    // Reverse order so later applies are unwound first.
    for (const uid of [...undoIds].sort((a, b) => b - a)) {
      try {
        this.tx(() => {
          const u = this.db.select().from(undoLog).where(eq(undoLog.id, uid)).get();
          if (!u) throw notFound("Undo entry", uid);
          if (u.undone_at) throw new MellowError("Already undone", "conflict");
          if (now - new Date(u.created_at).getTime() > UNDO_WINDOW_MS) throw new MellowError("Undo window (30 s) has passed", "conflict");
          for (const op of [...u.inverse].reverse()) {
            if (op.op === "set_task") {
              if ("lane" in op.fields) this.db.insert(taskEvents).values({ task_id: op.id, kind: "lane", value: op.fields.lane as string, at: this.iso() }).run();
              this.db.update(tasks).set(op.fields).where(eq(tasks.id, op.id)).run();
            } else if (op.op === "delete_task") this.db.delete(tasks).where(eq(tasks.id, op.id)).run();
            else if (op.op === "reopen_proposal") this.db.update(proposals).set({ status: "open", applied_at: null, result_task_id: null }).where(eq(proposals.id, op.id)).run();
          }
          this.db.update(undoLog).set({ undone_at: this.iso() }).where(eq(undoLog.id, uid)).run();
        });
        out.undone.push(uid);
      } catch (e) {
        out.errors.push({ id: uid, error: (e as Error).message });
      }
    }
    return out;
  }

  // ───────────────────────────── inbox ─────────────────────────────

  getInbox(bucket?: Bucket): Inbox {
    if (bucket) assertEnum("bucket", bucket, BUCKETS);
    const items: InboxItem[] = [];
    const open = this.db.select().from(proposals).where(eq(proposals.status, "open")).orderBy(asc(proposals.id)).all();
    const titles = new Map(this.db.select({ id: tasks.id, title: tasks.title }).from(tasks).all().map((t) => [t.id, t.title]));
    for (const p of open) items.push({ type: "proposal", key: `p${p.id}`, bucket: p.bucket, proposal: this.toProposal(p, p.task_id ? (titles.get(p.task_id) ?? null) : null) });
    const now = this.now();
    const active = this.listTasks({ lane: ["backlog", "in_progress", "waiting"] });
    for (const t of active) {
      if (t.next_action) {
        items.push({ type: "task", key: `t${t.id}`, bucket: t.next_action.bucket, task: t, reason: t.next_action.what });
      } else if (t.lane === "in_progress" && !t.agent && daysAgo(t.updated_at, now) >= DRIFT_DAYS) {
        items.push({ type: "task", key: `t${t.id}`, bucket: "drifting", task: t, reason: `No activity for ${Math.floor(daysAgo(t.updated_at, now))} days` });
      }
    }
    const filtered = bucket ? items.filter((i) => i.bucket === bucket) : items;
    const buckets = BUCKETS.map((b) => ({ bucket: b, items: filtered.filter((i) => i.bucket === b) })).filter((g) => g.items.length > 0);
    // The inbox shows one card per task, so count tasks (a new-task proposal counts on its own).
    const total = new Set(filtered.map((i) => (i.type === "task" ? i.task.id : (i.proposal.task_id ?? i.key)))).size;
    return { buckets, total };
  }

  // ───────────────────────────── sessions ─────────────────────────────

  /** Called by Mellow when the user hands off: creates an unconfirmed session row. */
  handoffSession(
    taskId: string,
    agent: string,
    subtaskId: number | null,
    extra: { session_ref?: string | null; cwd?: string | null; kind?: "handoff" | "enrich" } = {},
  ): number {
    const t = this.row(taskId);
    return this.tx(() =>
      this.db
        .insert(sessions)
        .values({
          task_id: t.id,
          agent,
          subtask_id: subtaskId,
          started_at: this.iso(),
          last_call_at: this.iso(),
          confirmed: false,
          session_ref: extra.session_ref ?? null,
          cwd: extra.cwd ?? null,
          kind: extra.kind ?? "handoff",
        })
        .returning()
        .get().id,
    );
  }

  startSession(taskId: string, input: { agent: string; branch?: string | null; subtask_id?: number | null; session_ref?: string | null }): Task {
    const t = this.row(taskId);
    this.tx(() => {
      const recent = new Date(this.now().getTime() - 60 * 60_000).toISOString();
      const pending = this.db
        .select()
        .from(sessions)
        .where(and(eq(sessions.task_id, t.id), eq(sessions.agent, input.agent), eq(sessions.confirmed, false), isNull(sessions.ended_at), sql`${sessions.last_call_at} >= ${recent}`))
        .orderBy(desc(sessions.id))
        .get();
      const values = { branch: input.branch ?? null, session_ref: input.session_ref ?? null, last_call_at: this.iso(), confirmed: true };
      if (pending) {
        this.db
          .update(sessions)
          // Keep the session id Mellow started the agent with unless the agent reports its own.
          .set({ ...values, session_ref: input.session_ref ?? pending.session_ref, subtask_id: input.subtask_id ?? pending.subtask_id })
          .where(eq(sessions.id, pending.id))
          .run();
      } else {
        this.db.insert(sessions).values({ task_id: t.id, agent: input.agent, subtask_id: input.subtask_id ?? null, started_at: this.iso(), ...values }).run();
      }
      if (t.lane === "backlog") this.applyFields(t, { lane: "in_progress" }, input.agent);
      else this.touchTask(t.id);
    });
    return this.getTask(t.id);
  }

  getSession(id: number): SessionRow {
    const s = this.db.select().from(sessions).where(eq(sessions.id, id)).get();
    if (!s) throw notFound("Session", id);
    return s;
  }

  /** Every agent session, newest first, with its task's title. */
  listSessions(limit = 200): (SessionRow & { task_title: string })[] {
    const titles = new Map(this.db.select({ id: tasks.id, title: tasks.title }).from(tasks).all().map((t) => [t.id, t.title]));
    return this.db
      .select()
      .from(sessions)
      .orderBy(desc(sessions.started_at))
      .limit(limit)
      .all()
      .map((s) => ({ ...s, task_title: titles.get(s.task_id) ?? s.task_id }));
  }

  /** Remember the agent's own session id once it's known (Codex prints it as it starts). */
  setSessionRef(id: number, ref: string): void {
    this.db.update(sessions).set({ session_ref: ref }).where(eq(sessions.id, id)).run();
  }

  endSession(
    taskId: string,
    input: { agent: string; summary: string; left_off: string; next_action?: { owner: NextActionOwner; who?: string | null; what: string; bucket?: Bucket } | null },
  ): Task {
    const t = this.row(taskId);
    if (!input.summary?.trim()) throw new MellowError("summary is required");
    if (!input.left_off?.trim()) throw new MellowError("left_off is required: last commit, what's half done, the very next step");
    this.tx(() => {
      const open = this.db.select().from(sessions).where(and(eq(sessions.task_id, t.id), isNull(sessions.ended_at))).orderBy(desc(sessions.last_call_at)).all();
      const mine = open.find((s) => s.agent === input.agent) ?? open[0];
      const ts = this.iso();
      if (mine) this.db.update(sessions).set({ ended_at: ts, summary: input.summary.trim(), last_call_at: ts }).where(eq(sessions.id, mine.id)).run();
      else this.db.insert(sessions).values({ task_id: t.id, agent: input.agent, started_at: ts, ended_at: ts, last_call_at: ts, summary: input.summary.trim(), confirmed: true }).run();
      this.db.insert(context).values({ task_id: t.id, kind: "left_off", body: input.left_off.trim(), author: input.agent, at: ts }).run();
      if (input.next_action) this.db.update(tasks).set({ next_action: this.buildNextAction(input.next_action, input.agent) }).where(eq(tasks.id, t.id)).run();
      this.touchTask(t.id);
    });
    return this.getTask(t.id);
  }

  /** User-side "stop" for a session (e.g. terminal closed). */
  /**
   * After the user answers a question: the agent session that asked it (same task and agent, started
   * before the question and still running when it was asked) and the message that carries it on.
   * Null when Mellow can't reopen that conversation (no session, or its id or folder is unknown).
   */
  questionContinuation(questionId: number): { session: SessionRow; prompt: string } | null {
    const p = this.db.select().from(proposals).where(eq(proposals.id, questionId)).get();
    if (!p || p.kind !== "question" || p.status !== "applied" || !p.answer || !p.task_id) return null;
    const session = this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.task_id, p.task_id), eq(sessions.agent, p.created_by), sql`${sessions.started_at} <= ${p.created_at}`))
      .orderBy(desc(sessions.started_at))
      .all()
      // Agents sometimes call end_session just before ask_question, so allow a short grace.
      .find((s) => !s.ended_at || s.ended_at >= new Date(new Date(p.created_at).getTime() - 2 * 60_000).toISOString());
    if (!session?.session_ref || !session.cwd) return null;
    const prompt = [
      `You asked in Mellow, on ${p.task_id}: "${p.question}"`,
      `The user answered: "${p.answer}"`,
      `Carry on with ${p.task_id} from where you stopped. Use Mellow's tools as before: start_session now, ask_question if you need another decision, end_session when you stop.`,
    ].join("\n\n");
    return { session, prompt };
  }

  /** The last finished session this agent had on the task (or subtask) that Mellow can reopen. */
  lastResumableSession(taskId: string, agent: string, subtaskId: number | null): SessionRow | null {
    const t = this.row(taskId);
    return (
      this.db
        .select()
        .from(sessions)
        .where(and(eq(sessions.task_id, t.id), eq(sessions.agent, agent), subtaskId == null ? isNull(sessions.subtask_id) : eq(sessions.subtask_id, subtaskId)))
        .orderBy(desc(sessions.id))
        .all()
        .find((s) => !!s.session_ref && !!s.cwd && !!s.ended_at) ?? null
    );
  }

  /** A session Mellow just reopened: running again, waiting for the agent's start_session to confirm it. */
  resumeSession(id: number): void {
    this.tx(() => {
      this.db.update(sessions).set({ ended_at: null, confirmed: false, last_call_at: this.iso() }).where(eq(sessions.id, id)).run();
    });
  }

  closeSession(sessionId: number): void {
    this.tx(() => {
      this.db.update(sessions).set({ ended_at: this.iso() }).where(and(eq(sessions.id, sessionId), isNull(sessions.ended_at))).run();
    });
  }

  /** Any MCP call naming a task keeps its open sessions alive. */
  touchSessions(taskId: string): void {
    const id = taskId.toUpperCase();
    const ts = this.iso();
    this.tx(() => {
      this.db.update(sessions).set({ last_call_at: ts }).where(and(eq(sessions.task_id, id), isNull(sessions.ended_at))).run();
    });
  }

  // ───────────────────────────── week view ─────────────────────────────

  getWeek(weekStartIso?: string): { start: string; rows: WeekRow[] } {
    const start = weekStartIso ? new Date(weekStartIso) : startOfWeek(this.now());
    const dayStart = (i: number) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const end = dayStart(7);
    const events = this.db.select().from(taskEvents).orderBy(asc(taskEvents.at), asc(taskEvents.id)).all();
    const byTask = new Map<string, typeof events>();
    for (const e of events) (byTask.get(e.task_id) ?? byTask.set(e.task_id, []).get(e.task_id)!).push(e);
    const sess = this.db.select().from(sessions).all();
    const candidates = this.db
      .select()
      .from(tasks)
      .where(sql`${tasks.lane} in ('in_progress','waiting','done_week') or ${tasks.updated_at} >= ${start.toISOString()}`)
      .all();
    const summaries = new Map(this.summarize(candidates).map((s) => [s.id, s]));
    const rows: WeekRow[] = [];
    for (const t of candidates) {
      const evs = byTask.get(t.id) ?? [];
      const days: WeekRow["days"] = [];
      let any = false;
      for (let i = 0; i < 7; i++) {
        const ds = dayStart(i);
        const de = dayStart(i + 1);
        const kinds = new Set<WeekRow["days"][number][number]>();
        if (ds > this.now()) {
          days.push([]);
          continue;
        }
        // Lane at start of day, plus any lane entered during the day.
        let laneAtStart: string | null = null;
        for (const e of evs) if (e.kind === "lane" && new Date(e.at) < ds) laneAtStart = e.value;
        const lanesToday = [laneAtStart, ...evs.filter((e) => e.kind === "lane" && new Date(e.at) >= ds && new Date(e.at) < de).map((e) => e.value)];
        for (const l of lanesToday) {
          if (l === "in_progress") kinds.add("in_progress");
          if (l === "waiting") kinds.add("waiting");
        }
        if (evs.some((e) => e.kind === "lane" && (e.value === "done_week" || e.value === "done") && new Date(e.at) >= ds && new Date(e.at) < de)) kinds.add("done");
        if (evs.some((e) => e.kind === "pr_state" && e.value === "merged" && new Date(e.at) >= ds && new Date(e.at) < de)) kinds.add("merged");
        if (sess.some((s) => s.task_id === t.id && new Date(s.started_at) < de && new Date(s.ended_at ?? s.last_call_at) >= ds)) kinds.add("agent");
        if (kinds.size) any = true;
        days.push([...kinds]);
      }
      if (any) rows.push({ task: summaries.get(t.id)!, days });
    }
    const rank: Record<string, number> = { in_progress: 0, waiting: 1, done_week: 2, backlog: 3, done: 4 };
    rows.sort((a, b) => (rank[a.task.lane] ?? 9) - (rank[b.task.lane] ?? 9));
    void end;
    return { start: start.toISOString(), rows };
  }

  // ───────────────────────────── this week (plan) ─────────────────────────────

  /** This week's key: the local date of its Monday, YYYY-MM-DD. */
  weekKey(d: Date = this.now()): string {
    const m = startOfWeek(d);
    return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}-${String(m.getDate()).padStart(2, "0")}`;
  }

  /** Plans tasks for a week (default this one), or takes them off the plan with null. Returns the old weeks, for undo. */
  planTasks(ids: string[], week: string | null | undefined = undefined): Record<string, string | null> {
    const target = week === undefined ? this.weekKey() : week;
    if (target !== null && !/^\d{4}-\d{2}-\d{2}$/.test(target)) throw new MellowError(`week must be YYYY-MM-DD, got "${target}"`);
    const before: Record<string, string | null> = {};
    this.tx(() => {
      for (const raw of ids) {
        const t = this.row(raw);
        const cur = this.db.select().from(weekPlan).where(eq(weekPlan.task_id, t.id)).get();
        before[t.id] = cur?.week ?? null;
        if (target === null) this.db.delete(weekPlan).where(eq(weekPlan.task_id, t.id)).run();
        else if (cur) this.db.update(weekPlan).set({ week: target, added_at: this.iso() }).where(eq(weekPlan.task_id, t.id)).run();
        else this.db.insert(weekPlan).values({ task_id: t.id, week: target, added_at: this.iso() }).run();
      }
    });
    return before;
  }

  /**
   * The plan for this week: tasks planned for it (done ones included, so progress shows), plus unfinished
   * tasks planned for an earlier week ("carried over"). `candidates` are open tasks not on the plan yet.
   */
  getPlan(): { week: string; tasks: (TaskSummary & { carried: boolean })[]; candidates: TaskSummary[] } {
    const week = this.weekKey();
    const entries = new Map(this.db.select().from(weekPlan).all().map((e) => [e.task_id, e.week]));
    const all = this.db.select().from(tasks).all();
    const planned = all.filter((t) => {
      const w = entries.get(t.id);
      if (!w || w > week) return false;
      if (w === week) return t.lane !== "done" || t.lane_changed_at >= startOfWeek(this.now()).toISOString();
      return t.lane !== "done" && t.lane !== "done_week";
    });
    const rank: Record<string, number> = { in_progress: 0, waiting: 1, backlog: 2, done_week: 3, done: 4 };
    const prio = (p: string) => PRIORITIES.indexOf(p as Priority);
    const byPlan = (a: TaskSummary, b: TaskSummary) => (rank[a.lane] ?? 9) - (rank[b.lane] ?? 9) || prio(a.priority) - prio(b.priority);
    const summaries = this.summarize(planned)
      .map((s) => ({ ...s, carried: (entries.get(s.id) ?? week) < week }))
      .sort(byPlan);
    const plannedIds = new Set(planned.map((t) => t.id));
    const open = all.filter((t) => !plannedIds.has(t.id) && (t.lane === "in_progress" || t.lane === "waiting" || t.lane === "backlog"));
    const candidates = this.summarize(open).sort(byPlan).slice(0, 40);
    return { week, tasks: summaries, candidates };
  }

  /** Unfinished tasks on this week's plan (carried over included). */
  plannedIds(): string[] {
    const week = this.weekKey();
    const open = new Set(this.db.select({ id: tasks.id }).from(tasks).where(sql`${tasks.lane} not in ('done','done_week')`).all().map((r) => r.id));
    return this.db
      .select()
      .from(weekPlan)
      .all()
      .filter((e) => e.week <= week && open.has(e.task_id))
      .map((e) => e.task_id);
  }

  // ───────────────────────────── counts / logs ─────────────────────────────

  counts(): { lanes: Record<Lane, number>; inbox: number; inbox_attention: number; all: number; this_week: number } {
    const lanes = Object.fromEntries(LANES.map((l) => [l, 0])) as Record<Lane, number>;
    for (const r of this.db.select({ lane: tasks.lane, n: sql<number>`count(*)` }).from(tasks).groupBy(tasks.lane).all()) lanes[r.lane] = r.n;
    const inbox = this.getInbox();
    const attention = new Set(
      inbox.buckets
        .filter((b) => b.bucket === "needs_input" || b.bucket === "review")
        .flatMap((b) => b.items.map((i) => (i.type === "task" ? i.task.id : (i.proposal.task_id ?? i.key)))),
    ).size;
    return { lanes, inbox: inbox.total, inbox_attention: attention, all: lanes.backlog + lanes.in_progress + lanes.waiting + lanes.done_week, this_week: this.plannedIds().length };
  }

  logCall(entry: { tool: string; client: string | null; task_id: string | null; ok: boolean; error?: string | null; ms: number }): void {
    // Logged outside tx() so it never triggers a UI refresh by itself.
    this.db.insert(mcpCalls).values({ ...entry, error: entry.error ?? null, at: this.iso() }).run();
    this.db.$client.exec("DELETE FROM mcp_calls WHERE id <= (SELECT MAX(id) - 2000 FROM mcp_calls)");
  }

  recentCalls(limit = 50) {
    return this.db.select().from(mcpCalls).orderBy(desc(mcpCalls.id)).limit(limit).all();
  }

  /** Clients that called in the last 24 h (for the "connected" status). */
  recentClients(): { client: string; last_at: string }[] {
    const since = new Date(this.now().getTime() - 86_400_000).toISOString();
    return this.db
      .select({ client: mcpCalls.client, last_at: sql<string>`max(${mcpCalls.at})` })
      .from(mcpCalls)
      .where(and(sql`${mcpCalls.at} >= ${since}`, sql`${mcpCalls.client} is not null`))
      .groupBy(mcpCalls.client)
      .all() as { client: string; last_at: string }[];
  }
}

export function defaultBucket(owner: NextActionOwner): Bucket {
  return owner === "agent" ? "ready_to_hand_off" : owner === "person" ? "blocked" : "review";
}

export function describeChanges(changes: Record<string, FieldChange>): string {
  return Object.entries(changes)
    .map(([k, v]) => `${k} ${v.from ?? "—"} → ${v.to ?? "—"}`)
    .join(", ");
}

export type { TrustKey };
