// GitHub through the user's own `gh` CLI: fetching + pure mapping rules.
import { parsePrUrl, startOfWeek, type Lane, type PrState } from "@mellow/core";
import type { Runner } from "./run.ts";

export type GhReviewRequest = { __typename?: string; login?: string; name?: string; slug?: string };
export type GhCheck = { __typename?: string; status?: string; conclusion?: string | null; state?: string };
export type GhPr = {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  reviewDecision?: "" | "REVIEW_REQUIRED" | "APPROVED" | "CHANGES_REQUESTED" | null;
  reviewRequests?: GhReviewRequest[];
  mergedAt?: string | null;
  headRefName?: string;
  statusCheckRollup?: GhCheck[] | null;
  createdAt?: string;
  updatedAt?: string;
};
/** `gh search prs` has a smaller field set. */
export type GhSearchPr = {
  number: number;
  title: string;
  url: string;
  state?: string;
  isDraft?: boolean;
  createdAt?: string;
  updatedAt?: string;
  repository?: { name?: string; nameWithOwner?: string };
  author?: { login?: string };
};

export const PR_FIELDS = "number,title,url,state,isDraft,reviewDecision,reviewRequests,mergedAt,headRefName,statusCheckRollup,createdAt,updatedAt";
export const SEARCH_FIELDS = "number,title,url,state,isDraft,createdAt,updatedAt,repository,author";
export const ISSUE_FIELDS = "number,title,url,state,createdAt,updatedAt,repository,author";

/** Stable key for a PR URL: "owner/repo#N" (lower-case). */
export function prKey(url: string): string | null {
  const p = parsePrUrl(url);
  return p ? `${p.repo.toLowerCase()}#${p.number}` : null;
}

export function prState(pr: Pick<GhPr, "state" | "isDraft" | "reviewDecision">): PrState {
  if (pr.state === "MERGED") return "merged";
  if (pr.state === "CLOSED") return "closed";
  if (pr.isDraft) return "draft";
  if (pr.reviewDecision === "CHANGES_REQUESTED") return "changes";
  if (pr.reviewDecision === "APPROVED") return "approved";
  return "open";
}

export function reviewers(pr: Pick<GhPr, "reviewRequests">): string[] {
  return (pr.reviewRequests ?? []).map((r) => r.login ?? r.slug ?? r.name ?? "").filter(Boolean);
}

export function ciSummary(pr: Pick<GhPr, "statusCheckRollup">): "failing" | "pending" | "passing" | null {
  const checks = pr.statusCheckRollup ?? [];
  if (checks.length === 0) return null;
  const bad = ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"];
  if (checks.some((c) => bad.includes(String(c.conclusion ?? "").toUpperCase()) || bad.includes(String(c.state ?? "").toUpperCase()))) return "failing";
  if (checks.some((c) => (c.status && c.status.toUpperCase() !== "COMPLETED") || ["PENDING", "EXPECTED"].includes(String(c.state ?? "").toUpperCase()))) return "pending";
  return "passing";
}

export type LaneDecision = { changes: { lane: Lane; waiting_on?: string }; reason: string };

/**
 * morning_sync step 2 for one task and one of its PRs:
 * merged → done_week (done if it merged before this week), review requested → waiting (waiting_on = reviewers),
 * changes requested → in_progress. Returns null when nothing should change.
 */
export function decideLane(task: { lane: Lane; waiting_on: string | null }, pr: GhPr, now: Date = new Date()): LaneDecision | null {
  if (task.lane === "done_week" || task.lane === "done") return null;
  const ref = `PR #${pr.number}`;
  const ci = ciSummary(pr);
  const ciNote = ci === "failing" ? " (CI failing)" : "";
  if (pr.state === "MERGED") {
    const before = !!pr.mergedAt && Date.parse(pr.mergedAt) < startOfWeek(now).getTime();
    return { changes: { lane: before ? "done" : "done_week" }, reason: `${ref} was merged${pr.mergedAt ? ` ${pr.mergedAt.slice(0, 10)}` : ""}` };
  }
  if (pr.state !== "OPEN" || pr.isDraft) return null;
  const who = reviewers(pr);
  // Pending review requests win over an old "changes requested": the author re-requested review.
  if (who.length > 0 && pr.reviewDecision !== "APPROVED") {
    const waiting_on = who.join(", ");
    if (task.lane === "waiting" && (task.waiting_on ?? "") === waiting_on) return null;
    return { changes: { lane: "waiting", waiting_on }, reason: `${ref} is waiting for review from ${waiting_on}${ciNote}` };
  }
  if (pr.reviewDecision === "CHANGES_REQUESTED") {
    if (task.lane === "in_progress") return null;
    return { changes: { lane: "in_progress" }, reason: `Changes were requested on ${ref}${ciNote}` };
  }
  return null;
}

/** For a task with several PRs: the first open PR with a decision wins, else the latest merged one. */
export function decideForTask(task: { lane: Lane; waiting_on: string | null }, prs: GhPr[], now: Date = new Date()): { pr: GhPr; decision: LaneDecision } | null {
  const open = prs.filter((p) => p.state === "OPEN");
  if (open.length > 0) {
    for (const pr of open) {
      const decision = decideLane(task, pr, now);
      if (decision) return { pr, decision };
    }
    return null;
  }
  const merged = prs.filter((p) => p.state === "MERGED").sort((a, b) => String(b.mergedAt ?? "").localeCompare(String(a.mergedAt ?? "")));
  if (merged[0]) {
    const decision = decideLane(task, merged[0], now);
    return decision ? { pr: merged[0], decision } : null;
  }
  return null;
}

function parseJson<T>(out: string): T {
  return JSON.parse(out || "null") as T;
}

export class GhError extends Error {}

export async function ghJson<T>(run: Runner, gh: string, args: string[]): Promise<T> {
  const r = await run([gh, ...args], { timeoutMs: 20_000 });
  if (r.code !== 0) throw new GhError(`gh ${args.slice(0, 2).join(" ")} failed: ${(r.stderr || r.stdout).trim().split("\n")[0] ?? `exit ${r.code}`}`);
  return parseJson<T>(r.stdout);
}

export const fetchMyPrs = (run: Runner, gh: string, repo: string) =>
  ghJson<GhPr[]>(run, gh, ["pr", "list", "--repo", repo, "--author", "@me", "--state", "all", "--json", PR_FIELDS, "--limit", "50"]);

export const fetchPr = (run: Runner, gh: string, url: string) => ghJson<GhPr>(run, gh, ["pr", "view", url, "--json", PR_FIELDS]);

/** Search window: only items with activity on or after this date (YYYY-MM-DD). */
const updatedSince = (since: string) => ["--updated", `>=${since}`];

/**
 * Open PRs whose review is requested of me. By default only requests made to me by name:
 * `review-requested:@me` also matches every team I'm on, which is mostly noise.
 */
export const fetchReviewRequests = (run: Runner, gh: string, opts: { since: string; teams?: boolean }) =>
  ghJson<GhSearchPr[]>(run, gh, [
    "search",
    "prs",
    ...(opts.teams ? ["--review-requested=@me"] : ["user-review-requested:@me"]),
    "--state",
    "open",
    ...updatedSince(opts.since),
    "--json",
    SEARCH_FIELDS,
    "--limit",
    "50",
  ]);

export const fetchMyOpenPrsAnywhere = (run: Runner, gh: string, opts: { since: string }) =>
  ghJson<GhSearchPr[]>(run, gh, ["search", "prs", "--author=@me", "--state", "open", ...updatedSince(opts.since), "--json", SEARCH_FIELDS, "--limit", "50"]);

/** Open issues assigned to me. Same field set as a PR search result. */
export const fetchAssignedIssues = (run: Runner, gh: string, opts: { since: string }) =>
  ghJson<GhSearchPr[]>(run, gh, ["search", "issues", "--assignee=@me", "--state", "open", ...updatedSince(opts.since), "--json", ISSUE_FIELDS, "--limit", "50"]);

/** null when signed in, otherwise a short reason. */
/** The signed-in GitHub username, or null if gh can't tell. */
export async function fetchLogin(run: Runner, gh: string): Promise<string | null> {
  const r = await run([gh, "api", "user", "--jq", ".login"], { timeoutMs: 10_000 });
  const login = r.code === 0 ? r.stdout.trim() : "";
  return login || null;
}

/** Orgs the signed-in user belongs to (for the Settings picker). */
export async function fetchOrgs(run: Runner, gh: string): Promise<string[]> {
  const r = await run([gh, "api", "user/orgs", "--jq", ".[].login"], { timeoutMs: 10_000 });
  return r.code === 0 ? r.stdout.split("\n").map((x) => x.trim()).filter(Boolean) : [];
}

export async function ghAuthProblem(run: Runner, gh: string): Promise<string | null> {
  const r = await run([gh, "auth", "status"], { timeoutMs: 10_000 });
  if (r.code === 0) return null;
  return "gh is not signed in: run `gh auth login`";
}
