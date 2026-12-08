// One plain-language status for the sidebar dot: is Mellow working, and is an agent hooked up?
import { useEffect, useState } from "react";
import { onEvent } from "./engine";
import { agentLabel } from "./format";
import { onEngineExited } from "./native";
import { useCounts, useEnv, useRecentClients, useSyncState } from "./queries";

export type Health = { tone: "ok" | "warn" | "down"; message: string };

export function useHealth(): Health {
  const [restarting, setRestarting] = useState(false);
  const counts = useCounts();
  const env = useEnv().data;
  const clients = useRecentClients().data ?? [];
  const sync = useSyncState().data;

  useEffect(() => {
    const offExit = onEngineExited(() => setRestarting(true));
    const offReady = onEvent("engine-ready", () => setRestarting(false));
    return () => {
      void offExit.then((off) => off());
      offReady();
    };
  }, []);

  if (restarting) return { tone: "down", message: "Mellow can't reach its background service. Restarting…" };
  if (counts.isError && !counts.data) return { tone: "down", message: "Mellow isn't responding. Try reopening the app." };

  const active = [...new Set(clients.map((c) => agentLabel(c.client)))];
  const installed = env ? (Object.entries(env.mcp_installed) as [string, boolean][]).filter(([, on]) => on).map(([a]) => agentLabel(a)) : [];

  if (sync && !sync.running && sync.error) return { tone: "warn", message: "Mellow is running · The last update didn't finish" };
  if (active.length) return { tone: "ok", message: `Mellow is running · ${active.join(" and ")} connected` };
  if (installed.length) return { tone: "ok", message: `Mellow is running · ${installed.join(" and ")} ready` };
  if (env) return { tone: "warn", message: "Mellow is running · No agent connected yet" };
  return { tone: "ok", message: "Mellow is running" };
}
