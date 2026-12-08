import { expect, test } from "@playwright/test";
import { engine, seedNewTask, seedProposals } from "./helpers";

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
  // The hint shows keycaps: [Return] save · [esc] cancel.
  await expect(page.locator(".inline-hint").getByLabel("Return")).toBeVisible();
  await expect(page.locator(".inline-hint")).toContainText("cancel");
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
  // Nothing is preselected: the bulk bar only shows once you pick.
  const bar = page.getByTestId("bulk-bar");
  await expect(bar).toBeHidden();
  await page.getByLabel("Select all in Approve").click();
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

test("board: drag a card into another lane, then reorder it", async ({ page, request }) => {
  const t = await engine<Task>(request, "createTask", { title: "Drag me to in progress" });
  const other = await engine<Task>(request, "createTask", { title: "Already in progress" });
  await engine(request, "moveTask", other.id, "in_progress", "me");
  await page.goto("/#/board");

  const card = page.locator(`.board-card[data-task-id="${t.id}"]`);
  const lane = page.locator('.board-col[data-lane="in_progress"]');
  const from = (await card.boundingBox())!;
  const to = (await lane.locator(".board-col-body").boundingBox())!;
  await page.mouse.move(from.x + 20, from.y + 15);
  await page.mouse.down();
  // Below the existing card: lands second.
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + 20 + ((to.x + 40 - from.x - 20) * i) / 10, from.y + 15 + ((to.y + to.height - 40 - from.y - 15) * i) / 10);
  await expect(page.locator(".drag-ghost")).toBeVisible();
  await expect(lane.locator(".board-slot")).toBeVisible();
  // Watch every frame for a second after the drop: the card must stay where it was dropped.
  const watch = page.evaluate(
    (id) =>
      new Promise<string[]>((done) => {
        const seen = new Set<string>();
        const end = performance.now() + 1000;
        const tick = () => {
          const el = document.querySelector(`.board .board-card[data-task-id="${id}"]`) as HTMLElement | null;
          if (el) {
            const col = el.closest(".board-col") as HTMLElement;
            seen.add(`${col.dataset.lane}:${[...col.querySelectorAll(".board-card")].indexOf(el)}`);
          }
          if (performance.now() < end) requestAnimationFrame(tick);
          else done([...seen]);
        };
        requestAnimationFrame(tick);
      }),
    t.id,
  );
  await page.mouse.up();
  expect(await watch).toEqual(["in_progress:1"]);

  await expect(page.locator(".drag-ghost")).toBeHidden();
  await expect(lane.locator(`.board-card[data-task-id="${t.id}"]`)).toBeVisible();
  await expect(page).toHaveURL(/#\/board$/); // the drop did not open the task
  await expect.poll(async () => (await engine<{ lane: string }>(request, "getTask", t.id)).lane).toBe("in_progress");
  const ids = () => lane.locator(".board-card").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.taskId));
  await expect.poll(ids).toEqual([other.id, t.id]);

  // Now drag it above the other card.
  const c2 = (await lane.locator(`.board-card[data-task-id="${t.id}"]`).boundingBox())!;
  const top = (await lane.locator(`.board-card[data-task-id="${other.id}"]`).boundingBox())!;
  await page.mouse.move(c2.x + 20, c2.y + 15);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(c2.x + 20, c2.y + 15 + ((top.y + 4 - c2.y - 15) * i) / 8);
  await page.mouse.up();
  await expect.poll(ids).toEqual([t.id, other.id]);
  await page.reload();
  await expect.poll(ids).toEqual([t.id, other.id]);
});

test("board: dropping on This week plans a task; back to Backlog unplans it", async ({ page, request }) => {
  const t = await engine<Task>(request, "createTask", { title: "Plan me by dragging" });
  await page.goto("/#/board");
  const drag = async (toLane: string) => {
    const from = (await page.locator(`.board-card[data-task-id="${t.id}"]`).boundingBox())!;
    const to = (await page.locator(`.board-col[data-lane="${toLane}"] .board-col-body`).boundingBox())!;
    await page.mouse.move(from.x + 20, from.y + 15);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + 20 + ((to.x + 40 - from.x - 20) * i) / 10, from.y + 15 + ((to.y + 30 - from.y - 15) * i) / 10);
    await page.mouse.up();
  };
  const planned = async () => (await engine<string[]>(request, "plannedIds")).includes(t.id);

  await drag("this_week");
  await expect(page.locator(`.board-col[data-lane="this_week"] .board-card[data-task-id="${t.id}"]`)).toBeVisible();
  await expect.poll(planned).toBe(true);
  expect((await engine<{ lane: string }>(request, "getTask", t.id)).lane).toBe("backlog");

  await page.reload();
  await expect(page.locator(`.board-col[data-lane="this_week"] .board-card[data-task-id="${t.id}"]`)).toBeVisible();

  await drag("backlog");
  await expect(page.locator(`.board-col[data-lane="backlog"] .board-card[data-task-id="${t.id}"]`)).toBeVisible();
  await expect.poll(planned).toBe(false);
});

test("inbox: a suggested task in a project that doesn't exist yet approves and creates it", async ({ page, request }) => {
  type Project = { key: string; name: string };
  expect((await engine<Project[]>(request, "listProjects")).some((p) => p.name === "Launch prep")).toBe(false);
  seedNewTask("Launch prep", "Write the launch checklist");
  seedNewTask(null, "Reply to the pricing thread");

  await page.goto("/#/inbox");
  const row = page.locator('[data-testid="inbox-row"]', { hasText: "Write the launch checklist" });
  await expect(row).toContainText("Launch prep (new)");
  // Not a task yet, but its title opens a preview with everything the agent drafted.
  await row.getByTestId("suggestion-open").click();
  await expect(page.getByTestId("suggestion-title")).toHaveText("Write the launch checklist");
  await expect(page.getByText("Suggested task · not created yet")).toBeVisible();
  await page.getByTestId("suggestion-approve").click();
  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await engine<Project[]>(request, "listProjects")).find((p) => p.name === "Launch prep")?.key).toBeTruthy();

  const loose = page.locator('[data-testid="inbox-row"]', { hasText: "Reply to the pricing thread" });
  await loose.getByRole("button", { name: "Approve" }).click();
  await expect(loose).toHaveCount(0);
  const tasks = await engine<(Task & { project: string | null })[]>(request, "listTasks", {});
  expect(tasks.find((t) => t.title === "Reply to the pricing thread")?.project).toBeNull();
  expect(tasks.find((t) => t.title === "Write the launch checklist")?.project).toBeTruthy();
  // Keep the backlog short for the board tests that share this database.
  for (const t of tasks.filter((x) => x.title === "Reply to the pricing thread" || x.title === "Write the launch checklist")) await engine(request, "moveTask", t.id, "done");
});
