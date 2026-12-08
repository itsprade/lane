import { expect, test } from "@playwright/test";
import { engine } from "./helpers";

test.beforeAll(async ({ request }) => {
  await engine(request, "setSetting", "onboarded", true);
});

test("a finished run sums up what's waiting in one line, and the agent row says which agent ran and what it skipped", async ({ page }) => {
  // The engine's sync state comes from a real agent run, so the run's result is stubbed here.
  const f = (id: number, over: object) => ({ proposal_id: id, task_id: null, title: `Task ${id}`, from: "codex", bucket: "approve", kind: "new_task", lane: "backlog", priority: "medium", tags: [], ...over });
  const state = {
    running: false,
    deep: true,
    started_at: "2026-12-08T09:00:00Z",
    finished_at: "2026-12-08T09:02:00Z",
    progress: 1,
    error: null,
    action: null,
    log: [],
    sources: [
      { source: "github", label: "GitHub", state: "done", detail: null },
      { source: "local_repos", label: "Local repos", state: "done", detail: null },
      { source: "agent", label: "Codex", state: "done", detail: "5 proposals", notes: ["Using Codex: Claude Code isn't signed in", "Slack isn't connected in Codex, so it was skipped"] },
    ],
    found: [
      f(1, { tags: ["review"] }),
      f(2, { kind: "question", bucket: "needs_input" }),
      f(3, { lane: "done_week" }),
      f(4, {}),
      f(5, {}), // already dismissed: not in the inbox, so not counted
    ],
  };
  const inbox = { total: 4, buckets: [{ bucket: "approve", items: [1, 2, 3, 4].map((id) => ({ type: "proposal", key: `p${id}`, bucket: "approve", proposal: { id } })) }] };
  await page.route("**/__engine", async (route) => {
    const method = JSON.parse(route.request().postData() ?? "{}").method;
    if (method === "syncState") return route.fulfill({ json: { result: state } });
    if (method === "getInbox") return route.fulfill({ json: { result: inbox } });
    return route.continue();
  });
  await page.goto("/#/sync");
  await expect(page.getByTestId("sync-title")).toHaveText("4 suggestions: 2 waiting on you, 1 finished, 1 new");
  await expect(page.getByTestId("review-inbox")).toHaveCount(1);
  await expect(page.getByTestId("sync-notes-agent")).toContainText("Using Codex: Claude Code isn't signed in");
  await expect(page.getByTestId("sync-notes-agent")).toContainText("Slack isn't connected in Codex, so it was skipped");
  await page.getByTestId("review-inbox").click();
  await expect(page).toHaveURL(/#\/inbox/);
});

test("settings → get updates: 'about you' is saved for the agent, and Slack shows what the agent can see", async ({ page, request }) => {
  await engine(request, "setSetting", "sources", { github: true, local_repos: true, slack: true, meetings: true });
  await engine(request, "setSetting", "deep_sync", true);
  await page.goto("/#/settings/sync");
  const about = page.getByTestId("about-me");
  await expect(about).toBeVisible();
  await about.fill("I lead billing. The invoices page ships Friday.");
  await about.blur();
  await expect.poll(async () => (await engine<{ about_me: string | null }>(request, "getSettings")).about_me).toBe("I lead billing. The invoices page ships Friday.");
  // The connector check (checking, connected, missing, or couldn't check) sits under the Slack and meeting notes toggles.
  await expect(page.getByTestId("sees-slack")).toBeVisible();
  await expect(page.getByTestId("sees-meetings")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("about-me")).toHaveValue("I lead billing. The invoices page ships Friday.");
  // Clearing it stores nothing, so the prompt leaves it out.
  await page.getByTestId("about-me").fill("");
  await page.getByTestId("about-me").blur();
  await expect.poll(async () => (await engine<{ about_me: string | null }>(request, "getSettings")).about_me).toBeNull();
});
