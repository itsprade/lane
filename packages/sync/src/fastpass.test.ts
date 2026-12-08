import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LaneService, openDb } from "@lane/core";
import { fastPass } from "./fastpass.ts";
import type { GhPr, GhSearchPr } from "./github.ts";
import type { RunResult, Runner } from "./run.ts";

const NOW = new Date("2026-12-08T09:00:00Z");
let lane: LaneService;
let repoDir: string;

type Route = [RegExp, RunResult | string | object];
function fakeRunner(routes: Route[]): Runner & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (cmd: string[]) => {
    const line = cmd.slice(1).join(" ");
    calls.push(line);
    for (const [re, out] of routes) {
      if (re.test(line)) {
        if (typeof out === "string") return { code: 0, stdout: out, stderr: "" };
        if ("code" in (out as RunResult) && "stdout" in (out as RunResult)) return out as RunResult;
        return { code: 0, stdout: JSON.stringify(out), stderr: "" };
      }
    }
    return { code: 1, stdout: "", stderr: `no route for ${line}` };
  }) as Runner & { calls: string[] };
  fn.calls = calls;
  return fn;
}

const pr = (n: number, over: Partial<GhPr> = {}): GhPr => ({
  number: n,
  title: `PR ${n}`,
  url: `https://github.com/acme/app/pull/${n}`,
  state: "OPEN",
  isDraft: false,
  reviewDecision: "",
  reviewRequests: [],
  mergedAt: null,
  headRefName: `branch-${n}`,
  statusCheckRollup: [],
  createdAt: "2026-12-07T09:00:00Z",
  updatedAt: "2026-12-08T08:00:00Z",
  ...over,
});

const SEP = "\u001f";
const branchLine = (name: string, date: string, email = "me@x.dev", subject = "wip", upstream = "") => [name, date, upstream, `<${email}>`, subject].join(SEP);

function gitRoutes(lines: string[]): Route[] {
  return [
    [/for-each-ref/, lines.join("\n") + "\n"],
    [/symbolic-ref/, "origin/main\n"],
    [/config user\.email/, "me@x.dev\n"],
  ];
}

const AUTH: Route = [/^auth status/, ""];

beforeEach(() => {
  lane = new LaneService(openDb(":memory:"), { now: () => NOW });
  repoDir = mkdtempSync(join(tmpdir(), "lane-sync-"));
  lane.createProject({ key: "app", name: "Mac app", github: "acme/app", repo_path: repoDir, default_priority: "medium" });
});

const opts = (run: Runner) => ({ run, gh: "/x/gh", git: "/x/git", now: NOW });

describe("linked PRs (morning_sync step 2)", () => {
  test("merged → done_week (safe), review requested → waiting on reviewers, changes → in_progress; link states update", async () => {
    const a = lane.createTask({ title: "Merged one", project: "APP", lane: "waiting", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/1", title: "PR 1", state: "open" }] });
    const b = lane.createTask({ title: "Needs review", project: "APP", lane: "in_progress", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/2", title: "PR 2", state: "open" }] });
    const c = lane.createTask({ title: "Got changes", project: "APP", lane: "waiting", waiting_on: "maya", links: [{ kind: "pr", url: "https://github.com/other/lib/pull/9", title: "lib 9", state: "open" }] });
    const run = fakeRunner([
      AUTH,
      [/^pr list --repo acme\/app/, [pr(1, { state: "MERGED", mergedAt: "2026-12-08T07:00:00Z" }), pr(2, { reviewRequests: [{ login: "maya" }, { __typename: "Team", slug: "core" }] })]],
      [/^pr view https:\/\/github.com\/other\/lib\/pull\/9/, pr(9, { url: "https://github.com/other/lib/pull/9", reviewDecision: "CHANGES_REQUESTED" })],
      [/^search prs/, []],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, opts(run));
    expect(res.errors).toEqual([]);
    const pa = lane.getTask(a.id);
    expect(pa.proposals[0]!.changes).toEqual({ lane: { from: "waiting", to: "done_week" } });
    expect(pa.proposals[0]!.safe).toBe(true);
    expect(pa.proposals[0]!.created_by).toBe("github");
    expect(pa.links[0]!.state).toBe("merged");
    const pb = lane.getTask(b.id);
    expect(pb.proposals[0]!.changes).toEqual({ lane: { from: "in_progress", to: "waiting" }, waiting_on: { from: null, to: "maya, core" } });
    const pc = lane.getTask(c.id);
    expect(pc.proposals[0]!.changes?.lane).toEqual({ from: "waiting", to: "in_progress" });
    expect(pc.links[0]!.state).toBe("changes");
    expect(res.found.map((f) => f.task_id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(res.sources.find((s) => s.source === "github")!.state).toBe("done");

    // Second run: nothing new, no churn of open proposals.
    const again = await fastPass(lane, opts(run));
    expect(again.found).toEqual([]);
    expect(lane.getTask(a.id).proposals).toHaveLength(1);
    expect(lane.getTask(a.id).proposals[0]!.id).toBe(pa.proposals[0]!.id);
  });

  test("no proposal when the lane already matches", async () => {
    lane.createTask({ title: "Waiting", project: "APP", lane: "waiting", waiting_on: "maya", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/2", title: "PR 2", state: "open" }] });
    const run = fakeRunner([AUTH, [/^pr list/, [pr(2, { reviewRequests: [{ login: "maya" }] })]], [/^search prs/, []], ...gitRoutes([])]);
    expect((await fastPass(lane, opts(run))).found).toEqual([]);
  });
});

describe("new work (morning_sync step 3)", () => {
  test("my open PR with no task → propose_task; linked or closed PRs are skipped; duplicates are skipped next run", async () => {
    lane.createTask({ title: "Has PR", project: "APP", lane: "done", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/5/files", title: "PR 5" }] });
    const run = fakeRunner([
      AUTH,
      [/^pr list/, [pr(4, { reviewRequests: [{ login: "maya" }] }), pr(5), pr(6, { state: "CLOSED" }), pr(7, { isDraft: true })]],
      [/^search prs/, []],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, opts(run));
    expect(res.found.map((f) => f.title)).toEqual(["PR 4", "PR 7"]);
    const inbox = lane.getInbox();
    const drafts = inbox.buckets.flatMap((b) => b.items).map((i) => (i.type === "proposal" ? i.proposal.new_task : null));
    expect(drafts[0]).toMatchObject({ title: "PR 4", lane: "waiting", priority: "medium", project: "APP", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/4", state: "open" }] });
    expect(drafts[1]).toMatchObject({ title: "PR 7", lane: "in_progress", links: [{ state: "draft" }] });
    expect(inbox.buckets[0]!.bucket).toBe("approve");
    const again = await fastPass(lane, opts(run));
    expect(again.found).toEqual([]);
    expect(again.skipped_duplicates).toBe(2);
  });

  test("review requested of me → 'Review: …', high when older than a day; unknown repos become projects", async () => {
    const reqs: GhSearchPr[] = [
      { number: 11, title: "Old one", url: "https://github.com/acme/app/pull/11", createdAt: "2026-12-05T09:00:00Z", repository: { nameWithOwner: "acme/app" }, author: { login: "bob" } },
      { number: 3, title: "Fresh one", url: "https://github.com/else/where/pull/3", createdAt: "2026-12-08T06:00:00Z", repository: { nameWithOwner: "else/where" }, author: { login: "eve" } },
    ];
    const run = fakeRunner([AUTH, [/^pr list/, []], [/^search prs --review-requested=@me/, reqs], [/^search prs --author=@me/, []], ...gitRoutes([])]);
    const res = await fastPass(lane, opts(run));
    const props = lane.getInbox().buckets.flatMap((b) => b.items).flatMap((i) => (i.type === "proposal" ? [i.proposal] : []));
    const old = props.find((p) => p.new_task?.title === "Review: Old one")!;
    expect(old.new_task).toMatchObject({ priority: "high", project: "APP", tags: ["review"] });
    expect(old.reason).toContain("bob requested your review");
    const fresh = props.find((p) => p.new_task?.title === "Review: Fresh one")!;
    const created = lane.listProjects().find((p) => p.github === "else/where")!;
    expect(created).toBeDefined();
    expect(fresh.new_task!.project).toBe(created.key);
    expect(res.sources[0]!.detail).toContain(`new project ${created.key}`);
  });

  test("recent local branch with no PR and no task → in_progress, medium, file:// source", async () => {
    lane.createTask({ title: "Existing", project: "APP", description: "work on feat/known-thing" });
    const run = fakeRunner([
      AUTH,
      [/^pr list/, [pr(8, { headRefName: "feat/has-pr" })]],
      [/^search prs/, []],
      ...gitRoutes([
        branchLine("feat/sync-retry_loop", "2026-12-07T10:00:00+00:00", "me@x.dev", "retry with backoff", "origin/feat/sync-retry_loop"),
        branchLine("feat/has-pr", "2026-12-07T10:00:00+00:00"),
        branchLine("feat/known-thing", "2026-12-07T10:00:00+00:00"),
        branchLine("main", "2026-12-08T08:00:00+00:00"),
        branchLine("someone-else", "2026-12-08T08:00:00+00:00", "them@x.dev"),
        branchLine("old-stuff", "2026-11-01T08:00:00+00:00"),
      ]),
    ]);
    const res = await fastPass(lane, opts(run));
    const git = res.found.filter((f) => f.from === "git");
    expect(git.map((f) => f.title)).toEqual(["Sync retry loop"]);
    const p = lane.getProposal(git[0]!.proposal_id!);
    expect(p.confidence).toBe("medium");
    expect(p.new_task).toMatchObject({ lane: "in_progress", project: "APP", links: [{ kind: "branch", url: "https://github.com/acme/app/tree/feat/sync-retry_loop" }] });
    expect(p.source?.url).toStartWith("file://");
    expect(p.reason).toContain("retry with backoff");
    // Re-run: open proposal with the same title → skipped, not duplicated.
    expect((await fastPass(lane, opts(run))).found.filter((f) => f.from === "git")).toEqual([]);
  });
});

describe("project discovery", () => {
  test("my open PR in an untracked repo → project (with local checkout path) + task proposal", async () => {
    const parent = mkdtempSync(join(tmpdir(), "lane-scan-"));
    const checkout = join(parent, "widget");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    const mine: GhSearchPr[] = [{ number: 4, title: "Add widget", url: "https://github.com/acme/widget/pull/4", createdAt: "2026-12-07T09:00:00Z", repository: { nameWithOwner: "acme/widget" }, author: { login: "me" } }];
    const run = fakeRunner([
      AUTH,
      [/remote get-url origin/, "git@github.com:acme/widget.git\n"],
      [/^-C .* log -1 --all/, ""],
      [/^search prs --author=@me/, mine],
      [/^search prs --review-requested/, []],
      [/^pr list --repo acme\/widget/, [pr(4, { url: "https://github.com/acme/widget/pull/4", title: "Add widget" })]],
      [/^pr list/, []],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, { ...opts(run), scanDirs: [parent] });
    const p = lane.listProjects().find((x) => x.github === "acme/widget")!;
    expect(p).toMatchObject({ key: "WIDG", name: "Widget", repo_path: checkout });
    expect(res.found.map((f) => f.title)).toContain("Add widget");
    // Second run: no duplicate project.
    await fastPass(lane, { ...opts(run), scanDirs: [parent] });
    expect(lane.listProjects().filter((x) => x.github === "acme/widget")).toHaveLength(1);
  });

  test("local repo with my recent commits → project; idle repo → none", async () => {
    const parent = mkdtempSync(join(tmpdir(), "lane-scan-"));
    for (const n of ["busy-app", "old-thing"]) mkdirSync(join(parent, n, ".git"), { recursive: true });
    const run = fakeRunner([
      [/remote get-url origin/, { code: 2, stdout: "", stderr: "no remote" }],
      [/busy-app log -1 --all/, "abc123\n"],
      [/old-thing log -1 --all/, ""],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, { ...opts(run), gh: null, scanDirs: [parent] });
    const keys = lane.listProjects().map((p) => p.name);
    expect(keys).toContain("Busy app");
    expect(keys).not.toContain("Old thing");
    expect(res.sources.find((s) => s.source === "local_repos")!.detail).toContain("new project");
  });
});

describe("only your GitHub accounts", () => {
  const search = (repo: string, n: number): GhSearchPr => ({ number: n, title: `PR in ${repo}`, url: `https://github.com/${repo}/pull/${n}`, createdAt: "2026-12-07T09:00:00Z", repository: { nameWithOwner: repo }, author: { login: "me" } });

  test("PRs, review requests and local repos from other owners are ignored; allowed orgs come in", async () => {
    lane.setSetting("github_owners", ["Friends-Org"]);
    const parent = mkdtempSync(join(tmpdir(), "lane-scan-"));
    for (const n of ["side", "work-app"]) mkdirSync(join(parent, n, ".git"), { recursive: true });
    const run = fakeRunner([
      AUTH,
      [/^api user --jq/, "me\n"],
      [/side remote get-url origin/, "git@github.com:me/side.git\n"],
      [/work-app remote get-url origin/, "git@github.com:work-inc/work-app.git\n"],
      [/log -1 --all/, "abc123\n"],
      [/^search prs --author=@me/, [search("me/blog", 1), search("work-inc/api", 2), search("friends-org/tool", 3)]],
      [/^search prs --review-requested/, [search("work-inc/web", 4)]],
      [/^pr list/, []],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, { ...opts(run), scanDirs: [parent] });
    expect(lane.getSettings().github_login).toBe("me");
    const repos = lane.listProjects().map((p) => p.github);
    expect(repos).toEqual(expect.arrayContaining(["me/blog", "friends-org/tool", "me/side"]));
    expect(repos.some((r) => r?.startsWith("work-inc/"))).toBe(false);
    expect(run.calls.some((c) => c.includes("work-inc"))).toBe(false);
    expect(res.found.some((f) => f.title.includes("work-inc"))).toBe(false);
    expect(res.sources.find((s) => s.source === "github")!.detail).toContain("skipped 2 PRs from other accounts");
  });

  test("agents can't add a project from another owner once your account is known", () => {
    lane.setSetting("github_login", "me");
    expect(() => lane.ensureProject({ github: "work-inc/api" })).toThrow(/Settings/);
    expect(lane.ensureProject({ github: "Me/notes" }).created).toBe(true);
    lane.setSetting("github_owners", ["https://github.com/work-inc", "@WORK-inc"]);
    expect(lane.getSettings().github_owners).toEqual(["work-inc"]);
    expect(lane.ensureProject({ github: "work-inc/api" }).created).toBe(true);
  });
});

describe("missing tools", () => {
  test("gh missing: GitHub skipped with a reason; branches of GitHub projects aren't guessed", async () => {
    const run = fakeRunner(gitRoutes([branchLine("feat/x", "2026-12-07T10:00:00+00:00")]));
    const res = await fastPass(lane, { ...opts(run), gh: null });
    expect(res.sources[0]).toMatchObject({ source: "github", state: "skipped" });
    expect(res.sources[0]!.detail).toContain("gh CLI not found");
    expect(res.sources[1]).toMatchObject({ source: "local_repos", state: "done" });
    expect(res.sources[1]!.detail).toContain("no GitHub data");
    expect(res.found).toEqual([]);
  });

  test("gh not signed in: skipped", async () => {
    const run = fakeRunner([[/^auth status/, { code: 1, stdout: "", stderr: "not logged in" }], ...gitRoutes([])]);
    const res = await fastPass(lane, opts(run));
    expect(res.sources[0]).toMatchObject({ state: "skipped", detail: "gh is not signed in: run `gh auth login`" });
    expect(run.calls.some((c) => c.startsWith("pr "))).toBe(false);
  });

  test("project without github: branches are proposed from git alone", async () => {
    lane.updateProject("APP", { github: null });
    const run = fakeRunner([AUTH, [/^search prs/, []], ...gitRoutes([branchLine("spike", "2026-12-07T10:00:00+00:00")])]);
    const res = await fastPass(lane, opts(run));
    expect(res.found.map((f) => f.title)).toEqual(["Spike"]);
    expect(lane.getProposal(res.found[0]!.proposal_id!).new_task!.links).toEqual([]);
  });

  test("sources turned off in settings are skipped", async () => {
    const run = fakeRunner([]);
    const res = await fastPass(lane, { ...opts(run), sources: { github: false, local_repos: false } });
    expect(res.sources.map((s) => s.state)).toEqual(["skipped", "skipped"]);
    expect(run.calls).toEqual([]);
  });
});
