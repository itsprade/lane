import { expect, test } from "bun:test";
import { summarizeFound, type SyncFound } from "./engine-api.ts";

const f = (id: number | null, over: Partial<SyncFound> = {}): SyncFound => ({ proposal_id: id, task_id: null, title: `#${id}`, from: "claude-code", bucket: "approve", kind: "new_task", lane: "backlog", ...over });

test("end-of-run summary groups suggestions in plain words", () => {
  const found = [
    f(1, { kind: "question", bucket: "needs_input", task_id: "APP-1" }),
    f(2, { tags: ["review"] }),
    f(3, { priority: "urgent" }),
    f(4, { lane: "done_week" }),
    f(5, { kind: "change", task_id: "APP-2", lane: "done" }),
    f(6),
    f(7),
    f(8, { kind: "change", task_id: "APP-3", lane: null }),
    f(8), // same proposal twice counts once
    f(null, { title: "not a proposal" }),
  ];
  expect(summarizeFound(found)).toEqual({ total: 8, line: "8 suggestions: 3 waiting on you, 2 finished, 2 new, 1 update" });
});

test("only suggestions still open count once the inbox is given; none gives an empty line", () => {
  const found = [f(1), f(2, { lane: "done_week" })];
  expect(summarizeFound(found, new Set([1])).line).toBe("1 suggestion: 1 new");
  expect(summarizeFound(found, new Set())).toEqual({ total: 0, line: "" });
  expect(summarizeFound([])).toEqual({ total: 0, line: "" });
});
