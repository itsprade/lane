// "This week": the tasks you plan to do this week. Planning is app-only (not part of the MCP task model).
import { call } from "./engine";
import { queryClient } from "./query-client";
import { toast, toastError } from "./toast";
import { pushUndo } from "./undo";

const refresh = () => queryClient.invalidateQueries();

/** Puts tasks on this week's plan, or takes them off. Undo restores each task's previous week. */
export async function setPlanned(ids: string[], on: boolean, opts: { quiet?: boolean } = {}) {
  if (!ids.length) return;
  try {
    const before = await call<Record<string, string | null>>("planTasks", ids, on ? undefined : null);
    void refresh();
    const label = on ? "planning for this week" : "removing from this week";
    pushUndo(label, async () => {
      const byWeek = new Map<string | null, string[]>();
      for (const [id, w] of Object.entries(before)) (byWeek.get(w) ?? byWeek.set(w, []).get(w)!).push(id);
      for (const [w, list] of byWeek) await call("planTasks", list, w);
      await refresh();
    });
    if (!opts.quiet) {
      const what = ids.length === 1 ? ids[0] : `${ids.length} tasks`;
      toast(on ? `${what} added to This week` : `${what} removed from This week`, "success");
    }
  } catch (e) {
    toastError(e);
  }
}

/** W on a focused task: adds it to this week, or takes it off if it's already planned. */
export async function togglePlanned(id: string) {
  const planned = await call<string[]>("plannedIds").catch(() => [] as string[]);
  await setPlanned([id], !planned.includes(id));
}
