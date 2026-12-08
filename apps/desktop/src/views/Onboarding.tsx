// Onboarding: the same three steps as the sidebar's "Finish setup" card (lib/setup.ts).
import type { AgentName } from "@mellow/core/types";
import { Check, RefreshCw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { MellowMark, Sparkle } from "../components/icons";
import { Button, CodeBlock, Spinner } from "../components/ui";
import { startUpdates } from "../lib/actions";
import { call } from "../lib/engine";
import { APP_NAME } from "../lib/format";
import { useEnv, useMcpCommands, useRecentClients, useSettings } from "../lib/queries";
import { toast, toastError } from "../lib/toast";
import { useSetupProgress } from "../lib/setup";

export function OnboardingPage() {
  const env = useEnv();
  const cmds = useMcpCommands();
  const clients = useRecentClients().data ?? [];
  const settings = useSettings().data;
  const [agent, setAgent] = useState<AgentName>("claude-code");
  const [installing, setInstalling] = useState(false);
  const setup = useSetupProgress();

  const connected = (a: AgentName) => env.data?.mcp_installed[a] || clients.some((c) => c.client === a);

  const finish = async () => {
    try {
      await call("setSetting", "onboarded", true);
    } catch (e) {
      toastError(e);
    }
    void startUpdates();
  };

  return (
    <div className="page">
      <div className="header" data-tauri-drag-region />
      <div className="page-body">
        <div className="onboarding">
          <div className="onb-hero">
            <MellowMark size={40} />
            <h1>Welcome to {APP_NAME}</h1>
            <p className="muted">Your tasks and the PRs attached to them, kept up to date by your agents. Everything stays on this Mac.</p>
          </div>

          <section className="onb-step card">
            <StepHead n={1} title="Connect an agent" done={setup.steps[0]!.done} doneLabel={`${agent === "codex" ? "Codex" : "Claude Code"} connected`} />
            <p className="muted small onb-why">Your agent (Claude Code or Codex) reads your work and suggests tasks. This adds {APP_NAME} to its tools.</p>
            <div className="row gap-8">
              {(["claude-code", "codex"] as const).map((a) => (
                <button key={a} type="button" className={`agent-tile ${agent === a ? "active" : ""}`} onClick={() => setAgent(a)}>
                  <Sparkle size={12} color={a === "codex" ? "var(--av-codex)" : "var(--av-claude)"} />
                  {a === "codex" ? "Codex" : "Claude Code"}
                  <span className="muted small">{env.data ? (env.data[a === "codex" ? "codex" : "claude"] ? "installed" : "not found") : ""}</span>
                </button>
              ))}
            </div>
            {connected(agent) ? null : cmds.data ? <CodeBlock code={agent === "codex" ? cmds.data.codex_toml : cmds.data.claude} label={agent === "codex" ? "Add to ~/.codex/config.toml" : "Run in a terminal"} /> : cmds.isLoading ? <Spinner /> : <div className="muted small">Couldn't load the install command: {(cmds.error as Error | null)?.message}</div>}
            {!connected(agent) && (
              <div className="row gap-8">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={installing}
                  icon={installing ? <Spinner size={12} /> : undefined}
                  onClick={async () => {
                    setInstalling(true);
                    try {
                      const r = await call<{ ok: boolean; output: string }>("installMcp", agent);
                      toast(r.ok ? "Installed" : r.output, r.ok ? "success" : "error");
                      void env.refetch();
                    } catch (e) {
                      toastError(e);
                    } finally {
                      setInstalling(false);
                    }
                  }}
                >
                  Install for me
                </Button>
              </div>
            )}
          </section>

          <section className="onb-step card">
            <StepHead n={2} title="Sign in to GitHub" done={setup.steps[1]!.done} doneLabel={env.data?.gh_user ? `Signed in as ${env.data.gh_user}` : ""} />
            <p className="muted small onb-why">{APP_NAME} uses the GitHub CLI (gh) to see your PRs and review requests. Nothing goes through a {APP_NAME} server.</p>
            {env.data && !env.data.gh && (
              <span className="hint-warn small">
                <TriangleAlert size={12} /> gh isn't installed. Run <span className="mono">brew install gh</span>, then <span className="mono">gh auth login</span>
              </span>
            )}
            {env.data?.gh && !env.data.gh_user && (
              <span className="hint-warn small">
                <TriangleAlert size={12} /> gh isn't signed in. Run <span className="mono">gh auth login</span> in a terminal
              </span>
            )}
          </section>

          <section className="onb-step card">
            <StepHead n={3} title="Run the first sync" done={setup.steps[2]!.done} doneLabel="Done" />
            <p className="muted small onb-why">
              {APP_NAME} looks at your recent work: your PRs, review requests, the code on this Mac and your agent's recent sessions. It sets up your projects and
              suggests tasks in your Inbox. Nothing changes until you approve it.
            </p>
            <div className="row gap-8 onb-why">
              <Button variant="primary" icon={<RefreshCw size={14} />} onClick={() => void finish()} data-testid="first-sync">
                {setup.steps[2]!.done ? "Sync again" : "Run first sync"}
              </Button>
            </div>
          </section>

          <div className="onb-cta">
            <a className="link small" href="#/inbox" onClick={() => void call("setSetting", "onboarded", true)}>
              {settings?.onboarded ? "Back to inbox" : "Skip for now"}
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

function StepHead({ n, title, done, doneLabel }: { n: number; title: string; done: boolean; doneLabel: string }) {
  return (
    <div className="onb-step-head">
      <span className={`onb-num ${done ? "done" : ""}`}>{done ? <Check size={12} /> : n}</span>
      <h2>{title}</h2>
      <span className="spacer" />
      {done && doneLabel && (
        <span className="ok-pill">
          <Check size={12} /> {doneLabel}
        </span>
      )}
    </div>
  );
}
