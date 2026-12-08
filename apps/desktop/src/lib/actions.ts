import type { Settings, SyncState } from "@mellow/core/types";
import { call } from "./engine";
import { queryClient } from "./query-client";
import { qk } from "./queries";
import { navigate } from "./router";
import { toast, toastError } from "./toast";
import type { ApplyResult } from "@mellow/core/types";
import { forgetUndo, pushUndo } from "./undo";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Approve proposals; returns undo ids. Shows errors per proposal. */
export async function approve(ids: number[]): Promise<ApplyResult | null> {
  try {
    const r = await call<ApplyResult>("applyProposals", ids);
    for (const err of r.errors) toast(err.error, "error");
    void queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
    if (r.undo_ids.length) pushUndo(`approving ${plural(r.applied.length, "change")}`, () => call("undo", r.undo_ids), `apply:${r.undo_ids.join(",")}`);
    return r;
  } catch (e) {
    toastError(e);
    return null;
  }
}

export async function undoApply(undoIds: number[]) {
  forgetUndo(`apply:${undoIds.join(",")}`);
  try {
    const r = await call<{ undone: number[]; errors: { id: number; error: string }[] }>("undo", undoIds);
    if (r.errors.length) toast(r.errors[0]!.error, "error");
    else toast(`Undid ${r.undone.length} change${r.undone.length === 1 ? "" : "s"}`);
    void queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
  } catch (e) {
    toastError(e);
  }
}

/** One-off approve (outside the inbox): toast with Undo for 30 s. */
export async function approveWithToast(ids: number[]) {
  const r = await approve(ids);
  if (r && r.undo_ids.length) {
    toast(`${r.applied.length} change${r.applied.length === 1 ? "" : "s"} applied`, "success", { ms: 30_000, action: { label: "Undo", run: () => void undoApply(r.undo_ids) } });
  }
}

/** Dismiss suggestions; ⌘Z brings them back. */
export async function dismiss(ids: number[]): Promise<boolean> {
  if (!ids.length) return false;
  try {
    await call("skipProposals", ids);
    pushUndo(`dismissing ${plural(ids.length, "suggestion")}`, () => call("restoreProposals", ids));
    void queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
    return true;
  } catch (e) {
    toastError(e);
    return false;
  }
}

/** Take an answer back so the question can be answered again. */
export async function reopenQuestion(id: number) {
  try {
    await call("reopenQuestion", id);
    void queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
  } catch (e) {
    toastError(e);
  }
}

/** ⌘R / "Get updates": start a sync and show the sync screen. */
export async function startUpdates() {
  try {
    const settings = queryClient.getQueryData<Settings>(qk.settings);
    const state = await call<SyncState>("startSync", { deep: settings?.deep_sync ?? true });
    queryClient.setQueryData(qk.sync, state);
    navigate("/sync");
  } catch (e) {
    toastError(e);
  }
}
