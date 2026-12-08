// ⌘Z: one app-wide undo stack for the things you do in Mellow (approve, dismiss, answer, edits, moves).
// Text fields keep their own native undo; this only runs when you're not typing.
import { queryClient } from "./query-client";
import { toast, toastError } from "./toast";

type Entry = { label: string; run: () => Promise<unknown>; key?: string };
const stack: Entry[] = [];
const MAX = 50;

/** Remember how to take an action back. `label` reads as "Undid <label>". */
export function pushUndo(label: string, run: () => Promise<unknown>, key?: string) {
  stack.push({ label, run, ...(key ? { key } : {}) });
  if (stack.length > MAX) stack.shift();
}

/** Drop an entry that was undone some other way (an inline Undo button). */
export function forgetUndo(key: string) {
  const i = stack.findIndex((e) => e.key === key);
  if (i >= 0) stack.splice(i, 1);
}

export async function undoLast() {
  const e = stack.pop();
  if (!e) {
    toast("Nothing to undo");
    return;
  }
  try {
    await e.run();
    toast(`Undid ${e.label}`);
  } catch (err) {
    toastError(err);
  } finally {
    void queryClient.invalidateQueries({ predicate: (q) => !q.meta?.static });
  }
}
