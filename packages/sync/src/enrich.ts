// "Enrich" on a task: runs the user's agent headless with the enrich_task prompt, one task at a time.
// The agent writes through Mellow's MCP tools (links, context, subtasks, proposals), so the task page
// updates on its own; this only tracks which tasks are being worked on and records failures.
import type { AgentName, EnrichJob, MellowService } from "@mellow/core";
import { AGENT_LABEL, agentArgv, codexSessionId, formatAgentLine, mcpInstalled } from "./agent.ts";
import { bunSpawner, explainAgentFailure, type AgentProcess, type Spawner } from "./controller.ts";
import type { Runner } from "./run.ts";

export type EnrichDeps = {
  lane: MellowService;
  run: Runner;
  bins: () => { claude: string | null; codex: string | null };
  /** enrich_task prompt for a task id. */
  prompt: (taskId: string) => string;
  /** Folder the agent starts in (the task's code folder when there is one). */
  cwd: (taskId: string) => string;
  spawn?: Spawner;
  /** Called when a job starts or ends. */
  onChange?: () => void;
};

export const ENRICH_ACTOR = "mellow";

export class EnrichRunner {
  private jobs = new Map<string, EnrichJob & { child: AgentProcess }>();
  private finished = new Map<string, Promise<void>>();

  constructor(private readonly deps: EnrichDeps) {}

  running(): EnrichJob[] {
    return [...this.jobs.values()].map(({ child: _c, ...j }) => j);
  }

  /** Resolves when that task's run has ended (tests). */
  whenDone(taskId: string): Promise<void> {
    return this.finished.get(taskId.toUpperCase()) ?? Promise.resolve();
  }

  private async ready(agent: AgentName): Promise<{ bin: string; help: string }> {
    const label = AGENT_LABEL[agent];
    const bin = agent === "claude-code" ? this.deps.bins().claude : this.deps.bins().codex;
    if (!bin) throw new Error(`${label} isn't installed on this Mac.`);
    if (!(await mcpInstalled(agent, bin, this.deps.run))) throw new Error(`${label} isn't connected to Mellow yet. Connect it in Settings.`);
    const r = await this.deps.run(agent === "claude-code" ? [bin, "--help"] : [bin, "exec", "--help"], { timeoutMs: 10_000 });
    return { bin, help: r.stdout + r.stderr };
  }

  /**
   * Carries on an earlier background run in the same conversation (`--resume <id>`) with a new message,
   * e.g. the user's answer to the question it asked. If that run is still going, this waits for it to end.
   */
  async resume(taskId: string, sessionId: number, agent: AgentName, ref: string, cwd: string, prompt: string): Promise<void> {
    const id = taskId.toUpperCase();
    if (this.jobs.has(id)) await this.whenDone(id);
    if (this.jobs.has(id)) return;
    const { bin, help } = await this.ready(agent);
    const child = (this.deps.spawn ?? bunSpawner)(agentArgv(agent, bin, prompt, help, null, ref), cwd);
    this.deps.lane.resumeSession(sessionId);
    this.jobs.set(id, { task_id: id, agent, started_at: new Date().toISOString(), child });
    this.deps.onChange?.();
    this.finished.set(id, this.watch(id, agent, child, sessionId, ref));
  }

  /** Starts the agent for this task. Throws with a plain reason when it can't start. */
  async start(taskId: string): Promise<EnrichJob[]> {
    const { lane } = this.deps;
    const task = lane.getTask(taskId);
    if (this.jobs.has(task.id)) return this.running();
    const agent = lane.getSettings().default_agent;
    const { bin, help: helpText } = await this.ready(agent);
    const help = { stdout: helpText, stderr: "" };
    // A known session id (Claude Code) so the run can be reopened later from Mellow.
    const ref = agent === "claude-code" && (help.stdout + help.stderr).includes("--session-id") ? crypto.randomUUID() : null;
    const argv = agentArgv(agent, bin, this.deps.prompt(task.id), help.stdout + help.stderr, ref);
    const cwd = this.deps.cwd(task.id);
    const child = (this.deps.spawn ?? bunSpawner)(argv, cwd);
    const sessionId = lane.handoffSession(task.id, agent, null, { session_ref: ref, cwd, kind: "enrich" });
    this.jobs.set(task.id, { task_id: task.id, agent, started_at: new Date().toISOString(), child });
    this.deps.onChange?.();
    this.finished.set(task.id, this.watch(task.id, agent, child, sessionId, ref));
    return this.running();
  }

  private async watch(taskId: string, agent: AgentName, child: AgentProcess, sessionId: number, ref: string | null): Promise<void> {
    const tail: string[] = [];
    let known = !!ref;
    try {
      for await (const line of child.lines) {
        if (!known) {
          const id = codexSessionId(line);
          if (id) {
            known = true;
            try {
              this.deps.lane.setSessionRef(sessionId, id);
            } catch {}
          }
        }
        for (const l of formatAgentLine(line)) {
          tail.push(l);
          if (tail.length > 20) tail.shift();
        }
      }
      const code = await child.exited;
      const failure = explainAgentFailure(AGENT_LABEL[agent], agent, tail, code);
      if (failure) {
        try {
          this.deps.lane.addContext(taskId, { kind: "note", body: `Couldn't add details: ${failure}`, source: { title: AGENT_LABEL[agent] } }, ENRICH_ACTOR);
        } catch {}
      }
    } finally {
      try {
        this.deps.lane.closeSession(sessionId);
      } catch {}
      this.jobs.delete(taskId);
      this.deps.onChange?.();
    }
  }

  stopAll() {
    for (const j of this.jobs.values()) j.child.kill();
  }
}
