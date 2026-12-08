import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aboutArg, feedbackArg, getPrompt, PROMPTS, renderPrompt, SHARED_RULES } from "./index.ts";

test("about and feedback fill their own paragraph, and leave no gap when empty", () => {
  const empty = renderPrompt("morning_sync", { since: "x" });
  expect(empty).not.toContain("{about}");
  expect(empty).not.toContain("{feedback}");
  expect(empty).not.toMatch(/\n{3,}/);
  const s = renderPrompt("bootstrap", {
    about: aboutArg("I run billing at Acme."),
    feedback: feedbackArg({ dismissed: [{ title: "Bump lodash", reason: "Dependabot PR" }], renamed: [{ from: "PR #4", to: "Ship export" }] }),
  });
  expect(s).toContain("About me, in my words");
  expect(s).toContain("I run billing at Acme.");
  expect(s).toContain("Don't suggest work like this:\n- Bump lodash (suggested because: Dependabot PR)");
  expect(s).toContain('- "PR #4" -> "Ship export"');
  expect(aboutArg("  ")).toBe("");
  expect(feedbackArg({ dismissed: [], renamed: [] })).toBe("");
});

test("docs/BRIEF.md §6.4 shows the prompts exactly as shipped", () => {
  const brief = readFileSync(join(import.meta.dir, "..", "..", "..", "docs", "BRIEF.md"), "utf8");
  const block = (head: string) => {
    const i = brief.indexOf(head);
    expect(i).toBeGreaterThan(-1);
    const a = brief.indexOf("```text\n", i) + "```text\n".length;
    return brief.slice(a, brief.indexOf("\n```", a));
  };
  expect(block("**Shared rules")).toBe(SHARED_RULES);
  expect(block("**bootstrap**")).toBe(getPrompt("bootstrap").body);
  expect(block("**morning_sync")).toBe(getPrompt("morning_sync").body);
});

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
