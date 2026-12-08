// Settings: projects, agents & trust, get updates, terminal; advanced: connect an agent (MCP), prompts, developer.
import type { Settings, TrustKey, TrustLevel } from "@mellow/core/types";
import { Copy, Plus, Settings as SettingsIcon, X } from "lucide-react";
import { useState } from "react";
import { Sparkle } from "../../components/icons";
import { Avatar, Button, CodeBlock, Segmented, Spinner, Toggle } from "../../components/ui";
import { call } from "../../lib/engine";
import { agentLabel, stamp } from "../../lib/format";
import { copyText } from "../../lib/native";
import { useEnv, useMcpCommands, usePrompts, useRecentCalls, useRecentClients, useSettings } from "../../lib/queries";
import { toast, toastError } from "../../lib/toast";
import { seedDemoData } from "../../dev/seed";
import { ProjectsSettings } from "./Projects";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ThemePref, useThemePref } from "../../lib/theme";
import { useUserName } from "../../lib/profile";

const SECTIONS = [
  { key: "profile", label: "Profile" },
  { key: "projects", label: "Projects" },
  { key: "mcp", label: "Connect an agent" },
  { key: "agents", label: "Agent permissions" },
  { key: "sync", label: "Get updates" },
  { key: "terminal", label: "Terminal" },
  { key: "appearance", label: "Appearance" },
  { key: "prompts", label: "Prompt library", advanced: true },
  { key: "developer", label: "Developer", advanced: true },
] as const;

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
          {SECTIONS.filter((s) => !("advanced" in s)).map((s) => (
            <a key={s.key} href={`#/settings/${s.key}`} className={`nav-item ${active === s.key ? "active" : ""}`}>
              <span className="nav-label">{s.label}</span>
            </a>
          ))}
          <a href="#/onboarding" className="nav-item" data-testid="settings-setup-guide">
            <span className="nav-label">Setup guide</span>
          </a>
          <div className="settings-nav-sep" />
          <div className="settings-nav-head">Advanced</div>
          {SECTIONS.filter((s) => "advanced" in s).map((s) => (
            <a key={s.key} href={`#/settings/${s.key}`} className={`nav-item ${active === s.key ? "active" : ""}`}>
              <span className="nav-label">{s.label}</span>
            </a>
          ))}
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
  const [busy, setBusy] = useState<string | null>(null);
  const install = async (agent: "claude-code" | "codex") => {
    setBusy(agent);
    try {
      const r = await call<{ ok: boolean; output: string }>("installMcp", agent);
      toast(r.ok ? `${agentLabel(agent)} connected` : `Couldn't connect ${agentLabel(agent)}`, r.ok ? "success" : "error");
      void env.refetch();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };
  const recent = new Map(clients.map((c) => [c.client, c.last_at]));
  const agentRow = (agent: "claude-code" | "codex") => (
    <div className="setting-row" key={agent}>
      <div className="row gap-8">
        <Avatar actor={agent} size={20} />
        <div>
          <div>{agentLabel(agent)}</div>
          {(recent.has(agent) || (env.data && !env.data[agent === "claude-code" ? "claude" : "codex"])) && (
            <div className="muted small">{recent.has(agent) ? `Last active ${stamp(recent.get(agent)!)}` : "Not installed on this Mac"}</div>
          )}
        </div>
      </div>
      <InstallButton installed={env.data?.mcp_installed[agent]} busy={busy === agent} onClick={() => void install(agent)} />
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

function InstallButton({ installed, busy, onClick }: { installed: boolean | undefined; busy: boolean; onClick: () => void }) {
  if (installed) return <span className="ok-pill">Connected</span>;
  return (
    <Button size="sm" variant="secondary" disabled={busy} icon={busy ? <Spinner size={12} /> : undefined} onClick={onClick}>
      Connect
    </Button>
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
  const src = (k: keyof Settings["sources"], label: string, detail: string) => (
    <div className="setting-row" key={k}>
      <div>
        <div>{label}</div>
        <div className="muted small">{detail}</div>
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
      {src("slack", "Slack", "Checked by your agent")}
      {src("meetings", "Meeting notes", "Checked by your agent")}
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
