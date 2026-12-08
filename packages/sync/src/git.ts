// Local git: recent branches and remotes.
import type { Runner } from "./run.ts";

export type Branch = { name: string; date: string; upstream: string | null; author_email: string | null; subject: string };

const SEP = "\u001f";
export const BRANCH_FORMAT = ["%(refname:short)", "%(committerdate:iso-strict)", "%(upstream:short)", "%(authoremail)", "%(subject)"].join("%1f");

export function parseBranches(out: string): Branch[] {
  return out
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      const [name = "", date = "", upstream = "", email = "", ...rest] = l.split(SEP);
      return { name, date, upstream: upstream || null, author_email: email.replace(/^<|>$/g, "").toLowerCase() || null, subject: rest.join(SEP) };
    })
    .filter((b) => b.name && b.date);
}

const MAINLINE = new Set(["main", "master", "develop", "development", "dev", "trunk", "staging", "production", "gh-pages"]);

export function isMainline(name: string, defaultBranch: string | null): boolean {
  return name === defaultBranch || MAINLINE.has(name) || /^release[/-]/.test(name);
}

/** Branches with a commit in the window, not mainline, last commit by me (when my email is known). */
export function recentBranches(branches: Branch[], opts: { now: Date; days: number; defaultBranch: string | null; email: string | null }): Branch[] {
  const cutoff = opts.now.getTime() - opts.days * 86_400_000;
  return branches.filter((b) => {
    const t = Date.parse(b.date);
    if (!Number.isFinite(t) || t < cutoff) return false;
    if (isMainline(b.name, opts.defaultBranch)) return false;
    if (opts.email && b.author_email && b.author_email !== opts.email.toLowerCase()) return false;
    return true;
  });
}

export async function readBranches(run: Runner, git: string, repo: string): Promise<{ branches: Branch[]; defaultBranch: string | null; email: string | null }> {
  const [refs, head, email] = await Promise.all([
    run([git, "-C", repo, "for-each-ref", "--sort=-committerdate", "refs/heads", `--format=${BRANCH_FORMAT}`], { timeoutMs: 10_000 }),
    run([git, "-C", repo, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { timeoutMs: 5_000 }),
    run([git, "-C", repo, "config", "user.email"], { timeoutMs: 5_000 }),
  ]);
  if (refs.code !== 0) throw new Error(`git for-each-ref failed in ${repo}: ${refs.stderr.trim().split("\n")[0] ?? ""}`);
  const def = head.code === 0 ? head.stdout.trim().replace(/^origin\//, "") || null : null;
  return { branches: parseBranches(refs.stdout), defaultBranch: def, email: email.code === 0 ? email.stdout.trim() || null : null };
}

/** Has the repo's configured user committed on any branch in the last `days` days? */
export async function hasRecentCommits(run: Runner, git: string, repo: string, days: number): Promise<boolean> {
  const email = await run([git, "-C", repo, "config", "user.email"], { timeoutMs: 5_000 });
  const who = email.code === 0 ? email.stdout.trim() : "";
  if (!who) return false;
  const r = await run([git, "-C", repo, "log", "-1", "--all", `--since=${days}.days`, `--author=${who}`, "--format=%H"], { timeoutMs: 10_000 });
  return r.code === 0 && r.stdout.trim().length > 0;
}

/** "owner/repo" for github.com remotes (https, ssh, scp-style), else null. */
export function githubFromRemote(url: string): string | null {
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** "fix/sync-retry_loop" → "Sync retry loop". Derived from the name only; nothing invented. */
export function branchTitle(name: string): string {
  const last = name.split("/").filter(Boolean).at(-1) ?? name;
  const words = last.replace(/[-_.]+/g, " ").trim();
  if (!words) return name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Task ids mentioned in a branch name, e.g. "app-12-fix-sync" → ["APP-12"]. */
export function taskIdsInBranch(name: string): string[] {
  return [...name.matchAll(/(?:^|[^a-z0-9])([a-z][a-z0-9]{1,9}-\d+)(?=$|[^0-9])/gi)].map((m) => m[1]!.toUpperCase());
}
