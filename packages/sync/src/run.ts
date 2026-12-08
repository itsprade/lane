// Command running + binary lookup. GUI apps on macOS get a minimal PATH, so every
// lookup and child process also searches the usual install locations.
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type RunResult = { code: number; stdout: string; stderr: string };
export type RunOptions = { cwd?: string; timeoutMs?: number; env?: Record<string, string> };
/** Runs argv (no shell). Never throws: a missing binary is code 127. */
export type Runner = (cmd: string[], opts?: RunOptions) => Promise<RunResult>;

export function extraPathDirs(home = homedir()): string[] {
  return ["/opt/homebrew/bin", "/usr/local/bin", join(home, ".local/bin"), join(home, ".claude/local"), join(home, ".bun/bin"), join(home, ".npm-global/bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
}

/** PATH plus the usual install dirs, de-duplicated, in that order. */
export function augmentedPath(path = process.env.PATH ?? "", home = homedir()): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of [...path.split(":"), ...extraPathDirs(home)]) {
    if (d && !seen.has(d)) {
      seen.add(d);
      out.push(d);
    }
  }
  return out.join(":");
}

/** `which` over the augmented PATH. Returns an absolute path or null. */
export function which(name: string, path = augmentedPath()): string | null {
  for (const dir of path.split(":")) {
    if (!dir) continue;
    const p = join(dir, name);
    try {
      if (!statSync(p).isFile()) continue;
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

export function childEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  env.PATH = augmentedPath();
  // gh: never page or prompt from a background process.
  env.GH_PAGER = "cat";
  env.GH_PROMPT_DISABLED = "1";
  env.NO_COLOR = "1";
  return { ...env, ...extra };
}

export const defaultRunner: Runner = async (cmd, opts = {}) => {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(cmd, { cwd: opts.cwd, env: childEnv(opts.env), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch (e) {
    return { code: 127, stdout: "", stderr: (e as Error).message };
  }
  const timer = setTimeout(() => proc.kill(), opts.timeoutMs ?? 30_000);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout as ReadableStream).text(), new Response(proc.stderr as ReadableStream).text(), proc.exited]);
    return { code, stdout, stderr };
  } finally {
    clearTimeout(timer);
  }
};

/** Promise.all with a concurrency cap. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function expandHome(p: string, home = homedir()): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  return p;
}
