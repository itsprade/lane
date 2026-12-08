// Connecting Claude Code or Codex, as three plain checks with one button for whatever is next:
// installed on this Mac → signed in to its account → connected to Mellow (MCP).
import type { AgentName, EnvInfo, SignInTarget } from "@mellow/core/types";
import { Check, CircleDot } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { call } from "../lib/engine";
import { APP_NAME } from "../lib/format";
import { useEnv } from "../lib/queries";
import { toast, toastError } from "../lib/toast";
import { Button, Spinner } from "./ui";

const LABEL: Record<AgentName, string> = { "claude-code": "Claude Code", codex: "Codex" };
const INSTALL_URL: Record<AgentName, string> = {
  "claude-code": "https://docs.anthropic.com/en/docs/claude-code/setup",
  codex: "https://github.com/openai/codex#installing-and-running-codex-cli",
};

export type AgentStatus = { installed: boolean; signedIn: boolean; connected: boolean; ready: boolean };

export function agentStatus(env: EnvInfo | undefined, agent: AgentName): AgentStatus {
  const installed = !!env?.[agent === "codex" ? "codex" : "claude"];
  // null: the CLI can't tell (older version); don't block on it.
  const signedIn = installed && env?.signed_in?.[agent] !== false;
  const connected = !!env?.mcp_installed[agent];
  return { installed, signedIn, connected, ready: installed && signedIn && connected };
}

/**
 * Opens a CLI sign-in in Terminal and polls env until it reports signed in (or 5 minutes pass).
 * `waiting` is true while we're polling.
 */
export function useSignIn(done: (env: EnvInfo | undefined) => boolean) {
  const env = useEnv();
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setWaiting(false);
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (waiting && done(env.data)) stop();
  }, [waiting, env.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = async (target: SignInTarget) => {
    try {
      await call("signIn", target);
    } catch (e) {
      toastError(e);
      return;
    }
    setWaiting(true);
    const until = Date.now() + 5 * 60_000;
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      if (Date.now() > until) stop();
      else void env.refetch();
    }, 2_000);
  };
  return { start, waiting, cancel: stop };
}

export function AgentConnect({ agent }: { agent: AgentName }) {
  const env = useEnv();
  const s = agentStatus(env.data, agent);
  const label = LABEL[agent];
  const [connecting, setConnecting] = useState(false);
  const signIn = useSignIn((e) => agentStatus(e, agent).signedIn);

  const connect = async () => {
    setConnecting(true);
    try {
      const r = await call<{ ok: boolean; output: string }>("installMcp", agent);
      if (r.ok) toast(`${label} connected`, "success");
      else toast(r.output || `Couldn't connect ${label}`, "error");
      await env.refetch();
    } catch (e) {
      toastError(e);
    } finally {
      setConnecting(false);
    }
  };

  if (!env.data) return <Spinner />;

  const next: "install" | "signin" | "connect" | null = !s.installed ? "install" : !s.signedIn ? "signin" : !s.connected ? "connect" : null;

  return (
    <div className="agent-connect" data-testid={`agent-connect-${agent}`}>
      <Row done={s.installed} active={next === "install"} label={s.installed ? `${label} is on this Mac` : `Install ${label}`}>
        {next === "install" && (
          <>
            <a className="link small" href={INSTALL_URL[agent]} target="_blank" rel="noreferrer">
              How to install
            </a>
            <Button size="sm" variant="ghost" onClick={() => void env.refetch()}>
              Check again
            </Button>
          </>
        )}
      </Row>
      <Row done={s.signedIn} active={next === "signin"} label={s.signedIn ? `Signed in to ${label}` : `Sign in to ${label}`}>
        {next === "signin" &&
          (signIn.waiting ? (
            <span className="muted small row gap-6">
              <Spinner size={12} /> Finish signing in in your browser…
              <Button size="sm" variant="ghost" onClick={signIn.cancel}>
                Cancel
              </Button>
            </span>
          ) : (
            <Button size="sm" variant="primary" onClick={() => void signIn.start(agent)}>
              Sign in
            </Button>
          ))}
      </Row>
      <Row done={s.connected} active={next === "connect"} label={s.connected ? `${label} can use ${APP_NAME}` : `Let ${label} use ${APP_NAME}`}>
        {next === "connect" && (
          <Button size="sm" variant="primary" disabled={connecting} icon={connecting ? <Spinner size={12} /> : undefined} onClick={() => void connect()}>
            Connect
          </Button>
        )}
      </Row>
    </div>
  );
}

function Row({ done, active, label, children }: { done: boolean; active: boolean; label: string; children?: React.ReactNode }) {
  return (
    <div className={`agent-connect-row ${done ? "done" : ""} ${active ? "active" : ""}`}>
      <span className="agent-connect-icon">{done ? <Check size={13} /> : <CircleDot size={13} strokeWidth={1.5} />}</span>
      <span className="agent-connect-label">{label}</span>
      <span className="spacer" />
      {children}
    </div>
  );
}
