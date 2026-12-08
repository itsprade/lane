// The only way the UI talks to data: the engine (`mellow-mcp engine`).
// In Tauri: `engine_call` command + Tauri events. In a plain browser: the Vite bridge (vite.config.ts).
import type { SyncState } from "@mellow/core/types";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type EngineEvent = "db-changed" | "sync" | "engine-ready";

export class EngineError extends Error {
  constructor(
    message: string,
    public code: string = "internal",
  ) {
    super(message);
  }
}

export async function call<T>(method: string, ...params: unknown[]): Promise<T> {
  // Trailing undefineds would become nulls on the wire and override engine defaults.
  while (params.length && params[params.length - 1] === undefined) params.pop();
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<T>("engine_call", { method, params });
    } catch (e) {
      const err = e as { message?: string; code?: string } | string;
      if (typeof err === "string") throw new EngineError(err);
      throw new EngineError(err?.message ?? String(e), err?.code);
    }
  }
  const res = await fetch("/__engine", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string; code?: string } };
  if (body.error) throw new EngineError(body.error.message, body.error.code);
  return body.result as T;
}

type Listener = (data: unknown) => void;
const listeners = new Map<EngineEvent, Set<Listener>>();
let wired = false;

function emit(name: EngineEvent, data: unknown) {
  for (const cb of listeners.get(name) ?? []) cb(data);
}

function wire() {
  if (wired) return;
  wired = true;
  const names: EngineEvent[] = ["db-changed", "sync", "engine-ready"];
  if (isTauri) {
    void import("@tauri-apps/api/event").then(({ listen }) => {
      for (const n of names) void listen(n, (e) => emit(n, e.payload));
    });
  } else {
    const es = new EventSource("/__engine/events");
    for (const n of names) {
      es.addEventListener(n, (e) => {
        let data: unknown = null;
        try {
          data = JSON.parse((e as MessageEvent).data);
        } catch {}
        emit(n, data);
      });
    }
  }
}

export function onEvent(name: "sync", cb: (s: SyncState) => void): () => void;
export function onEvent(name: EngineEvent, cb: Listener): () => void;
export function onEvent(name: EngineEvent, cb: (d: never) => void): () => void {
  wire();
  const set = listeners.get(name) ?? listeners.set(name, new Set()).get(name)!;
  set.add(cb as Listener);
  return () => set.delete(cb as Listener);
}

export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
