import { useSyncExternalStore } from "react";
import type { Lane } from "@mellow/core/types";

export type Route =
  | { name: "inbox" }
  | { name: "all" }
  | { name: "board" }
  | { name: "lane"; lane: Lane }
  | { name: "project"; key: string; view: "list" | "board" }
  | { name: "task"; id: string; subtask: number | null }
  | { name: "settings"; section: string | null }
  | { name: "onboarding" }
  | { name: "sync" }
  | { name: "sessions" }
  | { name: "this_week" }
  | { name: "tray" };

const LANE_SET = new Set(["backlog", "in_progress", "waiting", "done_week", "done"]);

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [a, b, c] = parts;
  switch (a) {
    case "inbox":
      return { name: "inbox" };
    case "all":
      return { name: "all" };
    case "board":
      return { name: "board" };
    case "week":
      return { name: "all" }; // the Week view was removed
    case "lane":
      return b && LANE_SET.has(b) ? { name: "lane", lane: b as Lane } : { name: "all" };
    case "project":
      return b ? { name: "project", key: b, view: c === "board" ? "board" : "list" } : { name: "all" };
    case "task":
      return b ? { name: "task", id: b.toUpperCase(), subtask: c ? Number(c) || null : null } : { name: "all" };
    case "settings":
      return { name: "settings", section: b ?? null };
    case "onboarding":
      return { name: "onboarding" };
    case "sync":
      return { name: "sync" };
    case "sessions":
      return { name: "sessions" };
    case "this-week":
      return { name: "this_week" };
    case "tray":
      return { name: "tray" };
    default:
      return { name: "inbox" };
  }
}

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}

export function useRoute(): Route {
  const hash = useHash();
  return parseHash(hash);
}

export function navigate(path: string) {
  const h = path.startsWith("#") ? path : `#${path}`;
  if (window.location.hash !== h) window.location.hash = h;
}

const VIEW_KEY = "mellow.view";
/** The last list/board choice, so All tasks and projects open the way you left them. */
export function savedView(): "list" | "board" {
  try { return localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list"; } catch { return "list"; }
}
export function saveView(v: "list" | "board") {
  try { localStorage.setItem(VIEW_KEY, v); } catch { /* not saved */ }
}

export const href = {
  all: () => (savedView() === "board" ? "#/board" : "#/all"),
  task: (id: string, subtask?: number | null) => `#/task/${id}${subtask ? `/${subtask}` : ""}`,
  lane: (l: Lane) => `#/lane/${l}`,
  project: (k: string, view: "list" | "board" = savedView()) => `#/project/${k}${view === "board" ? "/board" : ""}`,
};
