// The fast pass of "Get updates": gh + git, no AI. Same rules as morning_sync steps 2–3.
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { githubOwnerAllowed, LaneError, type LaneService, type Priority, type Project, type Proposal, type SyncFound, type SyncSourceStatus } from "@lane/core";
import { decideForTask, fetchLogin, fetchMyOpenPrsAnywhere, fetchMyPrs, fetchPr, fetchReviewRequests, ghAuthProblem, prKey, prState, reviewers, type GhPr, type GhSearchPr } from "./github.ts";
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
  /** Folders to look for repos in; repos with my recent commits become projects. Omit to skip. */
  scanDirs?: string[];
  /** "Recent" for project discovery (days). */
  activeDays?: number;
  onSource?: (s: SyncSourceStatus) => void;
  onFound?: (f: SyncFound) => void;
  isCancelled?: () => boolean;
};

export type FastPassResult = { found: SyncFound[]; sources: SyncSourceStatus[]; errors: string[]; skipped_duplicates: number };

type Ctx = {
  lane: LaneService;
  now: Date;
  found: SyncFound[];
  errors: string[];
  dup: { n: number };
  onFound?: (f: SyncFound) => void;
  /** Local checkouts by lower-cased "owner/repo", so GitHub-discovered projects get a repo_path. */
  localByGithub: Map<string, string>;
};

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

const isConflict = (e: unknown) => e instanceof LaneError && e.code === "conflict";

/** Task already holding this PR (any lane), via search-before-create. */
export function taskForPr(lane: LaneService, url: string): string | null {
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
    const d = decideForTask({ lane: task.lane, waiting_on: task.waiting_on }, prs);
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

/** My open PRs with no task → propose_task. */
export function applyMyPrs(ctx: Ctx, project: Project, prs: GhPr[]) {
  for (const pr of prs) {
    if (pr.state !== "OPEN") continue;
    if (taskForPr(ctx.lane, pr.url)) continue;
    const who = pr.isDraft ? [] : reviewers(pr);
    const lane = who.length ? "waiting" : "in_progress";
    const why = pr.isDraft ? "draft" : who.length ? `review requested from ${who.join(", ")}` : prState(pr) === "changes" ? "changes requested" : "open";
    propose(
      ctx,
      () =>
        ctx.lane.proposeTask(
          {
            title: pr.title,
            project: project.key,
            priority: project.default_priority,
            lane,
            waiting_on: who.length ? who.join(", ") : null,
            links: [{ kind: "pr", url: pr.url, title: pr.title, state: prState(pr) }],
            reason: `My PR #${pr.number} in ${project.github} has no task (${why})`,
            source: { url: pr.url, title: `PR #${pr.number}`, kind: "github" },
            confidence: "high",
          },
          GITHUB_ACTOR,
        ).proposal,
      "github",
      pr.title,
    );
  }
}

/** Review requested of me → "Review: <title>", high if requested more than a day ago. */
export function applyReviewRequests(ctx: Ctx, items: GhSearchPr[], projects: Project[]) {
  for (const pr of items) {
    if (taskForPr(ctx.lane, pr.url)) continue;
    const repo = pr.repository?.nameWithOwner ?? prKey(pr.url)?.split("#")[0] ?? "";
    const project = projects.find((p) => p.github && p.github.toLowerCase() === repo.toLowerCase()) ?? null;
    // The fast pass works per project (§7): review requests in repos Lane doesn't track are noise
    // (bots, other teams). The deep agent pass can still raise them with judgement.
    if (!project) continue;
    // gh search has no "requested at": the PR's age is the closest honest signal.
    const ageDays = pr.createdAt ? (ctx.now.getTime() - Date.parse(pr.createdAt)) / 86_400_000 : 0;
    const priority: Priority = ageDays > 1 ? "high" : (project?.default_priority ?? "medium");
    const title = `Review: ${pr.title}`;
    propose(
      ctx,
      () =>
        ctx.lane.proposeTask(
          {
            title,
            project: project?.key ?? null,
            priority,
            lane: "backlog",
            tags: ["review"],
            links: [{ kind: "pr", url: pr.url, title: pr.title, state: pr.isDraft ? "draft" : "open" }],
            reason: `${pr.author?.login ?? "Someone"} requested your review on ${repo}#${pr.number}${ageDays > 1 ? ` (open ${Math.floor(ageDays)} days)` : ""}`,
            source: { url: pr.url, title: `PR #${pr.number}`, kind: "github" },
            confidence: "high",
          },
          GITHUB_ACTOR,
        ).proposal,
      "github",
      title,
    );
  }
}

async function githubPass(ctx: Ctx, opts: FastPassOptions): Promise<{ data: GithubData | null; status: SyncSourceStatus }> {
  const base = { source: "github" as const, label: "GitHub" };
  if (!opts.gh) return { data: null, status: { ...base, state: "skipped", detail: "gh CLI not found: brew install gh" } };
  const auth = await ghAuthProblem(opts.run, opts.gh);
  if (auth) return { data: null, status: { ...base, state: "skipped", detail: auth } };
  const gh = opts.gh;
  const data: GithubData = { myPrs: new Map(), prs: new Map(), reviewRequests: [] };
  const errors: string[] = [];
  const allowed = (repo: string | null | undefined) => !!repo && githubOwnerAllowed(repo, ctx.lane.getSettings());
  const repoOf = (p: GhSearchPr) => p.repository?.nameWithOwner ?? prKey(p.url)?.split("#")[0];
  let ignored = 0;
  const keep = (list: GhSearchPr[]) => list.filter((p) => (allowed(repoOf(p)) ? true : (ignored++, false)));
  // Repos where I have open PRs or someone wants my review become projects on their own.
  const [allReviews, allAuthored] = await Promise.all([
    fetchReviewRequests(opts.run, gh).catch((e: Error) => {
      errors.push(e.message);
      return [] as GhSearchPr[];
    }),
    fetchMyOpenPrsAnywhere(opts.run, gh).catch((e: Error) => {
      errors.push(e.message);
      return [] as GhSearchPr[];
    }),
  ]);
  const reviews = keep(allReviews);
  const authored = keep(allAuthored);
  const added: string[] = [];
  for (const repo of new Set([...authored, ...reviews].map(repoOf).filter((r): r is string => !!r))) {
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
  const checked = applyLinkedPrs(ctx, data);
  for (const p of projects) {
    const prs = p.github && allowed(p.github) ? data.myPrs.get(p.github.toLowerCase()) : undefined;
    if (prs) applyMyPrs(ctx, p, prs);
  }
  applyReviewRequests(ctx, data.reviewRequests, projects);
  const n = ctx.found.length - before;
  const parts = [plural(repos.length, "repo"), plural(checked, "linked PR"), plural(data.reviewRequests.length, "review request"), plural(n, "proposal")];
  if (added.length) parts.push(`new project${added.length === 1 ? "" : "s"} ${added.join(", ")}`);
  if (ignored) parts.push(`skipped ${plural(ignored, "PR")} from other accounts`);
  if (errors.length) parts.push(`${errors.length} error${errors.length === 1 ? "" : "s"}: ${errors[0]}`);
  const failedAll = errors.length > 0 && repos.length > 0 && data.myPrs.size === 0 && data.reviewRequests.length === 0;
  return { data, status: { ...base, state: failedAll ? "error" : "done", detail: parts.join(" · ") } };
}

// ───────────────────────────── Local repos ─────────────────────────────

async function gitPass(ctx: Ctx, opts: FastPassOptions, gh: GithubData | null, discovered: string[]): Promise<SyncSourceStatus> {
  const base = { source: "local_repos" as const, label: "Code on this Mac" };
  if (!opts.git) return { ...base, state: "skipped", detail: "git not found" };
  const withRepo = ctx.lane.listProjects().filter((p) => p.repo_path);
  if (withRepo.length === 0) return { ...base, state: "done", detail: "No repos with your recent commits" };
  const days = opts.branchDays ?? 14;
  const before = ctx.found.length;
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
      const links =
        p.github && remote ? [{ kind: "branch" as const, url: `https://github.com/${p.github}/tree/${remote.split("/").map(encodeURIComponent).join("/")}`, title: b.name }] : [];
      const title = branchTitle(b.name);
      propose(
        ctx,
        () =>
          ctx.lane.proposeTask(
            {
              title,
              project: p.key,
              priority: p.default_priority,
              lane: "in_progress",
              links,
              reason: `Branch ${b.name} in ${basename(p.repo_path!)} has commits since ${b.date.slice(0, 10)} (last: "${b.subject}") and no PR or task`,
              source: { url: pathToFileURL(p.repo_path!).href, title: `${basename(p.repo_path!)}:${b.name}`, kind: "git" },
              confidence: "medium",
            },
            GIT_ACTOR,
          ).proposal,
        "git",
        title,
      );
    }
  }
  const n = ctx.found.length - before;
  const parts = [plural(withRepo.length, "repo"), `${seen} recent branch${seen === 1 ? "" : "es"}`, plural(n, "proposal")];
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

export async function fastPass(lane: LaneService, opts: FastPassOptions): Promise<FastPassResult> {
  const ctx: Ctx = { lane, now: opts.now ?? lane.now(), found: [], errors: [], dup: { n: 0 }, onFound: opts.onFound, localByGithub: new Map() };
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

  if (opts.isCancelled?.()) return { found: ctx.found, sources: out, errors: ctx.errors, skipped_duplicates: ctx.dup.n };

  if (!sources.local_repos) out.push(emit({ source: "local_repos", label: "Code on this Mac", state: "skipped", detail: "Off in Settings" }));
  else {
    emit({ source: "local_repos", label: "Code on this Mac", state: "reading", detail: null });
    const s = await gitPass(ctx, opts, gh, discovered).catch((e: Error) => ({ source: "local_repos" as const, label: "Code on this Mac", state: "error" as const, detail: e.message }));
    out.push(emit(s));
  }
  return { found: ctx.found, sources: out, errors: ctx.errors, skipped_duplicates: ctx.dup.n };
}
