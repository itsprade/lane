import { QueryClient } from "@tanstack/react-query";
import { onEvent } from "./engine";
import { qk } from "./queries";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 1 },
  },
});

let wired = false;
/** db-changed → refetch everything (except static env probes). sync → push SyncState into the cache. */
export function wireEngineEvents() {
  if (wired) return;
  wired = true;
  onEvent("db-changed", () => {
    void queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
  });
  onEvent("sync", (s) => {
    queryClient.setQueryData(qk.sync, s);
    if (!s.running) void queryClient.invalidateQueries({ queryKey: qk.settings });
  });
  onEvent("engine-ready", () => {
    void queryClient.invalidateQueries();
  });
}
