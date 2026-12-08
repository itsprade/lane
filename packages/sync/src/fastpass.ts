// The fast pass of "Get updates": gh + git, no AI. Same rules as morning_sync steps 2–3.
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { githubOwnerAllowed, MellowError, type MellowService, type Project, type Proposal, type SyncFound, type SyncSourceStatus } from "@mellow/core";
import { decideForTask, fetchAssignedIssues, fetchLogin, fetchMyOpenPrsAnywhere, fetchMyPrs, fetchPr, fetchReviewRequests, ghAuthProblem, prKey, prState, reviewers, type GhPr, type GhSearchPr } from "./github.ts";
import { branchTitle, hasRecentCommits, readBranches, recentBranches, taskIdsInBranch } from "./git.ts";
import { scanRepos } from "./repos.ts";
import { mapLimit, type Runner } from "./run.ts";

export const GITHUB_ACTOR = "github";
export const GIT_ACTOR = "git";

export type FastPassOptions = {
  run: Runner;
  gh: string | null;
  git: string | null;
  sources?: { github: boolean; local_repos: boolean };
  now?: Date;
  /** Branch window (days). */
  branchDays?: number;
  /** GitHub window (days): PRs and issues with no activity for longer are left out. */
  githubDays?: number;
  /** Folders to look for repos in; repos with my recent commits become projects. Omit to skip. */
  scanDirs?: string[];
  /** "Recent" for project discovery (days). */
  activeDays?: number;
  onSource?: (s: SyncSourceStatus) => void;
  onFound?: (f: SyncFound) => void;
  isCancelled?: () => boolean;
};

export type FastPassResult = {
  /** Status updates on existing tasks (PR merged, review requested…). */
  found: SyncFound[];
  /** New work for the agent to turn into tasks. */
  leads: Lead[];
  sources: SyncSourceStatus[];
  errors: string[];
  skipped_duplicates: number;
};

type Ctx = {
  lane: MellowService;
  now: Date;
  found: SyncFound[];
  errors: string[];
  dup: { n: number };
  onFound?: (f: SyncFound) => void;
  /** Local checkouts by lower-cased "owner/repo", so GitHub-discovered projects get a repo_path. */
  localByGithub: Map<string, string>;
  /** Start of the GitHub window, ISO. Only items active since then are listed. */
  since: string;
  leads: Lead[];
};

/** How far back Get updates looks on GitHub. */
export const GITHUB_DAYS = 45;

const activeSince = (ctx: Ctx, at: string | null | undefined) => !at || at >= ctx.since;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Find or create a project; returns its key when it was just created. */
function adoptRepo(ctx: Ctx, input: { github?: string | null; repo_path?: string | null; name?: string }): string | null {
  try {
    const repo_path = input.repo_path ?? (input.github ? ctx.localByGithub.get(input.github.toLowerCase()) : null) ?? null;
    const r = ctx.lane.ensureProject({ ...input, repo_path });
    return r.created ? r.project.key : null;
  } catch (e) {
    ctx.errors.push(`project for ${input.github ?? input.repo_path}: ${(e as Error).message}`);
    return null;
  }
}

const isConflict = (e: unknown) => e instanceof MellowError && e.code === "conflict";

/** Task already holding this PR (any lane), via search-before-create. */
export function taskForPr(lane: MellowService, url: string): string | null {
  const key = prKey(url);
  if (!key) return null;
  for (const h of lane.search(url, true)) {
    if (h.matched === "link" && h.snippet && prKey(h.snippet) === key) return h.id;
  }
  // Search reports one link per task; fall back to the full task for multi-link tasks.
  for (const h of lane.search(url, true)) {
    if (h.matched === "link" && lane.getTask(h.id).links.some((l) => prKey(l.url) === key)) return h.id;
  }
  return null;
}

/** Task already holding this exact link URL (issues; PRs go through taskForPr). */
function taskForUrl(lane: MellowService, url: string): string | null {
  const want = url.replace(/\/+$/, "").toLowerCase();
  for (const h of lane.search(url, true)) {
    if (h.matched === "link" && lane.getTask(h.id).links.some((l) => l.url.replace(/\/+$/, "").toLowerCase() === want)) return h.id;
  }
  return null;
}

function record(ctx: Ctx, p: Proposal, from: SyncFound["from"], title: string) {
  const f: SyncFound = { proposal_id: p.id, task_id: p.task_id, title, from, bucket: p.bucket };
  ctx.found.push(f);
  ctx.onFound?.(f);
}

function propose(ctx: Ctx, fn: () => Proposal | null, from: SyncFound["from"], title: string) {
  try {
    const p = fn();
    if (p) record(ctx, p, from, title);
  } catch (e) {
    if (isConflict(e)) ctx.dup.n++;
    else ctx.errors.push(`${title}: ${(e as Error).message}`);
  }
}

/** Is there already an open change proposal that sets these exact values? */
export function alreadyProposed(open: Proposal[], changes: Record<string, unknown>): boolean {
  return open.some((p) => p.kind === "change" && p.changes && Object.entries(changes).every(([k, v]) => k in p.changes! && String(p.changes![k]!.to ?? "") === String(v ?? "")));
}

// ───────────────────────────── GitHub ─────────────────────────────

export type GithubData = {
  /** gh pr list --author @me per project github repo. */
  myPrs: Map<string, GhPr[]>;
  /** Any PR fetched, by prKey. */
  prs: Map<string, GhPr>;
  reviewRequests: GhSearchPr[];
  issues: GhSearchPr[];
};

/** Linked PRs on active tasks → lane proposals + link state. */
export function applyLinkedPrs(ctx: Ctx, data: GithubData): number {
  let checked = 0;
  for (const s of ctx.lane.listTasks({ lane: ["backlog", "in_progress", "waiting"], has_pr: true })) {
    const task = ctx.lane.getTask(s.id);
    const linked = task.links.filter((l) => l.kind === "pr");
    const prs: GhPr[] = [];
    for (const l of linked) {
      const pr = data.prs.get(prKey(l.url) ?? "");
      if (!pr) continue;
      checked++;
      prs.push(pr);
      const state = prState(pr);
      if (state !== l.state) {
        try {
          ctx.lane.addLink(task.id, { kind: "pr", url: l.url, title: l.title, state }, GITHUB_ACTOR, GITHUB_ACTOR);
        } catch (e) {
          ctx.errors.push(`${task.id}: ${(e as Error).message}`);
        }
      }
    }
    const d = decideForTask({ lane: task.lane, waiting_on: task.waiting_on }, prs, ctx.now);
    if (!d) continue;
    if (alreadyProposed(task.proposals, d.decision.changes)) continue;
    // Source = the URL exactly as linked, so core marks it a safe PR-event change.
    const url = linked.find((l) => prKey(l.url) === prKey(d.pr.url))?.url ?? d.pr.url;
    propose(
      ctx,
      () => ctx.lane.proposeChange(task.id, { changes: d.decision.changes, reason: d.decision.reason, source: { url, title: `PR #${d.pr.number}`, kind: "github" }, confidence: "high" }, GITHUB_ACTOR).proposal,
      "github",
      task.title,
    );
  }
  return checked;
}

// ───────────────────────────── Leads ─────────────────────────────
// New work is never turned into tasks here. The fast pass only lists what it found (leads); the user's
// agent reads them next to Slack and meeting notes and writes proper tasks, grouping what belongs together.

/** Something new the agent should look at: not linked to any task yet. */
export type Lead = {
  kind: "my_pr" | "review" | "issue" | "branch";
  title: string;
  /** PR / issue / branch URL; a file:// URL for a local-only branch. */
  url: string;
  /** "owner/repo" on GitHub, or the folder name for a local-only repo. */
  repo: string;
  /** Project key when the repo is a Mellow project. */
  project: string | null;
  /** Facts in a few words: state, who, age. */
  detail: string;
  updated_at: string | null;
};

const addLead = (ctx: Ctx, l: Lead) => {
  if (!ctx.leads.some((x) => x.url === l.url)) ctx.leads.push(l);
};
const projectFor = (projects: Project[], repo: string) => projects.find((p) => p.github && p.github.toLowerCase() === repo.toLowerCase()) ?? null;
const ageText = (ctx: Ctx, at: string | null | undefined) => {
  if (!at) return "";
  const d = Math.floor((ctx.now.getTime() - Date.parse(at)) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d} days ago`;
};

/** My open PRs with no task. */
export function leadsFromMyPrs(ctx: Ctx, project: Project, prs: GhPr[]) {
  for (const pr of prs) {
    if (pr.state !== "OPEN" || !activeSince(ctx, pr.updatedAt)) continue;
    if (taskForPr(ctx.lane, pr.url)) continue;
    const who = pr.isDraft ? [] : reviewers(pr);
    const state = pr.isDraft ? "draft" : who.length ? `waiting for review from ${who.join(", ")}` : prState(pr) === "changes" ? "changes requested" : prState(pr) === "approved" ? "approved" : "open";
    addLead(ctx, { kind: "my_pr", title: pr.title, url: pr.url, repo: project.github!, project: project.key, detail: `your PR #${pr.number}, ${state}, opened ${ageText(ctx, pr.createdAt)}`, updated_at: pr.updatedAt ?? null });
  }
}

/** Reviews asked of me with no task. */
export function leadsFromReviews(ctx: Ctx, items: GhSearchPr[], projects: Project[]) {
  for (const pr of items) {
    if (taskForPr(ctx.lane, pr.url)) continue;
    const repo = pr.repository?.nameWithOwner ?? prKey(pr.url)?.split("#")[0] ?? "";
    addLead(ctx, {
      kind: "review",
      title: pr.title,
      url: pr.url,
      repo,
      project: projectFor(projects, repo)?.key ?? null,
      detail: `${pr.author?.login ?? "someone"} asked you to review PR #${pr.number}${pr.isDraft ? " (draft)" : ""}, opened ${ageText(ctx, pr.createdAt)}`,
      updated_at: pr.updatedAt ?? null,
    });
  }
}

/** Issues assigned to me with no task. */
export function leadsFromIssues(ctx: Ctx, items: GhSearchPr[], projects: Project[]) {
  for (const issue of items) {
    if (taskForUrl(ctx.lane, issue.url)) continue;
    const repo = issue.repository?.nameWithOwner ?? "";
    addLead(ctx, {
      kind: "issue",
      title: issue.title,
      url: issue.url,
      repo,
      project: projectFor(projects, repo)?.key ?? null,
      detail: `issue #${issue.number} assigned to you${issue.author?.login ? `, opened by ${issue.author.login}` : ""} ${ageText(ctx, issue.createdAt)}`,
      updated_at: issue.updatedAt ?? null,
    });
  }
}

async function githubPass(ctx: Ctx, opts: FastPassOptions): Promise<{ data: GithubData | null; status: SyncSourceStatus }> {
  const base = { source: "github" as const, label: "GitHub" };
  if (!opts.gh) return { data: null, status: { ...base, state: "skipped", detail: "gh CLI not found: brew install gh" } };
  const auth = await ghAuthProblem(opts.run, opts.gh);
  if (auth) return { data: null, status: { ...base, state: "skipped", detail: auth } };
  const gh = opts.gh;
  const data: GithubData = { myPrs: new Map(), prs: new Map(), reviewRequests: [], issues: [] };
  const errors: string[] = [];
  const allowed = (repo: string | null | undefined) => !!repo && githubOwnerAllowed(repo, ctx.lane.getSettings());
  const repoOf = (p: GhSearchPr) => p.repository?.nameWithOwner ?? prKey(p.url)?.split("#")[0];
  let ignored = 0;
  const keep = (list: GhSearchPr[]) => list.filter((p) => (allowed(repoOf(p)) ? true : (ignored++, false)));
  // Only things I'm directly part of: my PRs, reviews asked of me by name (teams only if Settings says so),
  // issues assigned to me. All within the window, so stale requests don't flood the first run.
  const since = ctx.since.slice(0, 10);
  const teams = ctx.lane.getSettings().github_team_reviews;
  const safe = (p: Promise<GhSearchPr[]>) =>
    p.catch((e: Error) => {
      errors.push(e.message);
      return [] as GhSearchPr[];
    });
  const [allReviews, allAuthored, allIssues] = await Promise.all([
    safe(fetchReviewRequests(opts.run, gh, { since, teams })),
    safe(fetchMyOpenPrsAnywhere(opts.run, gh, { since })),
    safe(fetchAssignedIssues(opts.run, gh, { since })),
  ]);
  const reviews = keep(allReviews);
  const authored = keep(allAuthored);
  const issues = keep(allIssues);
  // Repos where I have open PRs become projects; review requests and issues never add one.
  const added: string[] = [];
  for (const repo of new Set(authored.map(repoOf).filter((r): r is string => !!r))) {
    const k = adoptRepo(ctx, { github: repo });
    if (k) added.push(k);
  }
  const projects = ctx.lane.listProjects();
  const repos = [...new Set(projects.filter((p) => p.github && allowed(p.github)).map((p) => p.github!))];
  const lists = await mapLimit(repos, 6, async (repo) => {
    try {
      return [repo, await fetchMyPrs(opts.run, gh, repo)] as const;
    } catch (e) {
      errors.push((e as Error).message);
      return [repo, null] as const;
    }
  });
  for (const [repo, prs] of lists) {
    if (!prs) continue;
    data.myPrs.set(repo.toLowerCase(), prs);
    for (const pr of prs) data.prs.set(prKey(pr.url)!, pr);
  }
  data.reviewRequests = reviews;
  data.issues = issues;
  // Linked PRs not covered by the lists above.
  const missing = new Map<string, string>();
  for (const s of ctx.lane.listTasks({ lane: ["backlog", "in_progress", "waiting"], has_pr: true })) {
    for (const l of ctx.lane.getTask(s.id).links) {
      const k = prKey(l.url);
      if (l.kind === "pr" && k && !data.prs.has(k) && allowed(k.split("#")[0])) missing.set(k, l.url);
    }
  }
  await mapLimit([...missing.entries()], 6, async ([k, url]) => {
    try {
      data.prs.set(k, await fetchPr(opts.run, gh, url));
    } catch (e) {
      errors.push((e as Error).message);
    }
  });
  ctx.errors.push(...errors);
  const before = ctx.found.length;
  const leadsBefore = ctx.leads.length;
  const checked = applyLinkedPrs(ctx, data);
  for (const p of projects) {
    const prs = p.github && allowed(p.github) ? data.myPrs.get(p.github.toLowerCase()) : undefined;
    if (prs) leadsFromMyPrs(ctx, p, prs);
  }
  leadsFromReviews(ctx, data.reviewRequests, projects);
  leadsFromIssues(ctx, data.issues, projects);
  const n = ctx.found.length - before;
  const parts = [plural(repos.length, "repo"), plural(checked, "linked PR")];
  if (n) parts.push(plural(n, "update"));
  parts.push(`${plural(ctx.leads.length - leadsBefore, "new item")} for your agent`);
  if (added.length) parts.push(`new project${added.length === 1 ? "" : "s"} ${added.join(", ")}`);
  if (ignored) parts.push(`skipped ${plural(ignored, "PR")} from other accounts`);
  if (errors.length) parts.push(`${errors.length} error${errors.length === 1 ? "" : "s"}: ${errors[0]}`);
  const failedAll = errors.length > 0 && repos.length > 0 && data.myPrs.size === 0 && data.reviewRequests.length === 0 && data.issues.length === 0;
  return { data, status: { ...base, state: failedAll ? "error" : "done", detail: parts.join(" · ") } };
}

// ───────────────────────────── Local repos ─────────────────────────────

async function gitPass(ctx: Ctx, opts: FastPassOptions, gh: GithubData | null, discovered: string[]): Promise<SyncSourceStatus> {
  const base = { source: "local_repos" as const, label: "Code on this Mac" };
  if (!opts.git) return { ...base, state: "skipped", detail: "git not found" };
  const withRepo = ctx.lane.listProjects().filter((p) => p.repo_path);
  if (withRepo.length === 0) return { ...base, state: "done", detail: "No repos with your recent commits" };
  const days = opts.branchDays ?? 14;
  const leadsBefore = ctx.leads.length;
  let seen = 0;
  const notes: string[] = [];
  const reads = await mapLimit(withRepo, 6, async (p) => {
    if (!existsSync(p.repo_path!)) {
      notes.push(`${p.key}: ${p.repo_path} not found`);
      return null;
    }
    try {
      return { p, ...(await readBranches(opts.run, opts.git!, p.repo_path!)) };
    } catch (e) {
      ctx.errors.push((e as Error).message);
      notes.push(`${p.key}: git failed`);
      return null;
    }
  });
  for (const r of reads) {
    if (!r) continue;
    const { p } = r;
    // A branch "has no PR" only if we could actually ask GitHub.
    let prBranches: Set<string> | null = new Set();
    if (p.github) {
      const prs = gh?.myPrs.get(p.github.toLowerCase());
      prBranches = prs ? new Set(prs.map((x) => x.headRefName ?? "").filter(Boolean)) : null;
    }
    if (!prBranches) {
      notes.push(`${p.key}: branches skipped (no GitHub data)`);
      continue;
    }
    for (const b of recentBranches(r.branches, { now: ctx.now, days, defaultBranch: r.defaultBranch, email: r.email })) {
      seen++;
      if (prBranches.has(b.name)) continue;
      if (ctx.lane.search(b.name, true).length > 0) continue;
      if (taskIdsInBranch(b.name).some((id) => ctx.lane.search(id, true).some((h) => h.matched === "id"))) continue;
      const remote = b.upstream?.startsWith("origin/") ? b.upstream.slice("origin/".length) : null;
      const url = p.github && remote ? `https://github.com/${p.github}/tree/${remote.split("/").map(encodeURIComponent).join("/")}` : `${pathToFileURL(p.repo_path!).href}#${encodeURIComponent(b.name)}`;
      addLead(ctx, {
        kind: "branch",
        title: branchTitle(b.name),
        url,
        repo: p.github ?? basename(p.repo_path!),
        project: p.key,
        detail: `branch ${b.name} in ${p.repo_path}, no PR, last commit ${b.date.slice(0, 10)}: "${b.subject}"`,
        updated_at: b.date,
      });
    }
  }
  const n = ctx.leads.length - leadsBefore;
  const parts = [plural(withRepo.length, "repo"), `${seen} recent branch${seen === 1 ? "" : "es"}`, `${n} new branch${n === 1 ? "" : "es"} for your agent`];
  if (discovered.length) parts.push(`new project${discovered.length === 1 ? "" : "s"} ${discovered.join(", ")}`);
  parts.push(...notes);
  return { ...base, state: "done", detail: parts.join(" · ") };
}

// ───────────────────────────── Project discovery ─────────────────────────────

/** Repos under scanDirs: remember checkouts by GitHub repo; repos with my recent commits become projects. */
async function discoverLocal(ctx: Ctx, opts: FastPassOptions): Promise<string[]> {
  if (!opts.git || !opts.scanDirs?.length) return [];
  const added: string[] = [];
  let found;
  try {
    found = await scanRepos({ dirs: opts.scanDirs, run: opts.run, git: opts.git, projects: ctx.lane.listProjects() });
  } catch (e) {
    ctx.errors.push(`repo scan: ${(e as Error).message}`);
    return [];
  }
  for (const r of found) if (r.github) ctx.localByGithub.set(r.github.toLowerCase(), r.path);
  const fresh = found.filter((r) => !r.already_added);
  const active = await mapLimit(fresh, 6, (r) => hasRecentCommits(opts.run, opts.git!, r.path, opts.activeDays ?? 14).catch(() => false));
  const settings = ctx.lane.getSettings();
  fresh.forEach((r, i) => {
    if (!active[i]) return;
    // Repos on GitHub under someone else's account (a work org) stay out; repos with no GitHub remote are yours.
    if (r.github && !githubOwnerAllowed(r.github, settings)) return;
    const k = adoptRepo(ctx, { github: r.github, repo_path: r.path });
    if (k) added.push(k);
  });
  return added;
}

// ───────────────────────────── entry ─────────────────────────────

export async function fastPass(lane: MellowService, opts: FastPassOptions): Promise<FastPassResult> {
  const now = opts.now ?? lane.now();
  const since = new Date(now.getTime() - (opts.githubDays ?? GITHUB_DAYS) * 86_400_000).toISOString();
  const ctx: Ctx = { lane, now, found: [], errors: [], dup: { n: 0 }, onFound: opts.onFound, localByGithub: new Map(), since, leads: [] };
  const sources = opts.sources ?? { github: true, local_repos: true };
  const out: SyncSourceStatus[] = [];
  const emit = (s: SyncSourceStatus) => {
    opts.onSource?.(s);
    return s;
  };

  // Learn who's signed in first, so only their own repos (plus owners they allowed) come in, local ones included.
  if (opts.gh && sources.github) {
    const login = await fetchLogin(opts.run, opts.gh).catch(() => null);
    if (login && login !== lane.getSettings().github_login) lane.setSetting("github_login", login);
  }

  // Look at local checkouts first so projects found on GitHub get their repo_path too.
  const discovered = sources.local_repos ? await discoverLocal(ctx, opts) : [];

  let gh: GithubData | null = null;
  if (!sources.github) out.push(emit({ source: "github", label: "GitHub", state: "skipped", detail: "Off in Settings" }));
  else {
    emit({ source: "github", label: "GitHub", state: "reading", detail: null });
    const r = await githubPass(ctx, opts).catch((e: Error) => ({ data: null, status: { source: "github" as const, label: "GitHub", state: "error" as const, detail: e.message } }));
    gh = r.data;
    out.push(emit(r.status));
  }

  if (opts.isCancelled?.()) return { found: ctx.found, leads: ctx.leads, sources: out, errors: ctx.errors, skipped_duplicates: ctx.dup.n };

  if (!sources.local_repos) out.push(emit({ source: "local_repos", label: "Code on this Mac", state: "skipped", detail: "Off in Settings" }));
  else {
    emit({ source: "local_repos", label: "Code on this Mac", state: "reading", detail: null });
    const s = await gitPass(ctx, opts, gh, discovered).catch((e: Error) => ({ source: "local_repos" as const, label: "Code on this Mac", state: "error" as const, detail: e.message }));
    out.push(emit(s));
  }
  return { found: ctx.found, leads: ctx.leads, sources: out, errors: ctx.errors, skipped_duplicates: ctx.dup.n };
}

const LEAD_LABEL: Record<Lead["kind"], string> = { my_pr: "My PR", review: "Review for me", issue: "Issue for me", branch: "Branch" };

/** Leads as the plain list the agent reads in its prompt. Capped so a huge backlog can't swamp it. */
export function formatLeads(leads: Lead[], max = 80): string {
  if (leads.length === 0) return "None: nothing new on GitHub or in my repos.";
  const sorted = [...leads].sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")));
  const lines = sorted.slice(0, max).map((l) => `- ${LEAD_LABEL[l.kind]} · ${l.repo}${l.project ? ` (project ${l.project})` : ""} · "${l.title}" · ${l.detail} · ${l.url}`);
  if (leads.length > max) lines.push(`- …and ${leads.length - max} older ones, left out.`);
  return lines.join("\n");
}
