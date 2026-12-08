import { APP_SLUG, BUCKETS, CONFIDENCES, CONTEXT_KINDS, LANES, MellowError, LINK_KINDS, NEXT_ACTION_OWNERS, PR_STATES, PRIORITIES, SUBTASK_OWNERS, type MellowService } from "@mellow/core";
import { aboutArg, feedbackArg, PROMPTS, renderPrompt } from "@mellow/prompts";
import { McpServer, ResourceTemplate, type RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import { guideMarkdown, taskMarkdown } from "./guide.ts";

export const VERSION: string = pkg.version;

const en = <T extends readonly [string, ...string[]]>(name: string, vals: T) => z.enum(vals, { error: () => `Invalid ${name}. Allowed: ${vals.join(", ")}` });

const source = z
  .object({
    url: z.string().optional().describe("Link to where this came from: PR, Slack permalink, meeting notes, file:// path"),
    title: z.string().optional().describe("Short label, e.g. 'PR #42' or 'standup 8 Dec'"),
  })
  .describe("Where this came from. Required on every write.");
const reason = z.string().describe("One line: why");
const taskId = z.string().describe("Task id, e.g. APP-22");
const linkShape = z.object({ kind: en("link kind", LINK_KINDS), url: z.string(), title: z.string(), state: en("PR state", PR_STATES).optional() });
const nextAction = z.object({
  owner: en("owner", NEXT_ACTION_OWNERS),
  who: z.string().optional().describe("Person's name when owner is person"),
  what: z.string().describe("The very next step"),
  bucket: en("bucket", BUCKETS).optional(),
});

/** Maps the MCP client name to an actor id used as author/created_by. */
export function actorFromClient(name: string | undefined): string {
  const n = (name ?? "").toLowerCase();
  if (n.includes("claude")) return "claude-code";
  if (n.includes("codex")) return "codex";
  return n || "agent";
}

const ok = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 1) }] });
const fail = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });

export function createServer(lane: MellowService, opts: { clientOverride?: string } = {}) {
  const server = new McpServer({ name: APP_SLUG, version: VERSION }, { capabilities: { tools: { listChanged: true }, prompts: {}, resources: {} }, instructions: "Mellow task tracker. Call get_guide once at session start." });
  const client = () => opts.clientOverride ?? actorFromClient(server.server.getClientVersion()?.name);

  type Handler<A> = (args: A) => unknown;
  /** Wraps a handler: error mapping, unknown-field check, call log, session keep-alive. */
  function tool<S extends z.ZodRawShape>(name: string, description: string, shape: S, handler: Handler<z.infer<z.ZodObject<S>>>, annotations: { readOnlyHint?: boolean } = {}): RegisteredTool {
    const schema = z.looseObject(shape);
    return server.registerTool(name, { description, inputSchema: schema, annotations }, async (args: Record<string, unknown>) => {
      const started = performance.now();
      const id = typeof args.id === "string" ? args.id.toUpperCase() : null;
      try {
        const extra = Object.keys(args).filter((k) => !(k in shape));
        if (extra.length) throw new MellowError(`Unknown field "${extra[0]}". Allowed: ${Object.keys(shape).join(", ") || "(none)"}`);
        const result = await handler(args as z.infer<z.ZodObject<S>>);
        if (id) lane.touchSessions(id);
        lane.logCall({ tool: name, client: client(), task_id: id, ok: true, ms: Math.round(performance.now() - started) });
        return ok(result);
      } catch (e) {
        const msg = e instanceof MellowError || e instanceof Error ? e.message : String(e);
        try {
          lane.logCall({ tool: name, client: client(), task_id: id, ok: false, error: msg, ms: Math.round(performance.now() - started) });
        } catch {}
        return fail(msg);
      }
    });
  }

  // ── Read ──
  tool("get_guide", "Conventions, enums, priority rules and trust levels. Call once at session start.", {}, () => guideMarkdown(lane), { readOnlyHint: true });
  tool("list_projects", "List projects (key, name, repo_path, github). Projects are names that group tasks, like tags; a task can be in several.", {}, () => lane.listProjects(), { readOnlyHint: true });
  tool(
    "list_tasks",
    "Task summaries. Without lane, returns everything except done.",
    {
      lane: z.union([en("lane", LANES), z.array(en("lane", LANES))]).optional(),
      project: z.string().optional().describe("Key or name: tasks in this project (among others)"),
      priority: en("priority", PRIORITIES).optional(),
      has_pr: z.boolean().optional(),
      updated_since: z.string().optional().describe("ISO timestamp"),
    },
    (a) => lane.listTasks(a),
    { readOnlyHint: true },
  );
  tool("get_task", "Full task: goal, done_when, subtasks, links, context, sessions, open proposals.", { id: taskId }, (a) => lane.getTask(a.id), { readOnlyHint: true });
  tool(
    "search",
    "Find tasks by id, title, link URL (PR, Slack permalink) or context text. Call before propose_task.",
    { query: z.string(), include_done: z.boolean().optional() },
    (a) => lane.search(a.query, a.include_done ?? false),
    { readOnlyHint: true },
  );
  tool(
    "get_week_plan",
    "What the user planned to do this week (Mellow's \"This week\"): planned tasks, done ones included, plus unfinished tasks carried over from earlier weeks (carried: true). Read-only: only the user plans.",
    {},
    () => {
      const { week, tasks } = lane.getPlan();
      return { week, tasks };
    },
    { readOnlyHint: true },
  );
  tool("get_inbox", "Open proposals and actionable tasks, grouped by bucket.", { bucket: en("bucket", BUCKETS).optional() }, (a) => lane.getInbox(a.bucket), { readOnlyHint: true });

  // ── Write directly ──
  tool(
    "add_project",
    "Add a project. A project is just a name that groups tasks: give a name alone, or github (owner/repo) and/or repo_path for a repo you code in. Returns the existing project if the name or repo is already tracked, so it is safe to call more than once. You rarely need this: a project name you pass to propose_task is created when the user approves.",
    { github: z.string().optional().describe("owner/repo"), repo_path: z.string().optional().describe("Absolute path of the local checkout"), name: z.string().optional().describe("e.g. \"Billing\" or \"Hiring\""), key: z.string().optional().describe("2–10 letters; picked for you if omitted") },
    (a) => lane.ensureProject(a),
  );
  tool(
    "add_context",
    "Append one fact to a task (< 60 words). Kinds: comment, decision, finding, left_off, question, note.",
    { id: taskId, kind: en("kind", CONTEXT_KINDS), body: z.string(), source, subtask_id: z.number().int().optional() },
    (a) => lane.addContext(a.id, { kind: a.kind, body: a.body, source: a.source, subtask_id: a.subtask_id ?? null }, client()),
  );
  tool(
    "add_link",
    "Attach a link. Adding a URL already on the task updates its state/title.",
    { id: taskId, kind: en("link kind", LINK_KINDS), url: z.string(), title: z.string(), state: en("PR state", PR_STATES).optional() },
    (a) => lane.addLink(a.id, { kind: a.kind, url: a.url, title: a.title, state: a.state ?? undefined }, client(), client()),
  );
  tool(
    "set_subtasks",
    "Add, tick or rename subtasks. Match by id (to rename) or by title. Never deletes.",
    {
      id: taskId,
      subtasks: z.array(
        z.object({
          id: z.number().int().optional(),
          title: z.string(),
          done: z.boolean().optional(),
          owner: en("owner", SUBTASK_OWNERS).optional(),
          notes: z.string().optional(),
          commit: z.string().optional(),
        }),
      ),
    },
    (a) => lane.setSubtasks(a.id, a.subtasks, client()),
  );
  tool(
    "set_next_action",
    "Set who acts next and what. This puts the task in one inbox bucket.",
    { id: taskId, owner: en("owner", NEXT_ACTION_OWNERS), who: z.string().optional(), what: z.string(), bucket: en("bucket", BUCKETS).optional() },
    (a) => lane.setNextAction(a.id, { owner: a.owner, who: a.who ?? null, what: a.what, bucket: a.bucket }, client()),
  );

  // ── Propose ──
  tool(
    "propose_task",
    "Propose a new task for the user to approve. Search first: a link already on a task is rejected.",
    {
      title: z.string().describe("Verb first, < 70 chars"),
      projects: z
        .array(z.string())
        .optional()
        .describe("Projects are names, like tags: one or more existing keys/names or short new names, e.g. [\"Billing\"]. New names are created when approved. Omit if unclear"),
      project: z.string().optional().describe("Same as projects with one name (older clients)"),
      priority: en("priority", PRIORITIES),
      goal: z.string().optional(),
      done_when: z.string().optional(),
      links: z.array(linkShape).optional(),
      subtasks: z.array(z.object({ title: z.string(), owner: en("owner", SUBTASK_OWNERS).optional() })).optional(),
      lane: en("lane", LANES).optional(),
      tags: z.array(z.string()).optional(),
      reason,
      source,
      confidence: en("confidence", CONFIDENCES),
    },
    (a) => lane.proposeTask({ ...a, links: a.links?.map((l) => ({ ...l, state: l.state ?? null })) }, client()),
  );
  tool(
    "propose_change",
    "Propose lane, priority, projects, title, waiting_on, goal or done_when changes for the user to approve. projects sets the whole list of project names.",
    {
      id: taskId,
      changes: z
        .object({
          lane: en("lane", LANES).optional(),
          priority: en("priority", PRIORITIES).optional(),
          projects: z.array(z.string()).optional(),
          project: z.string().optional(),
          title: z.string().optional(),
          waiting_on: z.string().nullable().optional(),
          goal: z.string().optional(),
          done_when: z.string().optional(),
        })
        .loose(),
      reason,
      source,
      confidence: en("confidence", CONFIDENCES),
    },
    (a) => lane.proposeChange(a.id, { changes: a.changes, reason: a.reason, source: a.source, confidence: a.confidence }, client()),
  );
  tool(
    "ask_question",
    "Ask the user a decision. The task lands in Needs input. Stop and wait after asking.",
    { id: taskId, question: z.string(), options: z.array(z.string()).optional() },
    (a) => lane.askQuestion(a.id, { question: a.question, options: a.options ?? null }, client()),
  );

  // ── Sessions ──
  tool(
    "start_session",
    "Call when you start working on a task. Shows 'agent working' in Mellow.",
    { id: taskId, agent: z.string().optional().describe("claude-code or codex (defaults to your client)"), branch: z.string().optional(), subtask_id: z.number().int().optional(), session_ref: z.string().optional() },
    (a) => lane.startSession(a.id, { agent: a.agent ?? client(), branch: a.branch ?? null, subtask_id: a.subtask_id ?? null, session_ref: a.session_ref ?? null }),
  );
  tool(
    "end_session",
    "Call when you stop. Writes a left_off entry and sets the next action.",
    { id: taskId, summary: z.string().describe("What changed"), left_off: z.string().describe("Last commit, what's half done, the very next step (< 60 words)"), next_action: nextAction.optional() },
    (a) => lane.endSession(a.id, { agent: client(), summary: a.summary, left_off: a.left_off, next_action: a.next_action ?? null }),
  );

  // ── Direct tools (hidden unless the user enables them) ──
  const direct = [
    tool(
      "create_task",
      "Create a task directly (only when the user asked you to).",
      { title: z.string(), projects: z.array(z.string()).optional(), project: z.string().optional(), priority: en("priority", PRIORITIES).optional(), lane: en("lane", LANES).optional(), goal: z.string().optional(), done_when: z.string().optional(), links: z.array(linkShape).optional(), reason, source },
      (a) => {
        const { reason: _r, source: _s, ...rest } = a;
        const t = lane.createTask({ ...rest, links: rest.links?.map((l) => ({ ...l, state: l.state ?? null })) }, client());
        return lane.addContext(t.id, { kind: "note", body: a.reason, source: a.source }, client());
      },
    ),
    tool(
      "update_task",
      "Edit a task directly (only when the user asked you to).",
      { id: taskId, changes: z.record(z.string(), z.unknown()), reason, source },
      (a) => {
        lane.updateTask(a.id, a.changes as never, client());
        return lane.addContext(a.id, { kind: "note", body: a.reason, source: a.source }, client());
      },
    ),
    tool("move_task", "Move a task to another lane directly (only when the user asked you to).", { id: taskId, lane: en("lane", LANES), waiting_on: z.string().optional(), reason, source }, (a) => {
      lane.moveTask(a.id, a.lane, client(), a.waiting_on);
      return lane.addContext(a.id, { kind: "note", body: `Moved to ${a.lane}: ${a.reason}`, source: a.source }, client());
    }),
  ];
  let directOn: boolean | null = null;
  const syncDirect = () => {
    const on = lane.getSettings().agent_direct_writes;
    if (on === directOn) return;
    const notify = directOn !== null;
    directOn = on;
    for (const t of direct) (on ? t.enable() : t.disable());
    if (notify && server.isConnected()) server.sendToolListChanged();
  };
  syncDirect();
  const timer = setInterval(syncDirect, 5000);
  timer.unref?.();

  // ── Prompts ──
  for (const p of PROMPTS) {
    const shape: Record<string, z.ZodOptional<z.ZodString>> = {};
    for (const a of p.args) shape[a.name] = z.string().optional();
    server.registerPrompt(p.name, { title: p.title, description: p.description, argsSchema: shape }, (args: Record<string, string | undefined>) => {
      const values: Record<string, string | undefined> = { ...args };
      if (p.args.some((a) => a.name === "since") && !values.since) {
        values.since = lane.getSettings().last_sync_at ?? new Date(Date.now() - 86_400_000).toISOString();
      }
      // Same "about me" and recent dismissals Get updates passes, unless the caller gave their own.
      if (p.args.some((a) => a.name === "about") && !values.about) values.about = aboutArg(lane.getSettings().about_me);
      if (p.args.some((a) => a.name === "feedback") && !values.feedback) values.feedback = feedbackArg(lane.recentFeedback(20));
      if (p.name === "work_on_task" || p.name === "enrich_task") {
        if (!values.id) throw new Error(`${p.name} needs a task id`);
        values.id = values.id.toUpperCase();
      }
      return { description: p.description, messages: [{ role: "user" as const, content: { type: "text" as const, text: renderPrompt(p.name, values) } }] };
    });
  }

  // ── Resources ──
  server.registerResource("guide", `${APP_SLUG}://guide`, { title: "Conventions", mimeType: "text/markdown" }, (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: guideMarkdown(lane) }] }));
  server.registerResource("inbox", `${APP_SLUG}://inbox`, { title: "Inbox", mimeType: "application/json" }, (uri) => ({ contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(lane.getInbox(), null, 1) }] }));
  server.registerResource(
    "task",
    new ResourceTemplate(`${APP_SLUG}://task/{id}`, {
      list: () => ({ resources: lane.listTasks({ lane: ["in_progress", "waiting"] }).map((t) => ({ uri: `${APP_SLUG}://task/${t.id}`, name: `${t.id} ${t.title}`, mimeType: "text/markdown" })) }),
    }),
    { title: "Task", mimeType: "text/markdown" },
    (uri, vars) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: taskMarkdown(lane.getTask(String(vars.id))) }] }),
  );

  return server;
}
