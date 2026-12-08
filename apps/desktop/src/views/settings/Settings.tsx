// Settings: projects, agents & trust, get updates, terminal; advanced: connect an agent (MCP), prompts, developer.
import type { AgentName, Settings, TrustKey, TrustLevel } from "@mellow/core/types";
import { AgentConnect } from "../../components/AgentConnect";
import { ArrowUpRight, Check, Copy, Plus, Settings as SettingsIcon, TriangleAlert, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Sparkle } from "../../components/icons";
import { Avatar, Button, CodeBlock, Segmented, Spinner, Toggle } from "../../components/ui";
import { call } from "../../lib/engine";
import { agentLabel, stamp } from "../../lib/format";
import { copyText } from "../../lib/native";
import { useAgentConnectors, useEnv, useMcpCommands, usePrompts, useRecentCalls, useRecentClients, useSettings } from "../../lib/queries";
import { toast, toastError } from "../../lib/toast";
import { seedDemoData } from "../../dev/seed";
import { ProjectsSettings } from "./Projects";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ThemePref, useThemePref } from "../../lib/theme";
import { useUserName } from "../../lib/profile";

const SECTIONS = [
  { key: "profile", label: "Profile", group: "General" },
  { key: "projects", label: "Projects", group: "General" },
  { key: "sync", label: "Get updates", group: "General" },
  { key: "appearance", label: "Appearance", group: "General" },
  { key: "mcp", label: "Connect an agent", group: "Agents" },
  { key: "agents", label: "Permissions", group: "Agents" },
  { key: "terminal", label: "Terminal", group: "Agents" },
  { key: "prompts", label: "Prompt library", group: "Advanced" },
  { key: "developer", label: "Developer", group: "Advanced" },
] as const;
const GROUPS = ["General", "Agents", "Advanced"] as const;

/** Mirrors TERMINAL_TEMPLATES in packages/core/src/service.ts. */
const TERMINAL_TEMPLATES: Record<Exclude<Settings["terminal"], "custom">, string> = {
  terminal: "open -a Terminal {script}",
  iterm: "open -a iTerm {script}",
  ghostty: "open -na Ghostty --args -e {script}",
  "claude-app": "open -a Terminal {script}",
};

function useSet() {
  const qc = useQueryClient();
  return <K extends keyof Settings>(key: K, value: Settings[K]) => {
    qc.setQueryData<Settings>(["settings"], (s) => (s ? { ...s, [key]: value } : s));
    void call("setSetting", key, value).catch((e) => {
      toastError(e);
      void qc.invalidateQueries({ queryKey: ["settings"] });
    });
  };
}

export function SettingsPage({ section }: { section: string | null }) {
  const active = SECTIONS.find((s) => s.key === section)?.key ?? "projects";
  return (
    <div className="page">
      <header className="header" data-tauri-drag-region>
        <div className="header-title">
          <SettingsIcon size={16} strokeWidth={1.5} />
          <h1>Settings</h1>
        </div>
      </header>
      <div className="settings">
        <nav className="settings-nav">
          {GROUPS.map((g) => (
            <div key={g} className="settings-nav-group">
              <div className="settings-nav-head">{g}</div>
              {SECTIONS.filter((s) => s.group === g).map((s) => (
                <a key={s.key} href={`#/settings/${s.key}`} className={`nav-item ${active === s.key ? "active" : ""}`}>
                  <span className="nav-label">{s.label}</span>
                </a>
              ))}
            </div>
          ))}
          <a href="#/onboarding" className="nav-item settings-nav-guide" data-testid="settings-setup-guide">
            <span className="nav-label">Setup guide</span>
            <ArrowUpRight size={13} />
          </a>
        </nav>
        <div className="settings-body">
          {active === "projects" && <ProjectsSettings />}
          {active === "mcp" && <McpSettings />}
          {active === "agents" && <AgentSettings />}
          {active === "terminal" && <TerminalSettings />}
          {active === "appearance" && <AppearanceSettings />}
          {active === "profile" && <ProfileSettings />}
          {active === "sync" && <SyncSettings />}
          {active === "prompts" && <PromptLibrary />}
          {active === "developer" && <DeveloperSettings />}
        </div>
      </div>
    </div>
  );
}

function McpSettings() {
  const cmds = useMcpCommands();
  const env = useEnv();
  const clients = useRecentClients().data ?? [];
  const calls = useRecentCalls().data ?? [];
  const recent = new Map(clients.map((c) => [c.client, c.last_at]));
  const agentRow = (agent: "claude-code" | "codex") => (
    <div className="agent-connect-block" key={agent}>
      <div className="row gap-8">
        <Avatar actor={agent} size={20} />
        <div>
          <div>{agentLabel(agent)}</div>
          {recent.has(agent) && <div className="muted small">Last active {stamp(recent.get(agent)!)}</div>}
        </div>
      </div>
      <AgentConnect agent={agent} />
    </div>
  );
  return (
    <div className="settings-section">
      <h2>Connect an agent</h2>
      <p className="muted small">Connect Claude Code or Codex so they can see your tasks and suggest updates. Works even when Mellow is closed.</p>
      {agentRow("claude-code")}
      {agentRow("codex")}

      <details className="advanced">
        <summary>Advanced</summary>
        {cmds.isLoading && <Spinner />}
        {cmds.error && <div className="hint-warn small">{(cmds.error as Error).message}</div>}
        {cmds.data && (
          <>
            <p className="muted small">To connect by hand, run or paste these.</p>
            <CodeBlock label="Claude Code" code={cmds.data.claude} />
            <CodeBlock label="Codex · ~/.codex/config.toml" code={cmds.data.codex_toml} />
            <CodeBlock label="Mellow MCP server" code={cmds.data.path} />
          </>
        )}
        {env.data && (
          <div className="kv small">
            <span>Database</span>
            <span className="mono">{env.data.db_path}</span>
            <span>GitHub CLI</span>
            <span>{env.data.gh ? (env.data.gh_user ? `Signed in as ${env.data.gh_user}` : "Not signed in (gh auth login)") : "Not found"}</span>
            <span>claude</span>
            <span className="mono">{env.data.claude ?? "Not found"}</span>
            <span>codex</span>
            <span className="mono">{env.data.codex ?? "Not found"}</span>
          </div>
        )}
        <h3>Recent agent activity</h3>
        <div className="table calls-table">
          <div className="tr th">
            <span>Time</span>
            <span>Tool</span>
            <span>Agent</span>
            <span>Task</span>
            <span>Result</span>
          </div>
          {calls.length === 0 && <div className="tr muted small">Nothing yet.</div>}
          {calls.map((c) => (
            <div key={c.id} className="tr">
              <span className="small muted">{stamp(c.at)}</span>
              <span className="mono small">{c.tool}</span>
              <span className="small">{c.client ? agentLabel(c.client) : "—"}</span>
              <span className="mono small">{c.task_id ? <a href={`#/task/${c.task_id}`}>{c.task_id}</a> : "—"}</span>
              <span className={`small ${c.ok ? "ok-text" : "err-text"}`} title={c.error ?? undefined}>
                {c.ok ? `ok · ${c.ms ?? 0} ms` : (c.error ?? "error")}
              </span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

const TRUST_ROWS: { label: string; key?: TrustKey; fixed?: string }[] = [
  { label: "Notes, links, subtasks", fixed: "Automatic" },
  { label: "Next step", fixed: "Automatic" },
  { label: "Status change after a PR update", key: "lane_pr_event" },
  { label: "Other status changes", key: "lane_other" },
  { label: "New task", key: "new_task" },
  { label: "Priority, project, waiting on", key: "priority_project_waiting" },
  { label: "Goal, done when, title", fixed: "Always asks" },
  { label: "Delete", fixed: "Never" },
];

function AgentSettings() {
  const s = useSettings().data;
  const set = useSet();
  if (!s) return <Spinner />;
  return (
    <div className="settings-section">
      <h2>Agent permissions</h2>
      <div className="setting-row">
        <div>
          <div>Default agent</div>
          <div className="muted small">Used when you hand off a task or get updates.</div>
        </div>
        <Segmented value={s.default_agent} onChange={(v) => set("default_agent", v)} options={[{ value: "claude-code", label: "Claude Code" }, { value: "codex", label: "Codex" }]} />
      </div>
      <h3>What agents can change</h3>
      <p className="muted small">Anything set to "Ask me" shows up in your inbox for approval.</p>
      <div className="table trust-table">
        {TRUST_ROWS.map((r) => (
          <div key={r.label} className="tr">
            <span>{r.label}</span>
            {r.key ? (
              <Segmented size="sm" value={s.trust[r.key]} onChange={(v: TrustLevel) => set("trust", { ...s.trust, [r.key!]: v })} options={[{ value: "propose", label: "Ask me" }, { value: "auto", label: "Automatic" }]} />
            ) : (
              <span className="muted small">{r.fixed}</span>
            )}
          </div>
        ))}
      </div>
      <div className="setting-row">
        <div>
          <div className="row gap-6">
            <Sparkle size={11} color="var(--agent-text)" /> Let agents add and change tasks without asking
          </div>
          <div className="muted small">Off by default.</div>
        </div>
        <Toggle on={s.agent_direct_writes} onChange={(v) => set("agent_direct_writes", v)} label="Agent direct writes" />
      </div>
    </div>
  );
}

function ProfileSettings() {
  const s = useSettings().data;
  const set = useSet();
  const { full, fromMac } = useUserName();
  const [draft, setDraft] = useState<string | null>(null);
  if (!s) return <Spinner />;
  const value = draft ?? s.user_name ?? "";
  const save = () => {
    if (draft === null) return;
    const v = draft.trim();
    set("user_name", v || null);
    setDraft(null);
  };
  const initials = (full ?? "You").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className="settings-section">
      <h2>Profile</h2>
      <div className="profile-card">
        <span className="profile-avatar">{initials}</span>
        <div className="profile-main">
          <div className="profile-name">{full ?? "Add your name"}</div>
          <div className="muted small">{s.github_login ? `GitHub: ${s.github_login}` : "Not signed in to GitHub"}</div>
        </div>
      </div>
      <label className="setting-row">
        <div>
          <div>Your name</div>
          <div className="muted small">Mellow greets you with this in the Inbox.</div>
        </div>
        <input
          className="input"
          style={{ width: 240 }}
          placeholder={fromMac ?? "Your name"}
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
      </label>
    </div>
  );
}

function AppearanceSettings() {
  const [pref, setPref] = useThemePref();
  return (
    <div className="settings-section">
      <h2>Appearance</h2>
      <div className="setting-row">
        <div>
          <div>Theme</div>
          <div className="muted small">System follows your Mac's light or dark setting.</div>
        </div>
        <Segmented
          value={pref}
          onChange={(v: ThemePref) => setPref(v)}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </div>
    </div>
  );
}

function TerminalSettings() {
  const s = useSettings().data;
  const set = useSet();
  const [draft, setDraft] = useState<string | null>(null);
  if (!s) return <Spinner />;
  const tpl = draft ?? s.terminal_template;
  return (
    <div className="settings-section">
      <h2>Terminal</h2>
      <p className="muted small">Where agents open when you hand off a task, or when Mellow carries one on after you answer its question.</p>
      <div className="setting-row">
        <span>App</span>
        <Segmented
          value={s.terminal}
          onChange={(v) => {
            set("terminal", v);
            if (v !== "custom") {
              set("terminal_template", TERMINAL_TEMPLATES[v]);
              setDraft(null);
            }
          }}
          options={[
            { value: "terminal", label: "Terminal" },
            { value: "iterm", label: "iTerm2" },
            { value: "ghostty", label: "Ghostty" },
            { value: "claude-app", label: "Claude app" },
            { value: "custom", label: "Custom" },
          ]}
        />
      </div>
      {s.terminal === "claude-app" && (
        <p className="muted small claude-app-note">
          Claude Code opens in the Claude app; Codex still opens in Terminal. After you answer an agent's question, Lane opens that same
          conversation in the app and copies your answer for you to paste. The app can't take a message from Mellow directly.
        </p>
      )}
      <details className="advanced" open={s.terminal === "custom" || undefined}>
        <summary>Advanced</summary>
        <label className="field-block">
          <span className="small muted">Command ({"{script}"} is the script to run)</span>
          <input
            className="input mono"
            value={tpl}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft !== null && draft !== s.terminal_template) {
                set("terminal_template", draft);
                if (s.terminal !== "custom" && draft !== TERMINAL_TEMPLATES[s.terminal]) set("terminal", "custom");
              }
              setDraft(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        </label>
      </details>
    </div>
  );
}

function SyncSettings() {
  const s = useSettings().data;
  const set = useSet();
  if (!s) return <Spinner />;
  const src = (k: keyof Settings["sources"], label: string, detail: string, extra?: ReactNode) => (
    <div className="setting-row" key={k}>
      <div>
        <div>{label}</div>
        <div className="muted small">{detail}</div>
        {extra}
      </div>
      <Toggle on={s.sources[k]} onChange={(v) => set("sources", { ...s.sources, [k]: v })} label={label} />
    </div>
  );
  return (
    <div className="settings-section">
      <h2>Get updates</h2>
      <h3>Where to look</h3>
      {src("github", "GitHub", "Your pull requests, reviews asked of you and issues assigned to you, from the last 45 days")}
      {s.sources.github && <GithubAccounts s={s} set={set} />}
      {s.sources.github && (
        <div className="setting-row">
          <div>
            <div>Include team review requests</div>
            <div className="muted small">Off: only reviews asked of you by name. On: also reviews sent to any team you're on.</div>
          </div>
          <Toggle on={s.github_team_reviews} onChange={(v) => set("github_team_reviews", v)} label="Include team review requests" />
        </div>
      )}
      {src("local_repos", "Code on this Mac", "Branches and commits in your project folders")}
      {src("slack", "Slack", "Read by your agent through its own Slack connector", s.sources.slack && s.deep_sync && <AgentSees agent={s.default_agent} kind="slack" />)}
      {src(
        "meetings",
        "Meeting notes",
        "Read by your agent through its own connector (Granola, Fireflies, Otter…)",
        s.sources.meetings && s.deep_sync && <AgentSees agent={s.default_agent} kind="meetings" />,
      )}
      <h3>About you</h3>
      <AboutMe value={s.about_me} onSave={(v) => set("about_me", v)} />
      <h3>Agent</h3>
      <div className="setting-row">
        <div>
          <div className="row gap-6">
            <Sparkle size={11} color="var(--agent-text)" /> Let {agentLabel(s.default_agent)} build your tasks
          </div>
          <div className="muted small">It reads what's new next to Slack and meeting notes and writes proper tasks. Off: Mellow only updates tasks you already have.</div>
        </div>
        <Toggle on={s.deep_sync} onChange={(v) => set("deep_sync", v)} label="Deep sync" />
      </div>
      <h3>When</h3>
      <div className="setting-row">
        <div>Run when the Mac wakes</div>
        <Toggle on={s.sync_schedule.on_wake} onChange={(v) => set("sync_schedule", { ...s.sync_schedule, on_wake: v })} label="Run on wake" />
      </div>
      <div className="setting-row">
        <div>Run every day at</div>
        <input type="time" className="input input-sm" style={{ width: 110 }} value={s.sync_schedule.at ?? ""} onChange={(e) => set("sync_schedule", { ...s.sync_schedule, at: e.target.value || null })} />
      </div>
      {s.last_sync_at && <div className="muted small">Last updated {stamp(s.last_sync_at)}</div>}
    </div>
  );
}

const CONNECTOR_HELP: Record<AgentName, { url: string; how: ReactNode }> = {
  "claude-code": {
    url: "https://docs.anthropic.com/en/docs/claude-code/mcp",
    how: (
      <>
        Add it in the Claude app under Settings → Connectors, or run <span className="mono">claude mcp add</span> in a terminal.
      </>
    ),
  },
  codex: {
    url: "https://github.com/openai/codex/blob/main/docs/config.md#mcp_servers",
    how: (
      <>
        Add it as an <span className="mono">[mcp_servers]</span> entry in <span className="mono">~/.codex/config.toml</span>.
      </>
    ),
  },
};

/** Whether the agent has a connector for Slack / meeting notes. Mellow never reads these itself. */
function AgentSees({ agent, kind }: { agent: AgentName; kind: "slack" | "meetings" }) {
  const q = useAgentConnectors(agent);
  const label = agentLabel(agent);
  const what = kind === "slack" ? "Slack" : "meeting notes";
  const via = q.data?.servers.filter((x) => x.ok && x.kinds.includes(kind)).map((x) => x.name) ?? [];
  const broken = q.data?.servers.filter((x) => !x.ok && x.kinds.includes(kind)).map((x) => x.name) ?? [];
  const recheck = (
    <button type="button" className="link small" onClick={() => void q.refetch()} disabled={q.isFetching}>
      Check again
    </button>
  );
  if (q.isLoading || q.isFetching)
    return (
      <div className="agent-sees muted small" data-testid={`sees-${kind}`}>
        <Spinner size={11} /> Checking what {label} can see…
      </div>
    );
  if (!q.data?.checked)
    return (
      <div className="agent-sees muted small" data-testid={`sees-${kind}`}>
        Couldn't check {label}'s connectors. It will still try to read {what}. {recheck}
      </div>
    );
  if (q.data.has[kind])
    return (
      <div className="agent-sees ok small" data-testid={`sees-${kind}`}>
        <Check size={12} /> {kind === "slack" ? "Slack" : "Meeting notes"} via {label}
        <span className="muted">({via.join(", ")})</span>
      </div>
    );
  return (
    <div className="agent-sees warn small" data-testid={`sees-${kind}`}>
      <div>
        <TriangleAlert size={12} /> {broken.length ? `${label}'s ${broken.join(", ")} connector isn't working` : `Not connected in ${label}`}: add a{" "}
        {kind === "slack" ? "Slack" : "meeting notes"} connector to {label} so it can read your {kind === "slack" ? "messages" : "notes"}. Until then Get updates skips {what}.
      </div>
      <div className="muted">
        {CONNECTOR_HELP[agent].how}{" "}
        <a className="link" href={CONNECTOR_HELP[agent].url} target="_blank" rel="noreferrer">
          How to
        </a>{" "}
        · {recheck}
      </div>
    </div>
  );
}

/** Your own words about your work, for the agent that builds your tasks. Saved when you leave the field. */
export function AboutMe({ value, onSave }: { value: string | null; onSave: (v: string | null) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value ?? "";
  return (
    <div className="about-me">
      <textarea
        className="input about-me-input"
        rows={4}
        maxLength={2000}
        placeholder="e.g. I lead the billing team. This month: the new invoices page and hiring a designer. Reviews for Maya come first."
        value={text}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft.trim() !== (value ?? "")) onSave(draft.trim() || null);
          setDraft(null);
        }}
        aria-label="About you"
        data-testid="about-me"
      />
      <div className="muted small">What do you work on and what matters right now? Your agent uses this to pick and word your tasks.</div>
    </div>
  );
}

/** Which GitHub owners Mellow may pull from: you, plus orgs you add. Work orgs stay out unless added. */
function GithubAccounts({ s, set }: { s: Settings; set: ReturnType<typeof useSet> }) {
  const acc = useQuery({ queryKey: ["githubAccounts"], queryFn: () => call<{ login: string | null; orgs: string[] }>("githubAccounts"), staleTime: 60_000 });
  const [draft, setDraft] = useState("");
  const login = acc.data?.login ?? s.github_login;
  const owners = s.github_owners ?? [];
  const has = (o: string) => owners.includes(o.toLowerCase()) || o.toLowerCase() === login?.toLowerCase();
  const add = (o: string) => {
    const v = o.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/^@/, "").split("/")[0]!.toLowerCase();
    if (v && !has(v)) set("github_owners", [...owners, v]);
    setDraft("");
  };
  const suggestions = (acc.data?.orgs ?? []).filter((o) => !has(o));
  return (
    <div className="setting-row gh-accounts">
      <div className="gh-accounts-main">
        <div>GitHub accounts</div>
        <div className="muted small">Mellow only brings in pull requests and repos from these. Everything else, like work orgs, is ignored.</div>
        <div className="gh-owner-list">
          {login ? (
            <span className="gh-owner">
              {login} <span className="muted">· you</span>
            </span>
          ) : (
            <span className="muted small">{acc.isLoading ? "Checking GitHub…" : "Sign in to GitHub to see your account"}</span>
          )}
          {owners.map((o) => (
            <span key={o} className="gh-owner">
              {o}
              <button type="button" className="gh-owner-x" aria-label={`Stop pulling from ${o}`} onClick={() => set("github_owners", owners.filter((x) => x !== o))}>
                <X size={11} />
              </button>
            </span>
          ))}
          <input
            className="gh-owner-input"
            placeholder="Add an org or user…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add(draft)}
            onBlur={() => draft.trim() && add(draft)}
          />
        </div>
        {suggestions.length > 0 && (
          <div className="gh-suggest">
            <span className="muted small">Your orgs:</span>
            {suggestions.map((o) => (
              <button key={o} type="button" className="gh-suggest-btn" onClick={() => add(o)}>
                <Plus size={11} /> {o}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PromptLibrary() {
  const prompts = usePrompts();
  return (
    <div className="settings-section">
      <h2>Prompt library</h2>
      <p className="muted small">Ready-made instructions for your agent. Copy one and paste it in.</p>
      {prompts.isLoading && <Spinner />}
      {prompts.error && <div className="hint-warn small">{(prompts.error as Error).message}</div>}
      {prompts.data?.map((p) => (
        <div key={p.name} className="prompt-row">
          <div>
            <div>{p.title || p.name}</div>
            <div className="muted small">{p.description}</div>
          </div>
          <Button
            size="sm"
            icon={<Copy size={13} />}
            onClick={async () => {
              try {
                await copyText(await call<string>("renderPrompt", p.name, {}));
                toast("Prompt copied");
              } catch (e) {
                toastError(e);
              }
            }}
          >
            Copy
          </Button>
        </div>
      ))}
    </div>
  );
}

function DeveloperSettings() {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  return (
    <div className="settings-section">
      <h2>Developer</h2>
      <div className="setting-row">
        <div>
          <div>Seed demo data</div>
          <div className="muted small">Adds sample projects and tasks to try things out. Safe to run twice.</div>
        </div>
        <Button
          size="sm"
          disabled={busy}
          icon={busy ? <Spinner size={12} /> : undefined}
          data-testid="seed-demo"
          onClick={async () => {
            setBusy(true);
            setLog([]);
            try {
              await seedDemoData((m) => setLog((l) => [...l, m]));
              toast("Demo data ready", "success");
            } catch (e) {
              toastError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          Seed demo data
        </Button>
      </div>
      {log.length > 0 && <pre className="log mono">{log.join("\n")}</pre>}
    </div>
  );
}
