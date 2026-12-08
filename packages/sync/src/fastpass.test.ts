import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MellowService, openDb } from "@mellow/core";
import { fastPass } from "./fastpass.ts";
import type { GhPr, GhSearchPr } from "./github.ts";
import type { RunResult, Runner } from "./run.ts";

const NOW = new Date("2026-12-08T09:00:00Z");
let lane: MellowService;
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
    if (line.startsWith("search issues")) return { code: 0, stdout: "[]", stderr: "" };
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
  lane = new MellowService(openDb(":memory:"), { now: () => NOW });
  repoDir = mkdtempSync(join(tmpdir(), "mellow-sync-"));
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

  test("a PR merged before this week goes to done, not done_week", async () => {
    const t = lane.createTask({ title: "Shipped last week", project: "APP", lane: "in_progress", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/1", title: "PR 1", state: "open" }] });
    // NOW is Tuesday 2026-12-08; the week started Monday 2026-12-07.
    const run = fakeRunner([AUTH, [/^pr list/, [pr(1, { state: "MERGED", mergedAt: "2026-12-04T10:00:00Z" })]], [/^search prs/, []], ...gitRoutes([])]);
    await fastPass(lane, opts(run));
    expect(lane.getTask(t.id).proposals[0]!.changes?.lane).toEqual({ from: "in_progress", to: "done" });
  });
});

describe("new work becomes leads for the agent, never tasks", () => {
  test("my open PRs with no task → leads; linked, closed and stale PRs are left out; no inbox items", async () => {
    lane.createTask({ title: "Has PR", project: "APP", lane: "done", links: [{ kind: "pr", url: "https://github.com/acme/app/pull/5/files", title: "PR 5" }] });
    const run = fakeRunner([
      AUTH,
      [/^pr list/, [pr(4, { reviewRequests: [{ login: "maya" }] }), pr(5), pr(6, { state: "CLOSED" }), pr(7, { isDraft: true }), pr(8, { updatedAt: "2026-09-01T09:00:00Z" })]],
      [/^search prs/, []],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, opts(run));
    expect(res.found).toEqual([]);
    expect(lane.getInbox().total).toBe(0);
    expect(res.leads.map((l) => [l.kind, l.title, l.project])).toEqual([
      ["my_pr", "PR 4", "APP"],
      ["my_pr", "PR 7", "APP"],
    ]);
    expect(res.leads[0]!.detail).toContain("waiting for review from maya");
    expect(res.leads[1]!.detail).toContain("draft");
    expect(res.sources[0]!.detail).toContain("2 new items for your agent");
  });

  test("reviews asked of me by name → leads; team requests only when Settings allows; they never add a project", async () => {
    const reqs: GhSearchPr[] = [
      { number: 11, title: "Old one", url: "https://github.com/acme/app/pull/11", createdAt: "2026-12-05T09:00:00Z", repository: { nameWithOwner: "acme/app" }, author: { login: "bob" } },
      { number: 3, title: "Fresh one", url: "https://github.com/else/where/pull/3", createdAt: "2026-12-08T06:00:00Z", repository: { nameWithOwner: "else/where" }, author: { login: "eve" } },
    ];
    const run = fakeRunner([AUTH, [/^pr list/, []], [/^search prs user-review-requested:@me/, reqs], [/^search prs --author=@me/, []], ...gitRoutes([])]);
    const res = await fastPass(lane, opts(run));
    expect(res.leads.map((l) => [l.kind, l.title, l.project])).toEqual([
      ["review", "Old one", "APP"],
      ["review", "Fresh one", null],
    ]);
    expect(res.leads[0]!.detail).toContain("bob asked you to review PR #11");
    expect(lane.listProjects().some((p) => p.github === "else/where")).toBe(false);
    // Direct requests only, within the 45-day window.
    const q = run.calls.find((c) => c.startsWith("search prs user-review-requested:@me"))!;
    expect(q).toContain("--updated >=2026-10-24");
    expect(run.calls.some((c) => c.includes("--review-requested=@me"))).toBe(false);

    lane.setSetting("github_team_reviews", true);
    const run2 = fakeRunner([AUTH, [/^pr list/, []], [/^search prs --review-requested=@me/, reqs], [/^search prs --author=@me/, []], ...gitRoutes([])]);
    expect((await fastPass(lane, opts(run2))).leads).toHaveLength(2);
  });

  test("issues assigned to me → leads", async () => {
    const issues: GhSearchPr[] = [{ number: 21, title: "Crash on launch", url: "https://github.com/acme/app/issues/21", createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-07T09:00:00Z", repository: { nameWithOwner: "acme/app" }, author: { login: "sam" } }];
    const run = fakeRunner([AUTH, [/^pr list/, []], [/^search prs/, []], [/^search issues --assignee=@me/, issues], ...gitRoutes([])]);
    const res = await fastPass(lane, opts(run));
    expect(res.leads).toEqual([expect.objectContaining({ kind: "issue", title: "Crash on launch", project: "APP", url: "https://github.com/acme/app/issues/21" })]);
  });

  test("recent local branch with no PR and no task → branch lead", async () => {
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
    const branches = res.leads.filter((l) => l.kind === "branch");
    expect(branches.map((l) => [l.title, l.project, l.url])).toEqual([["Sync retry loop", "APP", "https://github.com/acme/app/tree/feat/sync-retry_loop"]]);
    expect(branches[0]!.detail).toContain("retry with backoff");
    expect(res.found).toEqual([]);
  });
});

describe("project discovery", () => {
  test("my open PR in an untracked repo → project (with local checkout path) + task proposal", async () => {
    const parent = mkdtempSync(join(tmpdir(), "mellow-scan-"));
    const checkout = join(parent, "widget");
    mkdirSync(join(checkout, ".git"), { recursive: true });
    const mine: GhSearchPr[] = [{ number: 4, title: "Add widget", url: "https://github.com/acme/widget/pull/4", createdAt: "2026-12-07T09:00:00Z", repository: { nameWithOwner: "acme/widget" }, author: { login: "me" } }];
    const run = fakeRunner([
      AUTH,
      [/remote get-url origin/, "git@github.com:acme/widget.git\n"],
      [/^-C .* log -1 --all/, ""],
      [/^search prs --author=@me/, mine],
      [/^search prs user-review-requested/, []],
      [/^pr list --repo acme\/widget/, [pr(4, { url: "https://github.com/acme/widget/pull/4", title: "Add widget" })]],
      [/^pr list/, []],
      ...gitRoutes([]),
    ]);
    const res = await fastPass(lane, { ...opts(run), scanDirs: [parent] });
    const p = lane.listProjects().find((x) => x.github === "acme/widget")!;
    expect(p).toMatchObject({ key: "WIDG", name: "Widget", repo_path: checkout });
    expect(res.leads.map((l) => l.title)).toContain("Add widget");
    // Second run: no duplicate project.
    await fastPass(lane, { ...opts(run), scanDirs: [parent] });
    expect(lane.listProjects().filter((x) => x.github === "acme/widget")).toHaveLength(1);
  });

  test("local repo with my recent commits → project; idle repo → none", async () => {
    const parent = mkdtempSync(join(tmpdir(), "mellow-scan-"));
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
    const parent = mkdtempSync(join(tmpdir(), "mellow-scan-"));
    for (const n of ["side", "work-app"]) mkdirSync(join(parent, n, ".git"), { recursive: true });
    const run = fakeRunner([
      AUTH,
      [/^api user --jq/, "me\n"],
      [/side remote get-url origin/, "git@github.com:me/side.git\n"],
      [/work-app remote get-url origin/, "git@github.com:work-inc/work-app.git\n"],
      [/log -1 --all/, "abc123\n"],
      [/^search prs --author=@me/, [search("me/blog", 1), search("work-inc/api", 2), search("friends-org/tool", 3)]],
      [/^search prs user-review-requested/, [search("work-inc/web", 4)]],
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

  test("project without github: branches become leads from git alone, with a local file:// URL", async () => {
    lane.updateProject("APP", { github: null });
    const run = fakeRunner([AUTH, [/^search prs/, []], ...gitRoutes([branchLine("spike", "2026-12-07T10:00:00+00:00")])]);
    const res = await fastPass(lane, opts(run));
    expect(res.leads.map((l) => l.title)).toEqual(["Spike"]);
    expect(res.leads[0]!.url).toStartWith("file://");
    expect(res.found).toEqual([]);
  });

  test("sources turned off in settings are skipped", async () => {
    const run = fakeRunner([]);
    const res = await fastPass(lane, { ...opts(run), sources: { github: false, local_repos: false } });
    expect(res.sources.map((s) => s.state)).toEqual(["skipped", "skipped"]);
    expect(run.calls).toEqual([]);
  });
});
