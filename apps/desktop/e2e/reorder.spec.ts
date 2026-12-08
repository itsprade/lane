import { expect, test } from "@playwright/test";
import { engine } from "./helpers";

type Task = { id: string };

test.beforeAll(async ({ request }) => {
  await engine(request, "setSetting", "onboarded", true);
});

for (const laneName of ["waiting", "backlog"] as const) {
  test(`board: reorder inside ${laneName} holds its order after the drop`, async ({ page, request }) => {
    const made: Task[] = [];
    for (const p of ["low", "urgent", "medium", "high"]) {
      const t = await engine<Task>(request, "createTask", { title: `R ${laneName} ${p}`, priority: p });
      if (laneName !== "backlog") await engine(request, "moveTask", t.id, laneName, "me", laneName === "waiting" ? "someone" : undefined);
      made.push(t);
    }
    await page.goto("/#/board");
    const lane = page.locator(`.board .board-col[data-lane="${laneName}"]`);
    const ids = () => lane.locator(".board-card").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.taskId!));
    await expect.poll(async () => (await ids()).length).toBeGreaterThanOrEqual(4);
    const before = await ids();
    const last = before[before.length - 1];
    const a = (await lane.locator(`.board-card[data-task-id="${last}"]`).boundingBox())!;
    const first = (await lane.locator(".board-card").first().boundingBox())!;
    await page.mouse.move(a.x + 20, a.y + 15);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + 20, a.y + 15 + ((first.y + 4 - a.y - 15) * i) / 12);
    await page.waitForTimeout(400); // let the make-room slide finish, so only post-drop motion counts
    const watch = page.evaluate(
      (lane) =>
        new Promise<{ seen: string[]; flips: number }>((done) => {
          const seen: string[] = [];
          let flips = 0;
          const end = performance.now() + 2000;
          const tick = () => {
            const col = document.querySelector(`.board .board-col[data-lane="${lane}"]`)!;
            const order = [...col.querySelectorAll(".board-card")].map((e) => (e as HTMLElement).dataset.taskId).join(",");
            if (seen[seen.length - 1] !== order) seen.push(order);
            // Cards sliding after the drop means something jumped (the "shuffle").
            for (const c of col.querySelectorAll(".board-card")) flips += c.getAnimations().filter((x) => x.id === "flip").length;
            if (performance.now() < end) requestAnimationFrame(tick);
            else done({ seen, flips });
          };
          requestAnimationFrame(tick);
        }),
      laneName,
    );
    await page.mouse.up();
    const { seen, flips } = await watch;
    const expected = [last, ...before.filter((x) => x !== last)].join(",");
    expect(seen[seen.length - 1]).toBe(expected);
    // Once dropped, the order never changes again.
    expect(seen.indexOf(expected)).toBe(seen.length - 1);
    expect(seen.length).toBeLessThanOrEqual(2);
    expect(flips).toBe(0);
    await page.reload();
    await expect.poll(ids).toEqual(expected.split(","));
  });
}
