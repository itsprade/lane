import { expect, test } from "bun:test";
import { MellowService, openDb } from "@mellow/core";
import { syncPrompt } from "./extras.ts";

const NOW = new Date("2026-12-08T09:00:00Z");
const base = { since: "2026-12-07T09:00:00.000Z", first: false, leads: [], agent: "claude-code" as const, missing: [] };

test("recentFeedback: dismissed suggested tasks (newest first) and tasks renamed after approval", () => {
  const lane = new MellowService(openDb(":memory:"), { now: () => NOW });
  const { proposal: a } = lane.proposeTask({ title: "Bump lodash", priority: "low", reason: "Dependabot PR", source: { url: "https://github.com/acme/app/pull/1" }, confidence: "high" }, "claude-code");
  const { proposal: b } = lane.proposeTask({ title: "Reply in #random", priority: "low", reason: "Mentioned in Slack", source: { url: "https://x.slack.com/p1" }, confidence: "high" }, "claude-code");
  const { proposal: c } = lane.proposeTask({ title: "PR #4: export", priority: "medium", reason: "Your PR", source: { url: "https://github.com/acme/app/pull/4" }, confidence: "high" }, "claude-code");
  const { proposal: kept } = lane.proposeTask({ title: "Kept as is", priority: "medium", reason: "x", source: { url: "https://github.com/acme/app/pull/5" }, confidence: "high" }, "claude-code");
  lane.skipProposals([a.id]);
  lane.skipProposals([b.id]);
  lane.applyProposal(c.id);
  lane.applyProposal(kept.id);
  const task = lane.listTasks().find((t) => t.title === "PR #4: export")!;
  lane.updateTask(task.id, { title: "Ship CSV export" });

  const fb = lane.recentFeedback(20);
  expect(fb.dismissed.map((d) => d.title).sort()).toEqual(["Bump lodash", "Reply in #random"]);
  expect(fb.dismissed.find((d) => d.title === "Bump lodash")!.reason).toBe("Dependabot PR");
  expect(fb.renamed).toEqual([{ from: "PR #4: export", to: "Ship CSV export" }]);
  expect(lane.recentFeedback(1).dismissed).toHaveLength(1);
});

test("sync prompt: about me and recent dismissals go in; nothing extra when there are none", () => {
  const lane = new MellowService(openDb(":memory:"), { now: () => NOW });
  const plain = syncPrompt(lane, base);
  expect(plain).not.toContain("About me");
  expect(plain).not.toContain("dismissed");

  lane.setSetting("about_me", "I lead the billing team. Launch is Friday.");
  const { proposal: p } = lane.proposeTask({ title: "Bump lodash", priority: "low", reason: "Dependabot PR", source: { url: "https://github.com/acme/app/pull/1" }, confidence: "high" }, "claude-code");
  lane.skipProposals([p.id]);
  const s = syncPrompt(lane, base);
  expect(s).toContain("I lead the billing team. Launch is Friday.");
  expect(s).toContain("Suggestions I dismissed recently. Don't suggest work like this:\n- Bump lodash");
  expect(syncPrompt(lane, { ...base, first: true })).toContain("I lead the billing team.");
});

test("sync prompt: a source the agent has no connector for is skipped, not guessed", () => {
  const lane = new MellowService(openDb(":memory:"), { now: () => NOW });
  const s = syncPrompt(lane, { ...base, agent: "codex", missing: ["slack", "meetings"] });
  expect(s).toContain("Slack and meeting notes aren't connected in Codex");
  expect(s).toContain("don't guess");
  lane.setSetting("sources", { github: true, local_repos: true, slack: false, meetings: true });
  expect(syncPrompt(lane, base)).toContain("The user turned off Slack in Mellow's settings: skip it.");
});
