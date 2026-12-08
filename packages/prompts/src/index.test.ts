import { expect, test } from "bun:test";
import { PROMPTS, renderPrompt } from "./index.ts";

test("all eight prompts parse", () => {
  expect(PROMPTS.map((p) => p.name).sort()).toEqual(["bootstrap", "enrich_task", "git_sweep", "meeting_digest", "morning_sync", "slack_sweep", "work_on_task", "wrap_up"]);
});

test("hand-off prompt carries only the id and skips shared rules", () => {
  const s = renderPrompt("work_on_task", { id: "APP-22" });
  expect(s.startsWith("Work on APP-22 from Mellow.")).toBe(true);
  expect(s).toContain("Start with the first open subtask.");
});

test("shared rules are prepended and defaults fill in", () => {
  const s = renderPrompt("bootstrap", {});
  expect(s.startsWith("You are updating Mellow")).toBe(true);
  expect(s).toContain("last 45 days");
  expect(s).toContain("None given: find them yourself");
  expect(renderPrompt("morning_sync", { since: "x", leads: "- My PR · acme/app" })).toContain("- My PR · acme/app");
  expect(() => renderPrompt("morning_sync", {})).toThrow(/needs "since"/);
});
