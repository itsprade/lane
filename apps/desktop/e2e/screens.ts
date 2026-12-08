// Screenshot tour of the main screens: `bun e2e/screens.ts <baseUrl> <outDir>`.
// Expects a running dev server (bun run dev:web). Seeds demo data first if the DB is empty.
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:1420";
const out = process.argv[3] ?? "./screens";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

const counts = await (await fetch(`${base}/__engine`, { method: "POST", body: JSON.stringify({ method: "counts", params: [] }) })).json();
if (counts.result.all === 0) {
  await page.goto(`${base}/#/settings/developer`);
  await page.getByTestId("seed-demo").click();
  await page.getByText("Demo data ready").waitFor({ timeout: 30_000 });
}

const firstTask = async (title: string) => {
  const r = await (await fetch(`${base}/__engine`, { method: "POST", body: JSON.stringify({ method: "search", params: [title] }) })).json();
  return r.result[0]?.id as string;
};
const tray = await firstTask("menu bar popover");
const hero = await firstTask("pricing page hero");

const shot = async (name: string, hash: string, before?: () => Promise<void>) => {
  await page.goto(`${base}/${hash}`);
  await page.waitForTimeout(600);
  if (before) await before();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(`${out}/${name}.png`);
};

await shot("01-inbox", "#/inbox");
await shot("02-lane-in-progress", "#/lane/in_progress");
await shot("03-board", "#/board");
await shot("04-week", "#/week");
await shot("05-all-tasks", "#/all");
await shot("06-task-detail-working", `#/task/${tray}`);
await shot("07-status-menu", `#/task/${tray}`, async () => {
  await page.getByTestId("status-btn").click();
});
await shot("08-inline-edit-priority", `#/task/${hero}`, async () => {
  await page.getByTestId("task-title").click();
  await page.getByTestId("priority-row").click();
});
await shot("09-comment-composer", `#/task/${hero}`, async () => {
  await page.getByTestId("composer").click();
  await page.getByTestId("composer").fill("Let's go with the screenshot; ship the illustration later.");
});
await shot("10-handoff", `#/task/${tray}`, async () => {
  await page.getByTestId("handoff-btn").click();
  await page.waitForTimeout(500);
});
await shot("11-subtask-panel", `#/task/${tray}/${(await (await fetch(`${base}/__engine`, { method: "POST", body: JSON.stringify({ method: "getTask", params: [tray] }) })).json()).result.subtasks[2].id}`);
await shot("12-new-task", "#/inbox", async () => {
  await page.keyboard.press("Meta+n");
  await page.getByTestId("new-task-title").fill("Add keyboard shortcuts cheat sheet");
});
await shot("13-project", "#/project/APP");
await shot("14-sync", "#/sync");
await shot("15-onboarding", "#/onboarding");
await shot("16-settings-mcp", "#/settings/mcp");
await shot("17-settings-trust", "#/settings/agents");
await shot("18-settings-projects", "#/settings/projects");
await shot("19-search", "#/board", async () => {
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("pr");
  await page.waitForTimeout(300);
});
await page.setViewportSize({ width: 400, height: 600 });
await shot("20-tray", "#/tray");

console.log(errors.length ? `\nErrors:\n${[...new Set(errors)].join("\n")}` : "\nNo page errors");
await browser.close();
