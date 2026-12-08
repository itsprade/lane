// EngineExtras (packages/core/src/engine-api.ts): environment, sync, prompts, hand-off, MCP install.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AGENTS, APP_NAME, APP_SLUG, assertEnum, MellowError, parsePrUrl, type AgentName, type EngineExtras, type EnvInfo, type SignInTarget, type MellowService, type Task } from "@mellow/core";
import { aboutArg, feedbackArg, PROMPTS, renderPrompt } from "@mellow/prompts";
import {
  AGENT_BIN,
  AGENT_LABEL,
  claudeAddArgv,
  codexConfigPath,
  codexHasMellow,
  defaultRunner,
  displayCommand,
  EnrichRunner,
  fetchLogin,
  fetchOrgs,
  formatLeads,
  GITHUB_DAYS,
  handoffScript,
  resumeScript,
  mcpCommands,
  agentConnectors,
  agentSignedIn,
  mcpInstalled,
  type PromptInput,
  scanRepos,
  SyncController,
  terminalCommand,
  which,
  type McpLaunch,
  type Runner,
} from "@mellow/sync";

/** What agents should launch: MELLOW_MCP_PATH, the compiled binary itself, or `bun main.ts` in dev. */
export function mcpLaunch(): McpLaunch {
  const env: Record<string, string> = process.env.MELLOW_DB ? { MELLOW_DB: process.env.MELLOW_DB } : {};
  if (process.env.MELLOW_MCP_PATH) return { command: process.env.MELLOW_MCP_PATH, args: [], env };
  const compiled = import.meta.path.startsWith("/$bunfs") || import.meta.url.includes("$bunfs") || /[/\\]~BUN[/\\]/.test(import.meta.path);
  if (compiled) return { command: process.execPath, args: [], env };
  // Prefer the PATH symlink (e.g. /opt/homebrew/bin/bun) over the versioned Cellar path.
  return { command: which("bun") ?? process.execPath, args: [join(import.meta.dir, "main.ts")], env };
}

const expandHome = (p: string) => p.replace(/^~(?=\/|$)/, homedir());

/** The task's project folder, if Mellow knows one and it exists on this Mac. */
/**
 * Which project's code a task is about. Projects are tags, so this is the first of the task's
 * projects with a folder on this Mac, else the project whose GitHub repo matches a linked PR,
 * else the first with a GitHub repo, else the first project.
 */
export function codeProjectFor(lane: MellowService, task: Pick<Task, "project" | "projects" | "links">): string | null {
  const keys = task.projects.map((p) => p.key);
  const withFolder = keys.find((k) => projectFolder(lane, k));
  if (withFolder) return withFolder;
  const all = lane.listProjects();
  for (const l of task.links ?? []) {
    const repo = parsePrUrl(l.url)?.repo?.toLowerCase();
    const p = repo ? all.find((x) => x.github?.toLowerCase() === repo) : undefined;
    if (p) return p.key;
  }
  return keys.find((k) => all.find((x) => x.key === k)?.github) ?? task.project ?? null;
}

export function projectFolder(lane: MellowService, projectKey: string | null): string | null {
  const own = projectKey ? lane.getProject(projectKey)?.repo_path : null;
  return own && existsSync(own) ? own : null;
}

/** Mellow's agent home (~/Mellow by default), with an up-to-date map of the user's projects. */
export function agentHome(lane: MellowService): string {
  const dir = expandHome(lane.getSettings().agent_home || "~/Mellow");
  mkdirSync(dir, { recursive: true });
  const map = agentHomeGuide(lane, dir);
  for (const f of ["CLAUDE.md", "AGENTS.md"]) {
    const p = join(dir, f);
    if (!existsSync(p) || readFileSync(p, "utf8") !== map) writeFileSync(p, map);
  }
  return dir;
}

/** Where new clones go: next to the user's other projects when they share a folder, else the agent home. */
export function cloneFolder(lane: MellowService, home: string): string {
  const paths = lane
    .listProjects()
    .map((p) => p.repo_path?.replace(/\/+$/, ""))
    .filter((p): p is string => !!p && existsSync(p));
  if (paths.length < 2) return home;
  const parts = paths.map((p) => p.split("/"));
  const out: string[] = [];
  for (let i = 0; parts.every((p) => p[i] !== undefined && p[i] === parts[0]![i]); i++) out.push(parts[0]![i]!);
  const parent = out.join("/");
  // Never the home folder or a top-level folder like /Users: too broad to be "where my code lives".
  return parent.split("/").length > 2 && parent !== homedir() && !paths.includes(parent) ? parent : home;
}

/** The instructions file agents read when they start in the agent home. */
export function agentHomeGuide(lane: MellowService, dir: string): string {
  const rows = lane.listProjects().map((p) => {
    const where = p.repo_path && existsSync(p.repo_path) ? `\`${p.repo_path}\`` : "not on this Mac yet";
    return `- **${p.name}** (\`${p.key}\`)${p.github ? ` · github \`${p.github}\`` : ""} · ${where}`;
  });
  return `# ${APP_NAME} workspace

${APP_NAME} opens your agent here when a task has no code folder. This file is rewritten by ${APP_NAME}; don't edit it.

## Projects
${rows.length ? rows.join("\n") : "- (none yet)"}

## Working on a task
- Call \`get_task\` first. If the task belongs to a project above, \`cd\` into its folder.
- If its repo is "not on this Mac yet", clone it into \`${cloneFolder(lane, dir)}/<repo>\` with \`gh repo clone owner/repo\`, then call \`add_project\` with \`github\` and \`repo_path\` so ${APP_NAME} remembers where it is. Don't ask where to clone.
- For work that isn't about one repo, stay here or go where the task says.
`;
}

/** Where hand-offs and Enrich start: the project's folder, else Mellow's agent home. */
export function pickHandoffFolder(lane: MellowService, projectKey: string | null): { path: string; from: "project" | "home" } {
  const own = projectFolder(lane, projectKey);
  return own ? { path: own, from: "project" } : { path: agentHome(lane), from: "home" };
}

/** Extra line for agent prompts when the task's repo isn't on this Mac. */
export function missingRepoNote(lane: MellowService, projectKey: string | null): string {
  const p = projectKey ? lane.getProject(projectKey) : null;
  if (!p || projectFolder(lane, p.key) || !p.github) return "";
  const into = join(cloneFolder(lane, expandHome(lane.getSettings().agent_home || "~/Mellow")), p.github.split("/")[1]!);
  return `\n\n${p.name}'s repo (${p.github}) isn't on this Mac yet. Clone it with \`gh repo clone ${p.github} ${into}\`, then call add_project with github "${p.github}" and repo_path "${into}".`;
}

export function handoffDir(): string {
  return join(homedir(), "Library", "Application Support", APP_NAME, "handoff");
}

function pruneOldScripts(dir: string, maxAgeMs = 7 * 86_400_000) {
  try {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (f.endsWith(".command") && Date.now() - statSync(p).mtimeMs > maxAgeMs) unlinkSync(p);
    }
  } catch {}
}

/** The Terminal script for a sign-in: run the CLI's login, then say what to do next. */
export { agentSignedIn };

export function signInScript(label: string, argv: string[]): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return [
    "#!/bin/zsh -l",
    "clear",
    `echo ${q(`Signing in to ${label}. Your browser will open; finish there.`)}`,
    "echo",
    argv.map(q).join(" "),
    "echo",
    `echo ${q(`Done. Close this window and go back to ${APP_NAME}.`)}`,
    "",
  ].join("\n");
}

/** The headless agent's instructions for one Get updates run: bootstrap on the first run, morning_sync after. */
export function syncPrompt(lane: MellowService, input: PromptInput): string {
  const { sources, about_me } = lane.getSettings();
  const list = formatLeads(input.leads);
  const extra = { about: aboutArg(about_me), feedback: feedbackArg(lane.recentFeedback(20)) };
  const body = input.first ? renderPrompt("bootstrap", { days: GITHUB_DAYS, leads: list, ...extra }) : renderPrompt("morning_sync", { since: input.since, leads: list, ...extra });
  const notes: string[] = [];
  // Slack / meetings follow Mellow's settings, and only through connectors the agent actually has.
  const off = [!sources.slack && "Slack", !sources.meetings && "meeting notes"].filter(Boolean) as string[];
  if (off.length) notes.push(`The user turned off ${off.join(" and ")} in Mellow's settings: skip ${off.length > 1 ? "them" : "it"}.`);
  const label = AGENT_LABEL[input.agent];
  const missing = input.missing.map((k) => (k === "slack" ? "Slack" : "meeting notes"));
  if (missing.length) {
    notes.push(
      `${missing.join(" and ")} ${missing.length > 1 ? "aren't" : "isn't"} connected in ${label} (no MCP connector for ${missing.length > 1 ? "them" : "it"}). Skip ${missing.length > 1 ? "them" : "it"}: don't guess or search for other ways in. Say so in your summary.`,
    );
  }
  return notes.length ? `${body}\n\n${notes.join("\n")}` : body;
}

export function createExtras(lane: MellowService, emit: (event: string, data: unknown) => void, opts: { run?: Runner } = {}): EngineExtras {
  const run = opts.run ?? defaultRunner;
  const bins = () => ({ gh: which("gh"), git: which("git"), claude: which("claude"), codex: which("codex") });

  const sync = new SyncController({
    lane,
    run,
    bins,
    emit: (s) => emit("sync", s),
    prompt: (input) => syncPrompt(lane, input),
    connectors: (agent, bin) => agentConnectors(agent, bin, run),
  });

  const enrich = new EnrichRunner({
    lane,
    run,
    bins,
    prompt: (id) =>
      renderPrompt("enrich_task", { id }) + missingRepoNote(lane, codeProjectFor(lane, lane.getTask(id))) + "\n\nWork only on this task. Use the tools you have; skip any source you can't reach.",
    cwd: (id) => pickHandoffFolder(lane, codeProjectFor(lane, lane.getTask(id))).path,
    onChange: () => emit("enrich", enrich.running()),
  });

  const handoffPrompt = (taskId: string, subtaskId?: number | null): string => {
    const task = lane.getTask(taskId);
    let subtask: string | undefined;
    if (subtaskId != null) {
      const st = task.subtasks.find((s) => s.id === subtaskId);
      if (!st) throw new MellowError(`Subtask ${subtaskId} is not on ${task.id}`, "not_found");
      subtask = `"${st.title}"`;
    }
    return renderPrompt("work_on_task", { id: task.id, subtask }) + missingRepoNote(lane, codeProjectFor(lane, task));
  };

  /** Claude Code goes to the Claude app when that's the chosen place to open agents. */
  const inClaudeApp = (agent: AgentName) => agent === "claude-code" && lane.getSettings().terminal === "claude-app";

  const copyToClipboard = async (text: string) => {
    const p = Bun.spawn(["/usr/bin/pbcopy"], { stdin: new Blob([text]) });
    await p.exited;
  };

  /** Opens an existing Claude Code conversation in the Claude app (`claude --desktop --resume <id>`). */
  const resumeInClaudeApp = async (bin: string, cwd: string, ref: string) => {
    const r = await run([bin, "--desktop", "--resume", ref], { cwd, timeoutMs: 30_000 });
    if (r.code !== 0) throw new MellowError(`Couldn't open the session in the Claude app: ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
  };

  /** Starts a new Code session in the Claude app, in this folder, with the prompt filled in (you press Send). */
  const newInClaudeApp = async (folder: string, prompt: string): Promise<string> => {
    const url = `claude://code/new?${new URLSearchParams({ folder, q: prompt })}`;
    const r = await run(["/usr/bin/open", url], { timeoutMs: 15_000 });
    if (r.code !== 0) throw new MellowError(`Couldn't open the Claude app: ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
    return url;
  };

  /** Writes a .command script and runs the terminal template on it. */
  const openInTerminal = async (taskId: string, script: string): Promise<{ script_path: string; command: string }> => {
    const dir = handoffDir();
    mkdirSync(dir, { recursive: true });
    pruneOldScripts(dir);
    const script_path = join(dir, `${taskId}-resume-${Date.now()}.command`);
    writeFileSync(script_path, script, { mode: 0o755 });
    chmodSync(script_path, 0o755);
    const command = terminalCommand(lane.getSettings().terminal_template, script_path);
    const r = await run(["/bin/sh", "-c", command], { timeoutMs: 15_000 });
    if (r.code !== 0) throw new MellowError(`Couldn't open the terminal (${command}): ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
    return { script_path, command };
  };

  return {
    async env(): Promise<EnvInfo> {
      const b = bins();
      const launch = mcpLaunch();
      const [ghUser, claudeMcp, codexMcp, claudeIn, codexIn] = await Promise.all([
        b.gh ? run([b.gh, "api", "user", "--jq", ".login"], { timeoutMs: 10_000 }).then((r) => (r.code === 0 ? r.stdout.trim() || null : null)) : null,
        mcpInstalled("claude-code", b.claude, run),
        mcpInstalled("codex", b.codex, run),
        agentSignedIn("claude-code", b.claude, run),
        agentSignedIn("codex", b.codex, run),
      ]);
      return {
        claude: b.claude,
        codex: b.codex,
        gh: b.gh,
        gh_user: ghUser,
        git: b.git,
        mellow_mcp_path: displayCommand(launch),
        mcp_installed: { "claude-code": claudeMcp, codex: codexMcp },
        signed_in: { "claude-code": claudeIn, codex: codexIn },
        db_path: lane.db.$client.filename,
      };
    },

    async scanRepos(dirs?: string[]) {
      return scanRepos({ dirs: dirs?.length ? dirs : lane.getSettings().scan_dirs, run, git: which("git"), projects: lane.listProjects() });
    },

    startSync: (o) => sync.start(o ?? {}),
    cancelSync: () => {
      enrich.stopAll();
      return sync.cancel();
    },
    enrichTask: (id) => enrich.start(id),
    enrichState: () => enrich.running(),
    syncState: () => sync.get(),

    listPrompts: () => PROMPTS.map((p) => ({ name: p.name, title: p.title, description: p.description, args: p.args })),
    renderPrompt: (name, values = {}) => renderPrompt(name, values),
    handoffPrompt,

    async macUserName() {
      const r = await run(["/usr/bin/id", "-F"], { timeoutMs: 5_000 }).catch(() => null);
      const name = r?.code === 0 ? r.stdout.trim() : "";
      return name || null;
    },

    async githubAccounts() {
      const gh = which("gh");
      if (!gh) return { login: lane.getSettings().github_login, orgs: [] };
      const [login, orgs] = await Promise.all([fetchLogin(run, gh).catch(() => null), fetchOrgs(run, gh).catch(() => [] as string[])]);
      if (login && login !== lane.getSettings().github_login) lane.setSetting("github_login", login);
      return { login: login ?? lane.getSettings().github_login, orgs };
    },

    handoffFolder(taskId) {
      return pickHandoffFolder(lane, codeProjectFor(lane, lane.getTask(taskId)));
    },

    async continueAfterAnswer(questionId) {
      const c = lane.questionContinuation(questionId);
      if (!c) return { continued: null };
      const { session: s, prompt } = c;
      const agent = (AGENTS as readonly string[]).includes(s.agent) ? (s.agent as AgentName) : null;
      if (!agent || !s.session_ref || !s.cwd || !existsSync(s.cwd)) return { continued: null };
      const bin = which(AGENT_BIN[agent]);
      if (!bin) return { continued: null };
      if (s.kind === "enrich") {
        // Don't block the answer on the run: it may be waiting for the earlier run to finish.
        void enrich.resume(s.task_id, s.id, agent, s.session_ref, s.cwd, prompt).catch((e) => {
          try {
            lane.addContext(s.task_id, { kind: "note", body: `Couldn't carry on after your answer: ${e instanceof Error ? e.message : String(e)}`, source: { title: AGENT_LABEL[agent] } }, "lane");
          } catch {}
        });
        return { continued: "background", agent };
      }
      if (inClaudeApp(agent)) {
        // The app can't take a message from outside, so the answer goes on the clipboard to paste.
        await resumeInClaudeApp(bin, s.cwd, s.session_ref);
        await copyToClipboard(prompt);
        lane.resumeSession(s.id);
        return { continued: "app", agent };
      }
      await openInTerminal(s.task_id, resumeScript(s.cwd, agent, bin, s.session_ref, prompt));
      lane.resumeSession(s.id);
      return { continued: "terminal", agent };
    },

    async launchHandoff(taskId, agent, subtaskId) {
      assertEnum("agent", agent, AGENTS);
      const task = lane.getTask(taskId);
      const repo = pickHandoffFolder(lane, codeProjectFor(lane, task)).path;
      const bin = which(AGENT_BIN[agent]);
      if (!bin) throw new MellowError(`${AGENT_LABEL[agent]} CLI (${AGENT_BIN[agent]}) not found on PATH. Install it first.`);
      const prompt = handoffPrompt(task.id, subtaskId);
      // Same task, same agent: carry on its last conversation so it keeps everything it already learned.
      const prev = lane.lastResumableSession(task.id, agent, subtaskId ?? null);
      const canResume = !!prev?.session_ref && !!prev.cwd && existsSync(prev.cwd) && !enrich.running().some((j) => j.task_id === task.id);
      if (inClaudeApp(agent)) {
        if (canResume) {
          await resumeInClaudeApp(bin, prev!.cwd!, prev!.session_ref!);
          await copyToClipboard(prompt);
          lane.resumeSession(prev!.id);
          return { session_id: prev!.id, prompt, script_path: "", command: `claude --desktop --resume ${prev!.session_ref}`, resumed: true, in_app: true, copied: true };
        }
        // A new app session: Mellow can't choose its id, so its follow-ups come back as notes.
        const command = await newInClaudeApp(repo, prompt);
        const session_id = lane.handoffSession(task.id, agent, subtaskId ?? null, { cwd: repo, kind: "handoff" });
        return { session_id, prompt, script_path: "", command, in_app: true };
      }
      if (canResume && prev?.cwd) {
        const r = await openInTerminal(task.id, resumeScript(prev.cwd, agent, bin, prev.session_ref, prompt));
        lane.resumeSession(prev.id);
        return { session_id: prev.id, prompt, ...r, resumed: true };
      }
      const dir = handoffDir();
      mkdirSync(dir, { recursive: true });
      pruneOldScripts(dir);
      const script_path = join(dir, `${task.id}-${Date.now()}.command`);
      // Start Claude Code with a session id Mellow knows, so "Open" can resume this exact conversation later.
      let ref: string | null = null;
      if (agent === "claude-code") {
        const help = await run([bin, "--help"], { timeoutMs: 10_000 }).catch(() => null);
        if (help && `${help.stdout}${help.stderr}`.includes("--session-id")) ref = crypto.randomUUID();
      }
      writeFileSync(script_path, handoffScript(repo, bin, prompt, ref ? ["--session-id", ref] : []), { mode: 0o755 });
      chmodSync(script_path, 0o755);
      const command = terminalCommand(lane.getSettings().terminal_template, script_path);
      const r = await run(["/bin/sh", "-c", command], { timeoutMs: 15_000 });
      if (r.code !== 0) throw new MellowError(`Couldn't open the terminal (${command}): ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
      const session_id = lane.handoffSession(task.id, agent, subtaskId ?? null, { session_ref: ref, cwd: repo, kind: "handoff" });
      return { session_id, prompt, script_path, command };
    },

    async openSession(sessionId) {
      const s = lane.getSession(sessionId);
      const agent = (AGENTS as readonly string[]).includes(s.agent) ? (s.agent as AgentName) : null;
      if (!agent) throw new MellowError(`${s.agent} sessions can't be reopened from Mellow.`);
      const bin = which(AGENT_BIN[agent]);
      if (!bin) throw new MellowError(`${AGENT_LABEL[agent]} isn't installed on this Mac.`);
      const cwd = s.cwd ?? pickHandoffFolder(lane, codeProjectFor(lane, lane.getTask(s.task_id))).path;
      if (!existsSync(cwd)) throw new MellowError(`The folder this ran in is gone: ${cwd}`);
      if (inClaudeApp(agent) && s.session_ref) {
        await resumeInClaudeApp(bin, cwd, s.session_ref);
        return { exact: true };
      }
      const dir = handoffDir();
      mkdirSync(dir, { recursive: true });
      const script_path = join(dir, `${s.task_id}-resume-${Date.now()}.command`);
      writeFileSync(script_path, resumeScript(cwd, agent, bin, s.session_ref), { mode: 0o755 });
      chmodSync(script_path, 0o755);
      const command = terminalCommand(lane.getSettings().terminal_template, script_path);
      const r = await run(["/bin/sh", "-c", command], { timeoutMs: 15_000 });
      if (r.code !== 0) throw new MellowError(`Couldn't open the terminal (${command}): ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
      return { exact: !!s.session_ref };
    },

    mcpCommands: () => mcpCommands(mcpLaunch()),

    async agentConnectors(agent: AgentName) {
      assertEnum("agent", agent, AGENTS);
      return agentConnectors(agent, bins()[agent === "codex" ? "codex" : "claude"], run);
    },

    async signIn(target: SignInTarget) {
      assertEnum("target", target, ["claude-code", "codex", "github"] as const);
      const b = bins();
      const spec =
        target === "github"
          ? { bin: b.gh, label: "GitHub", args: ["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"], missing: "GitHub CLI (gh) isn't installed. Run: brew install gh" }
          : target === "codex"
            ? { bin: b.codex, label: "Codex", args: ["login"], missing: "Codex isn't installed on this Mac." }
            : { bin: b.claude, label: "Claude Code", args: ["auth", "login"], missing: "Claude Code isn't installed on this Mac." };
      if (!spec.bin) throw new MellowError(spec.missing);
      const dir = handoffDir();
      mkdirSync(dir, { recursive: true });
      pruneOldScripts(dir);
      const script_path = join(dir, `sign-in-${target}-${Date.now()}.command`);
      writeFileSync(script_path, signInScript(spec.label, [spec.bin, ...spec.args]), { mode: 0o755 });
      chmodSync(script_path, 0o755);
      const command = terminalCommand(lane.getSettings().terminal_template, script_path);
      const r = await run(["/bin/sh", "-c", command], { timeoutMs: 15_000 });
      if (r.code !== 0) throw new MellowError(`Couldn't open the terminal (${command}): ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
    },

    async installMcp(agent: AgentName) {
      assertEnum("agent", agent, AGENTS);
      const launch = mcpLaunch();
      if (agent === "codex") {
        const p = codexConfigPath();
        let cur = existsSync(p) ? readFileSync(p, "utf8") : "";
        // Before the rename to Mellow the server was [mcp_servers.lane]; it points at an app that's gone.
        const legacy = dropCodexServer(cur, "lane");
        if (legacy !== cur) writeFileSync(p, (cur = legacy));
        if (codexHasMellow(cur)) return { ok: true, output: `${p} already has [mcp_servers.mellow]` };
        mkdirSync(dirname(p), { recursive: true });
        const block = mcpCommands(launch).codex_toml;
        appendFileSync(p, `${cur && !cur.endsWith("\n") ? "\n" : ""}${cur ? "\n" : ""}${block}\n`);
        return { ok: true, output: `Added to ${p}:\n${block}` };
      }
      const claude = which("claude");
      if (!claude) return { ok: false, output: "Claude Code CLI (claude) not found on PATH. Install it, then try again." };
      // Before the rename to Mellow the server was "lane"; it points at an app that's gone. Ignore "not found".
      await run([claude, "mcp", "remove", "lane", "--scope", "user"], { timeoutMs: 30_000 }).catch(() => null);
      let r = await run(claudeAddArgv(claude, launch), { timeoutMs: 30_000 });
      let out = `${r.stdout}${r.stderr}`.trim();
      if (r.code !== 0 && /already exists/i.test(out)) {
        // Re-register so a moved app or a new path takes effect.
        const rm = await run([claude, "mcp", "remove", APP_SLUG, "--scope", "user"], { timeoutMs: 30_000 });
        r = await run(claudeAddArgv(claude, launch), { timeoutMs: 30_000 });
        out = [`${rm.stdout}${rm.stderr}`.trim(), `${r.stdout}${r.stderr}`.trim()].filter(Boolean).join("\n");
      }
      return { ok: r.code === 0, output: out || (r.code === 0 ? "Registered" : `claude exited with code ${r.code}`) };
    },
  };
}

/** A Codex config.toml without the `[mcp_servers.<name>]` table (header up to the next table). */
export function dropCodexServer(toml: string, name: string): string {
  // Also its sub-tables, e.g. [mcp_servers.lane.env].
  const head = new RegExp(`^\\s*\\[\\s*mcp_servers\\.(?:${name}|"${name}"|'${name}')(?:\\.[^\\]]+)?\\s*\\]\\s*$`);
  const out: string[] = [];
  let skipping = false;
  for (const line of toml.split("\n")) {
    if (head.test(line)) skipping = true;
    else if (skipping && /^\s*\[/.test(line)) skipping = false;
    if (!skipping) out.push(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
