import { expect, test } from "@playwright/test";
import { engine, seedProposals } from "./helpers";

type Task = { id: string; title: string; priority: string };

test.beforeAll(async ({ request }) => {
  // Mark onboarded so the empty-state redirect doesn't interfere.
  await engine(request, "setSetting", "onboarded", true);
});

test("⌘N creates a task", async ({ page }) => {
  await page.goto("/#/all");
  await expect(page.getByTestId("new-task-btn")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+n");
  const title = page.getByTestId("new-task-title");
  await expect(title).toBeFocused();
  await title.fill("Write the e2e tests");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page).toHaveURL(/#\/task\/[A-Z]+-\d+/);
  await expect(page.getByTestId("task-title")).toHaveText("Write the e2e tests");
  await page.goto("/#/lane/backlog");
  await expect(page.getByText("Write the e2e tests")).toBeVisible();
});

test("inline title edit survives reload", async ({ page, request }) => {
  const t = await engine<Task>(request, "createTask", { title: "Original title" });
  await page.goto(`/#/task/${t.id}`);
  await page.getByTestId("task-title").click();
  const input = page.getByTestId("task-title-input");
  await expect(input).toBeFocused();
  await expect(page.getByText("↵ save · esc cancel")).toBeVisible();
  await input.fill("Renamed inline");
  await input.press("Enter");
  await expect(page.getByTestId("task-title")).toHaveText("Renamed inline");

  // Esc cancels.
  await page.getByTestId("task-title").click();
  await page.getByTestId("task-title-input").fill("Should not stick");
  await page.getByTestId("task-title-input").press("Escape");
  await expect(page.getByTestId("task-title")).toHaveText("Renamed inline");

  await page.reload();
  await expect(page.getByTestId("task-title")).toHaveText("Renamed inline");
  expect((await engine<Task>(request, "getTask", t.id)).title).toBe("Renamed inline");
});

test("inbox: bulk approve, then undo", async ({ page, request }) => {
  await engine(request, "createProject", { key: "E2E", name: "E2E project" });
  const a = await engine<Task>(request, "createTask", { title: "First proposal target", project: "E2E", priority: "low" });
  const b = await engine<Task>(request, "createTask", { title: "Second proposal target", project: "E2E", priority: "medium" });
  seedProposals("E2E");

  await page.goto("/#/inbox");
  const rows = page.locator('[data-bucket="approve"] [data-testid="inbox-row"]');
  await expect(rows).toHaveCount(2);
  // Approve group is preselected.
  const bar = page.getByTestId("bulk-bar");
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Approve 2" }).click();

  const applied = page.getByTestId("applied-bar");
  await expect(applied).toContainText("2 changes applied");
  await expect(rows).toHaveCount(0);
  await expect.poll(async () => (await engine<Task>(request, "getTask", a.id)).priority).toBe("urgent");
  expect((await engine<Task>(request, "getTask", b.id)).priority).toBe("urgent");

  await applied.getByRole("button", { name: "Undo" }).click();
  await expect(applied).toBeHidden();
  await expect(rows).toHaveCount(2);
  await expect.poll(async () => (await engine<Task>(request, "getTask", a.id)).priority).toBe("low");
  expect((await engine<Task>(request, "getTask", b.id)).priority).toBe("medium");
});
