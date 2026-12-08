import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");

/**
 * Browser bridge to the engine, for `bun run dev:web` and Playwright (no Tauri).
 *   POST /__engine {method, params} → {result} | {error}
 *   GET  /__engine/events            → SSE: db-changed, sync, engine-ready
 *   POST /__dev/seed-extras          → runs e2e/seed-extras.ts (proposals, sessions, MCP calls)
 * The engine is spawned lazily, so `tauri dev` (which also runs Vite) doesn't start a second one.
 */
function engineBridge(): Plugin {
  const dbPath = process.env.MELLOW_DB || resolve(repoRoot, ".dev/lane-dev.db");
  let child: ChildProcess | null = null;
  let buf = "";
  let nextId = 1;
  const pending = new Map<number, (msg: { result?: unknown; error?: unknown }) => void>();
  const clients = new Set<ServerResponse>();
  let stopping = false;

  const broadcast = (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data ?? null)}\n\n`;
    for (const c of clients) c.write(payload);
  };

  const ensure = () => {
    if (child) return child;
    mkdirSync(dirname(dbPath), { recursive: true });
    const proc = spawn("bun", [resolve(repoRoot, "packages/mcp/src/main.ts"), "engine"], {
      cwd: repoRoot,
      env: { ...process.env, MELLOW_DB: dbPath },
      stdio: ["pipe", "pipe", "inherit"],
    });
    child = proc;
    proc.stdout!.setEncoding("utf8");
    proc.stdout!.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg: { id?: number; result?: unknown; error?: unknown; event?: string; data?: unknown };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof msg.id === "number") {
          const cb = pending.get(msg.id);
          pending.delete(msg.id);
          cb?.(msg);
        } else if (msg.event) {
          broadcast(msg.event === "ready" ? "engine-ready" : msg.event, msg.data);
        }
      }
    });
    proc.on("exit", (code) => {
      if (child === proc) child = null;
      buf = "";
      for (const [, cb] of pending) cb({ error: { message: `engine exited (${code})`, code: "internal" } });
      pending.clear();
      if (!stopping) console.warn(`[lane] engine exited with ${code}; it restarts on the next call`);
    });
    return proc;
  };

  const call = (method: string, params: unknown[]) =>
    new Promise<{ result?: unknown; error?: unknown }>((res) => {
      const id = nextId++;
      pending.set(id, res);
      ensure().stdin!.write(`${JSON.stringify({ id, method, params })}\n`);
    });

  const readBody = (req: IncomingMessage) =>
    new Promise<string>((res, rej) => {
      let s = "";
      req.setEncoding("utf8");
      req.on("data", (c: string) => (s += c));
      req.on("end", () => res(s));
      req.on("error", rej);
    });

  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body));
  };

  return {
    name: "lane-engine-bridge",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.on("close", () => {
        stopping = true;
        child?.kill();
      });
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split("?")[0];
        if (url === "/__engine" && req.method === "POST") {
          try {
            const { method, params = [] } = JSON.parse(await readBody(req));
            if (typeof method !== "string") return json(res, 400, { error: { message: "method required", code: "invalid" } });
            const out = await call(method, Array.isArray(params) ? params : [params]);
            return json(res, 200, "error" in out && out.error ? { error: out.error } : { result: out.result ?? null });
          } catch (e) {
            return json(res, 500, { error: { message: (e as Error).message, code: "internal" } });
          }
        }
        if (url === "/__engine/events") {
          ensure();
          res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
          res.write(": connected\n\n");
          clients.add(res);
          const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
          req.on("close", () => {
            clearInterval(ping);
            clients.delete(res);
          });
          return;
        }
        if (url === "/__dev/seed-extras" && req.method === "POST") {
          const p = spawn("bun", [resolve(here, "e2e/seed-extras.ts")], { cwd: repoRoot, env: { ...process.env, MELLOW_DB: dbPath } });
          let out = "";
          p.stdout.on("data", (c) => (out += c));
          p.stderr.on("data", (c) => (out += c));
          p.on("exit", (code) => json(res, code === 0 ? 200 : 500, { ok: code === 0, output: out }));
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), engineBridge()],
  clearScreen: false,
  server: {
    port: Number(process.env.VITE_PORT) || 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/e2e/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "safari16",
    outDir: "dist",
  },
});
