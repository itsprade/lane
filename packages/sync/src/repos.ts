// Onboarding: find git repos under the user's code folders and suggest projects.
import { readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { suggestKey, type RepoCandidate } from "@mellow/core";
import { githubFromRemote } from "./git.ts";
import { expandHome, mapLimit, type Runner } from "./run.ts";

const SKIP = new Set(["node_modules", "Library", "vendor", "Pods", "build", "dist", "target"]);

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function hasGit(p: string): boolean {
  try {
    statSync(join(p, ".git")); // dir, or file for worktrees/submodules
    return true;
  } catch {
    return false;
  }
}

/** Repos at `dir` itself or up to `depth` levels below it. Doesn't descend into repos. */
export function findRepos(dir: string, depth = 2): string[] {
  const out: string[] = [];
  const walk = (p: string, d: number) => {
    if (hasGit(p)) {
      out.push(p);
      return;
    }
    if (d === 0) return;
    let entries: string[];
    try {
      entries = readdirSync(p);
    } catch {
      return;
    }
    for (const e of entries.sort()) {
      if (e.startsWith(".") || SKIP.has(e)) continue;
      const c = join(p, e);
      if (isDir(c)) walk(c, d - 1);
    }
  };
  if (isDir(dir)) walk(dir, depth);
  return out;
}

const norm = (p: string) => resolve(expandHome(p)).replace(/\/+$/, "");

export { suggestKey };

export async function scanRepos(opts: { dirs: string[]; run: Runner; git: string | null; projects: { key: string; repo_path: string | null }[] }): Promise<RepoCandidate[]> {
  const paths = [...new Set(opts.dirs.flatMap((d) => findRepos(norm(d))))];
  const taken = new Set(opts.projects.map((p) => p.key.toUpperCase()));
  const byPath = new Map(opts.projects.filter((p) => p.repo_path).map((p) => [norm(p.repo_path!), p.key]));
  const remotes = await mapLimit(paths, 8, async (p) => {
    if (!opts.git) return null;
    const r = await opts.run([opts.git, "-C", p, "remote", "get-url", "origin"], { timeoutMs: 5_000 });
    return r.code === 0 ? githubFromRemote(r.stdout) : null;
  });
  return paths.map((path, i) => {
    const existing = byPath.get(path);
    const github = remotes[i] ?? null;
    const name = basename(path);
    let key: string;
    if (existing) key = existing;
    else {
      key = suggestKey(github?.split("/")[1] ?? name, taken);
      taken.add(key);
    }
    return { path, name, github, suggested_key: key, already_added: !!existing };
  });
}
