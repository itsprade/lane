// Going back from a task returns to the exact screen you came from, scrolled where you left it.
import { navigate } from "./router";

const scrollByHash = new Map<string, number>();
let from: string | null = null;
let current = typeof window !== "undefined" ? window.location.hash : "";

const isTask = (h: string) => /^#\/task\//.test(h);

/** The list/board/inbox screen a task was opened from (its hash), if any. */
export function backTarget(): string | null {
  return from;
}

/** Back to where the task was opened from; falls back to `fallback`. */
export function goBack(fallback: string) {
  navigate(from ?? fallback);
}

function restoreScroll(hash: string) {
  const want = scrollByHash.get(hash);
  if (!want) return;
  let tries = 0;
  // Content may still be rendering (cached queries render in a frame or two): retry briefly.
  const step = () => {
    const el = document.querySelector<HTMLElement>(".page-body");
    if (el) {
      el.scrollTop = want;
      if (Math.abs(el.scrollTop - want) < 2) return;
    }
    if (++tries < 30) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function initNavMemory() {
  // Record scroll as it happens, keyed by the screen it happened on.
  document.addEventListener(
    "scroll",
    (e) => {
      const t = e.target as HTMLElement | null;
      if (t?.classList?.contains("page-body")) scrollByHash.set(window.location.hash, t.scrollTop);
    },
    true,
  );
  window.addEventListener("hashchange", () => {
    const next = window.location.hash;
    // Opening a task (or moving task → task with J/K) keeps the screen it all started from.
    if (isTask(next) && !isTask(current)) from = current;
    if (!isTask(next)) restoreScroll(next);
    current = next;
  });
}
