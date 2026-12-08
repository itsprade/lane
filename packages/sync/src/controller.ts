// "Get updates" orchestration: fast pass, then the user's agent headless (deep pass).
import { homedir } from "node:os";
import { foundFromProposal, IDLE_SYNC, type AgentConnectors, type AgentName, type MellowService, type Proposal, type SyncFound, type SyncSource, type SyncSourceStatus, type SyncState } from "@mellow/core";
import { AGENT_LABEL, agentArgv, agentSignedIn, formatAgentLine, mcpInstalled } from "./agent.ts";
import { missingSources, sourceLabel } from "./connectors.ts";
import { fastPass, GIT_ACTOR, GITHUB_ACTOR, GITHUB_DAYS, type Lead } from "./fastpass.ts";
import { childEnv, type Runner } from "./run.ts";

export const LOG_LINES = 200;

/** Minimal handle on a spawned child, so tests can fake it. */
export type AgentProcess = { lines: AsyncIterable<string>; exited: Promise<number>; kill: (signal?: number | NodeJS.Signals) => void };
export type Spawner = (argv: string[], cwd: string) => AgentProcess;

export type PromptInput = {
  since: string;
  first: boolean;
  leads: Lead[];
  /** The agent that runs (the default one, or the other when the default isn't ready). */
  agent: AgentName;
  /** Sources on in Mellow that the agent has no connector for: it should skip them, not guess. */
  missing: ("slack" | "meetings")[];
};

/** Why an agent can't run yet; null when it's ready. */
type NotReady = { kind: "install" | "connect" | "sign_in"; why: string } | null;

export type SyncDeps = {
  lane: MellowService;
  emit: (state: SyncState) => void;
  run: Runner;
  /** Absolute paths, or null when not installed. */
  bins: () => { gh: string | null; git: string | null; claude: string | null; codex: string | null };
  /**
   * The agent's instructions: `bootstrap` on the first run, `morning_sync` after that.
   * `leads` is the new work the fast pass found; the agent turns it into tasks.
   */
  prompt: (input: PromptInput) => string;
  /** The agent's own MCP servers (Slack, meeting notes…). Optional: without it nothing is skipped. */
  connectors?: (agent: AgentName, bin: string) => Promise<AgentConnectors>;
  spawn?: Spawner;
  pollMs?: number;
  throttleMs?: number;
};

async function* readLines(stream: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, i);
      buf = buf.slice(i + 1);
    }
  }
  if (buf) yield buf;
}

async function* merge(...its: AsyncIterable<string>[]): AsyncIterable<string> {
  const queue: string[] = [];
  const w: { wake: (() => void) | null } = { wake: null };
  let open = its.length;
  for (const it of its) {
    void (async () => {
      try {
        for await (const l of it) {
          queue.push(l);
          w.wake?.();
        }
      } catch {}
      open--;
      w.wake?.();
    })();
  }
  while (open > 0 || queue.length) {
    if (queue.length) yield queue.shift()!;
    else await new Promise<void>((r) => (w.wake = r));
    w.wake = null;
  }
}

export const bunSpawner: Spawner = (argv, cwd) => {
  const p = Bun.spawn(argv, { cwd, env: childEnv(), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  return { lines: merge(readLines(p.stdout), readLines(p.stderr)), exited: p.exited, kill: (s) => p.kill(s as number) };
};

const SOURCE_ORDER: SyncSource[] = ["github", "local_repos", "agent"];

export class SyncController {
  private state: SyncState = structuredClone(IDLE_SYNC);
  private child: AgentProcess | null = null;
  private cancelled = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastEmit = 0;
  private done: Promise<void> = Promise.resolve();

  constructor(private readonly deps: SyncDeps) {}

  get(): SyncState {
    return structuredClone(this.state);
  }

  /** Resolves when the current run has finished (for tests and shutdown). */
  whenDone(): Promise<void> {
    return this.done;
  }

  start(opts: { deep?: boolean } = {}): SyncState {
    if (this.state.running) return this.get();
    const settings = this.deps.lane.getSettings();
    const deep = opts.deep ?? settings.deep_sync;
    const agent: AgentName = settings.default_agent;
    const label = AGENT_LABEL[agent];
    const off = (on: boolean, why: string, next: string | null): Pick<SyncSourceStatus, "state" | "detail"> => (on ? { state: "next", detail: next } : { state: "skipped", detail: why });
    // Slack and meeting notes aren't sources Mellow reads: the agent reads them through its own
    // connectors during the deep pass, so they show up in the agent row, not as rows of their own.
    const sources: SyncSourceStatus[] = [
      { source: "github", label: "GitHub", ...off(settings.sources.github, "Off in Settings", null) },
      { source: "local_repos", label: "Local repos", ...off(settings.sources.local_repos, "Off in Settings", null) },
      { source: "agent", label, ...off(deep, "Off in Settings: only tasks you already have were updated", agentDetail(settings.sources)) },
    ];
    this.cancelled = false;
    this.state = { running: true, deep, started_at: this.deps.lane.iso(), finished_at: null, progress: 0, sources, found: [], log: [], error: null, action: null };
    this.emit(true);
    // First run looks back over the whole GitHub window; later runs cover what changed since the last one.
    const first = !settings.last_sync_at;
    const since = settings.last_sync_at ?? new Date(this.deps.lane.now().getTime() - GITHUB_DAYS * 86_400_000).toISOString();
    this.done = this.run(agent, since, first, settings.sources).catch((e: Error) => {
      this.state.error = e.message;
    }).finally(() => this.finish());
    return this.get();
  }

  cancel(): SyncState {
    if (!this.state.running) return this.get();
    this.cancelled = true;
    this.log("Cancelled");
    if (this.child) {
      const c = this.child;
      c.kill("SIGTERM");
      setTimeout(() => c.kill("SIGKILL"), 3000).unref?.();
    }
    this.emit(true);
    return this.get();
  }

  // ───────────────────────────── internals ─────────────────────────────

  private setSource(source: SyncSource, patch: Partial<SyncSourceStatus>) {
    this.state.sources = this.state.sources.map((s) => (s.source === source ? { ...s, ...patch } : s));
    this.state.sources.sort((a, b) => SOURCE_ORDER.indexOf(a.source) - SOURCE_ORDER.indexOf(b.source));
    this.emit();
  }

  private log(line: string) {
    this.state.log.push(line);
    if (this.state.log.length > LOG_LINES) this.state.log.splice(0, this.state.log.length - LOG_LINES);
    this.emit();
  }

  private addFound(f: SyncFound) {
    if (f.proposal_id != null && this.state.found.some((x) => x.proposal_id === f.proposal_id)) return;
    this.state.found.push(f);
    this.emit();
  }

  private emit(now = false) {
    const throttle = this.deps.throttleMs ?? 150;
    const send = () => {
      this.timer = null;
      this.lastEmit = Date.now();
      this.deps.emit(this.get());
    };
    if (now || throttle === 0) {
      if (this.timer) clearTimeout(this.timer);
      send();
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(send, Math.max(0, throttle - (Date.now() - this.lastEmit)));
  }

  /** Proposals created since the sync started (the agent writes them over MCP). */
  private pollProposals() {
    const since = this.state.started_at!;
    // listProposals includes ones auto-applied under "auto" trust, which never reach the inbox.
    for (const p of this.deps.lane.listProposals(since) as Proposal[]) {
      if (p.created_by === GITHUB_ACTOR || p.created_by === GIT_ACTOR || p.status === "skipped") continue;
      const from: SyncFound["from"] = p.created_by === "codex" ? "codex" : "claude-code";
      this.addFound(foundFromProposal(p, from));
    }
  }

  /** A line that stays on the agent row (and goes in the log). */
  private note(line: string) {
    const agent = this.state.sources.find((s) => s.source === "agent");
    this.setSource("agent", { notes: [...(agent?.notes ?? []), line] });
    this.log(line);
  }

  /** Whether an agent can run headless: installed, connected to Mellow, signed in (when the CLI can tell). */
  private async notReady(agent: AgentName, bin: string | null): Promise<NotReady> {
    const label = AGENT_LABEL[agent];
    if (!bin) return { kind: "install", why: `${label} isn't installed (${agent === "claude-code" ? "claude" : "codex"} not found)` };
    if (!(await mcpInstalled(agent, bin, this.deps.run))) return { kind: "connect", why: `${label} isn't connected to Mellow` };
    if ((await agentSignedIn(agent, bin, this.deps.run)) === false) return { kind: "sign_in", why: `${label} isn't signed in` };
    return null;
  }

  private async run(preferred: AgentName, since: string, first: boolean, srcs: { github: boolean; local_repos: boolean; slack: boolean; meetings: boolean }) {
    const { lane, run } = this.deps;
    const bins = this.deps.bins();
    const deep = this.state.deep;
    const fastShare = deep ? 0.25 : 1;

    // 1. Fast pass.
    let fastDone = 0;
    const res = await fastPass(lane, {
      run,
      gh: bins.gh,
      git: bins.git,
      sources: srcs,
      scanDirs: lane.getSettings().scan_dirs,
      onSource: (s) => {
        this.setSource(s.source, s);
        if (s.state !== "reading") {
          fastDone++;
          this.state.progress = (fastDone / 2) * fastShare;
        }
      },
      onFound: (f) => this.addFound(f),
      isCancelled: () => this.cancelled,
    });
    for (const e of res.errors.slice(0, 20)) this.log(`! ${e}`);
    if (res.skipped_duplicates) this.log(`${res.skipped_duplicates} item${res.skipped_duplicates === 1 ? "" : "s"} already proposed or linked`);
    if (res.leads.length) this.log(`${res.leads.length} new item${res.leads.length === 1 ? "" : "s"} for your agent to turn into tasks`);
    this.state.progress = fastShare;
    this.emit();
    if (!deep || this.cancelled) return;

    // 2. Deep pass: the user's agent, headless. The default one, or the other one when only that is ready.
    const binOf = (a: AgentName) => (a === "claude-code" ? bins.claude : bins.codex);
    const skipAll = (detail: string) => {
      this.setSource("agent", { state: "skipped", detail });
    };
    this.setSource("agent", { state: "reading", detail: "Checking setup" });
    let agent = preferred;
    const blocked = await this.notReady(preferred, binOf(preferred));
    if (blocked) {
      const other: AgentName = preferred === "claude-code" ? "codex" : "claude-code";
      // Only look at the other agent when it's installed.
      if (binOf(other) && !(await this.notReady(other, binOf(other)))) {
        agent = other;
        this.setSource("agent", { label: AGENT_LABEL[other] });
        this.note(`Using ${AGENT_LABEL[other]}: ${blocked.why.replace(/ \(.*\)$/, "")}`);
      }
    }
    const label = AGENT_LABEL[agent];
    if (blocked && agent === preferred) {
      if (blocked.kind === "sign_in") {
        // Not signed in: one clear step for the user, not a failed run.
        this.setSource("agent", { state: "error", detail: `${label} isn't signed in. Sign in, then Get updates again` });
        this.state.action = { kind: "sign_in", agent };
        return;
      }
      // Without an agent nothing new becomes a task: Mellow doesn't dump raw PRs into the inbox.
      this.setSource("agent", { state: "error", detail: `${blocked.why}. Connect ${label} in Settings so it can build your tasks.` });
      this.state.action = { kind: blocked.kind, agent };
      if (res.leads.length) this.state.error = `${res.leads.length} new item${res.leads.length === 1 ? "" : "s"} found, but ${label} isn't connected to turn them into tasks.`;
      return;
    }
    const bin = binOf(agent)!;

    // Slack and meeting notes come through the agent's own connectors: skip what it can't reach.
    let missing: ("slack" | "meetings")[] = [];
    if (this.deps.connectors && (srcs.slack || srcs.meetings)) {
      const c = await this.deps.connectors(agent, bin).catch(() => null);
      missing = missingSources(c, srcs);
      for (const k of missing) this.note(`${k === "slack" ? "Slack isn't" : "Meeting notes aren't"} connected in ${label}, so ${k === "slack" ? "it was" : "they were"} skipped`);
    }
    if (this.cancelled) return;

    const help = await run(agent === "claude-code" ? [bin, "--help"] : [bin, "exec", "--help"], { timeoutMs: 10_000 });
    const argv = agentArgv(agent, bin, this.deps.prompt({ since, first, leads: res.leads, agent, missing }), help.stdout + help.stderr);
    if (this.cancelled) return;

    const job = first ? "bootstrap" : "morning_sync";
    this.setSource("agent", { state: "reading", detail: first ? "Building your task list" : `Updating since ${since.slice(0, 16).replace("T", " ")}` });
    this.log(`$ ${AGENT_LABEL[agent]} headless: ${job}`);
    const spawn = this.deps.spawn ?? bunSpawner;
    let child: AgentProcess;
    try {
      child = spawn(argv, homedir());
    } catch (e) {
      return skipAll(`Couldn't start ${label}: ${(e as Error).message}`);
    }
    this.child = child;
    const started = Date.now();
    const tail: string[] = []; // last agent output lines, for explaining failures
    const poll = setInterval(() => {
      try {
        this.pollProposals();
      } catch {}
      // Asymptotic progress: the agent gives no total.
      this.state.progress = fastShare + (0.95 - fastShare) * (1 - Math.exp(-(Date.now() - started) / 90_000));
      this.emit();
    }, this.deps.pollMs ?? 1000);
    try {
      await (async () => {
        for await (const line of child.lines) {
          for (const l of formatAgentLine(line)) {
            this.log(l);
            tail.push(l);
            if (tail.length > 20) tail.shift();
          }
        }
      })();
      const code = await child.exited;
      this.pollProposals();
      const failure = explainAgentFailure(label, agent, tail, code);
      const ok = !failure && !this.cancelled;
      const detail = this.cancelled ? "Cancelled" : ok ? `${this.state.found.filter((f) => f.from === "claude-code" || f.from === "codex").length} proposals` : failure!;
      this.setSource("agent", { state: ok ? "done" : "error", detail });
      // A sign-in that lapsed mid-way (the pre-check couldn't tell) gets the same one clear step.
      if (!ok && !this.cancelled && /isn't signed in/.test(detail)) this.state.action = { kind: "sign_in", agent };
      else if (!ok && !this.cancelled) this.state.error = detail;
    } finally {
      clearInterval(poll);
      this.child = null;
    }
  }

  private finish() {
    const { lane } = this.deps;
    // If the agent couldn't run, keep last_sync_at: next time it should still look back over what it missed.
    const agentFailed = this.state.deep && this.state.sources.some((s) => s.source === "agent" && s.state === "error");
    if (!this.cancelled && !this.state.error && !agentFailed) {
      try {
        lane.setSetting("last_sync_at", this.state.started_at);
      } catch (e) {
        this.state.error = (e as Error).message;
      }
    }
    if (this.cancelled) this.state.error = "Cancelled";
    this.state.running = false;
    this.state.finished_at = lane.iso();
    this.state.progress = 1;
    this.emit(true);
  }
}

/** "Builds tasks, also reads Slack, meeting notes". */
function agentDetail(on: { slack: boolean; meetings: boolean }): string {
  const extras = (["slack", "meetings"] as const).filter((k) => on[k]).map(sourceLabel);
  return extras.length ? `Builds tasks, also reads ${extras.join(", ")}` : "Builds tasks";
}

/** Known agent failures that exit 0 or with a bare code: say what the user should do. */
const AUTH_RE = /not logged in|please run \/login|invalid api key|authentication|unauthori[sz]ed|login required/i;

export function explainAgentFailure(label: string, agent: string, tail: string[], code: number | null): string | null {
  const auth = tail.find((l) => AUTH_RE.test(l));
  if (auth) {
    return `${label} isn't signed in. Sign in, then Get updates again`;
  }
  if (code === 0) return null;
  const last = [...tail].reverse().find((l) => l.trim() && !l.startsWith("$ "));
  return last ? `${label} exited with code ${code}: ${last.trim().slice(0, 160)}` : `${label} exited with code ${code}`;
}
