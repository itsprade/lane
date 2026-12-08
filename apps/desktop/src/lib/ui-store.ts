// App-wide UI state that isn't server data: open modals, last list for J/K.
import { useSyncExternalStore } from "react";
import type { Lane } from "@mellow/core/types";

export type UiState = {
  newTask: null | { lane?: Lane; project?: string | null };
  handoff: null | { taskId: string; subtaskId: number | null };
  search: boolean;
  /** Ids of the last list the user looked at, for J/K on the detail page. */
  lastList: string[];
  filter: { project: string | null; priority: string | null; showDone: boolean };
};

let state: UiState = { newTask: null, handoff: null, search: false, lastList: [], filter: { project: null, priority: null, showDone: false } };
const subs = new Set<() => void>();

export function setUi(patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  subs.forEach((s) => s());
}
export function getUi() {
  return state;
}
export function useUi<T>(sel: (s: UiState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => sel(state),
  );
}

export const openNewTask = (opts: UiState["newTask"] = {}) => setUi({ newTask: opts ?? {} });
export const openHandoff = (taskId: string, subtaskId: number | null = null) => setUi({ handoff: { taskId, subtaskId } });
