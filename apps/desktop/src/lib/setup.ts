// Setup progress, shared by the sidebar card, Settings and the onboarding page.
import { useEnv, useRecentClients, useSettings } from "./queries";

export type SetupStep = { key: "agent" | "github" | "sync"; label: string; done: boolean };

export function useSetupProgress(): { steps: SetupStep[]; done: number; total: number; complete: boolean; loading: boolean } {
  const env = useEnv();
  const settings = useSettings();
  const clients = useRecentClients().data ?? [];
  const ready = (a: "claude-code" | "codex") => !!env.data && (env.data.mcp_installed[a] || clients.some((c) => c.client === a)) && env.data.signed_in?.[a] !== false;
  const agentConnected = ready("claude-code") || ready("codex");
  const steps: SetupStep[] = [
    { key: "agent", label: "Connect an agent", done: agentConnected },
    { key: "github", label: "Sign in to GitHub", done: !!env.data?.gh_user },
    { key: "sync", label: "Run the first sync", done: !!settings.data?.last_sync_at },
  ];
  const done = steps.filter((s) => s.done).length;
  return { steps, done, total: steps.length, complete: done === steps.length, loading: !env.data || !settings.data };
}
