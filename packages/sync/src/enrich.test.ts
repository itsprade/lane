import { expect, test } from "bun:test";
import { MellowService, openDb } from "@mellow/core";
import type { AgentProcess } from "./controller.ts";
import { EnrichRunner } from "./enrich.ts";
import type { Runner } from "./run.ts";

const okRun: Runner = async () => ({ code: 0, stdout: "--allowedTools stream-json", stderr: "" });

function fakeChild(lines: string[], code: number): AgentProcess {
  return { lines: (async function* () { for (const l of lines) yield l; })(), exited: Promise.resolve(code), kill: () => {} };
}

function setup(child: AgentProcess, run: Runner = okRun, claude: string | null = "/x/claude") {
  const lane = new MellowService(openDb(":memory:"));
  const t = lane.createTask({ title: "Thin task" });
  const calls: { argv: string[]; cwd: string }[] = [];
  const changes: number[] = [];
  const r = new EnrichRunner({
    lane,
    run,
    bins: () => ({ claude, codex: null }),
    prompt: (id) => `enrich ${id}`,
    cwd: () => "/tmp",
    spawn: (argv, cwd) => {
      calls.push({ argv, cwd });
      return child;
    },
    onChange: () => changes.push(r.running().length),
  });
  return { lane, t, r, calls, changes };
}

test("runs the agent with the enrich prompt, tracks the job, clears it when done", async () => {
  const { t, r, calls, changes, lane } = setup(fakeChild(["working"], 0));
  const jobs = await r.start(t.id);
  expect(jobs.map((j) => j.task_id)).toEqual([t.id]);
  expect(calls[0]!.argv).toContain(`enrich ${t.id}`);
  expect(calls[0]!.cwd).toBe("/tmp");
  await r.whenDone(t.id);
  expect(r.running()).toEqual([]);
  expect(changes).toEqual([1, 0]);
  expect(lane.getTask(t.id).context.filter((c) => c.kind === "note")).toEqual([]);
});

test("a failed run leaves a plain note on the task", async () => {
  const { t, r, lane } = setup(fakeChild(["Not logged in · Please run /login"], 1));
  await r.start(t.id);
  await r.whenDone(t.id);
  const note = lane.getTask(t.id).context.find((c) => c.kind === "note")!;
  expect(note.body).toStartWith("Couldn't add details:");
});

test("can't start: agent missing or not connected", async () => {
  const a = setup(fakeChild([], 0), okRun, null);
  expect(a.r.start(a.t.id)).rejects.toThrow("isn't installed");
  const b = setup(fakeChild([], 0), async () => ({ code: 1, stdout: "", stderr: "" }));
  expect(b.r.start(b.t.id)).rejects.toThrow("isn't connected");
});
