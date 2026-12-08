import { useSyncExternalStore } from "react";
import { errorMessage } from "./engine";

export type Toast = { id: number; kind: "info" | "error" | "success"; text: string; action?: { label: string; run: () => void } };

let toasts: Toast[] = [];
let seq = 1;
const subs = new Set<() => void>();
const notify = () => subs.forEach((s) => s());

export function toast(text: string, kind: Toast["kind"] = "info", opts: { action?: Toast["action"]; ms?: number } = {}) {
  const t: Toast = { id: seq++, kind, text, ...(opts.action ? { action: opts.action } : {}) };
  toasts = [...toasts.slice(-3), t];
  notify();
  setTimeout(() => dismissToast(t.id), opts.ms ?? (kind === "error" ? 6000 : 3000));
  return t.id;
}

export function toastError(e: unknown) {
  const msg = errorMessage(e);
  toast(msg, "error");
}

export function dismissToast(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  notify();
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => toasts,
  );
}
