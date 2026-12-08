import { APP_NAME, BUCKETS, CONTEXT_KINDS, LANES, LINK_KINDS, PR_STATES, PRIORITIES, type MellowService, type Task } from "@mellow/core";

export function guideMarkdown(lane: MellowService): string {
  const s = lane.getSettings();
  const projects = lane.listProjects();
  const trustRow = (label: string, v: string) => `| ${label} | ${v === "auto" ? "Auto (applied directly)" : "Propose (user approves)"} |`;
  return `# ${APP_NAME} — conventions for agents

${APP_NAME} is the user's local task tracker. You read it and write to it through this MCP server.
**Agents propose, the human approves.** Every write needs \`source\` (a link, or a named source) and a one-line \`reason\`. Never invent URLs, PR numbers, people or dates.

## The task ID is the pointer
Tasks have ids like \`M-22\` (older ones look like \`APP-12\` or \`TASK-3\`). Prompts carry only the id: call \`get_task\` for the rest.

## Search before create
One piece of work = one task, however many places mention it. Before \`propose_task\`, call \`search\` with the PR URL, Slack permalink or a key phrase. If a task exists, use \`add_link\` / \`add_context\` on it. \`propose_task\` rejects a link URL that is already on a task.

## Projects
${projects.length ? projects.map((p) => `- \`${p.key}\` ${p.name}${p.github ? ` · github \`${p.github}\`` : ""}${p.repo_path ? ` · repo \`${p.repo_path}\`` : ""}`).join("\n") : "- (none yet)"}

Projects are names that group tasks, like tags, and a task can be in several (\`projects: ["Billing", "Q1 launch"]\`). Reuse existing projects (by key or name) when the work fits; otherwise pass a short new name and it is created when the user approves; or leave it empty. Never ask the user to create projects. For a repo you code in, \`add_project\` with its github and/or repo_path also remembers where the code is.

## Enums
- lane: ${LANES.map((x) => `\`${x}\``).join(" ")}
- priority: ${PRIORITIES.map((x) => `\`${x}\``).join(" ")}
- link kind: ${LINK_KINDS.map((x) => `\`${x}\``).join(" ")} · PR state: ${PR_STATES.map((x) => `\`${x}\``).join(" ")}
- context kind: ${CONTEXT_KINDS.filter((k) => k !== "created").map((x) => `\`${x}\``).join(" ")}
- next_action owner: \`me\` \`agent\` \`person\` (person needs \`who\`)
- inbox bucket: ${BUCKETS.map((x) => `\`${x}\``).join(" ")}

## Priority
- \`urgent\`: someone is blocked today, prod is broken, or it's due in < 24 h
- \`high\`: committed this week, or a review requested of me > 1 day ago
- \`medium\`: planned, no date
- \`low\`: nice to have
- \`none\`: untriaged

## Lanes
\`backlog\` → \`in_progress\` (the user keeps ≤ 3 here) → \`waiting\` (on review or a person: set \`waiting_on\`) → \`done_week\` (merged/finished this week) → \`done\` (archived automatically each Monday).
This week: the user plans what they mean to do this week in Mellow. \`get_week_plan\` lists it (unfinished tasks from earlier weeks come back with \`carried: true\`). Prefer planned tasks when choosing what to work on or what to raise, and don't plan or unplan tasks yourself.
PR events: review requested → \`waiting\` (waiting_on = reviewer) · changes requested → \`in_progress\` · merged → \`done_week\`.

## Links
PRs always as links (kind \`pr\`, a github.com …/pull/N URL). Slack = message permalink. Meetings = recording/notes link with the date in the title. Adding a URL that's already on the task updates its state.

## Context entries
One fact per entry, < 60 words. \`left_off\` names the last commit, what's half done and the very next step. \`decision\` for scope or date decisions, \`finding\` for what a cold-start agent needs (files, constraints, people).

## Next action → inbox bucket
\`set_next_action\` puts a task in exactly one inbox bucket. Defaults: owner \`agent\` → \`ready_to_hand_off\`, \`person\` → \`blocked\`, \`me\` → \`review\`. Pass \`bucket\` to choose another (\`fyi\`, \`drifting\`, …). Use \`ask_question\` for \`needs_input\`.

## Trust levels (set by the user)
| Change | Now |
|---|---|
| Context, links, subtasks | Auto (write directly) |
| Next action / bucket | Auto (write directly) |
${trustRow("Lane change that follows the task's own PR", s.trust.lane_pr_event)}
${trustRow("Other lane changes", s.trust.lane_other)}
${trustRow("New task", s.trust.new_task)}
${trustRow("Priority, project, waiting on", s.trust.priority_project_waiting)}
| Goal, done when, title | Propose, never auto |
| Delete / archive | Not available to agents |
${s.agent_direct_writes ? "\nDirect tools `create_task`, `update_task` and `move_task` are enabled: use them only when the user asked you to make the change.\n" : ""}
## Sessions
When you start working on a task, call \`start_session\` (it shows "agent working" in Mellow). Any call naming the task keeps it alive. When you stop, call \`end_session\` with a summary, where you left off and the next action. If you need a decision, \`ask_question\` and stop.
`;
}

export function taskMarkdown(t: Task): string {
  const lines = [`# ${t.id} · ${t.title}`, "", `Status: ${t.lane} · Priority: ${t.priority} · Project: ${t.project ?? "—"}${t.waiting_on ? ` · Waiting on: ${t.waiting_on}` : ""}`];
  if (t.tags.length) lines.push(`Tags: ${t.tags.join(", ")}`);
  if (t.next_action) lines.push(`Next action (${t.next_action.owner}${t.next_action.who ? `: ${t.next_action.who}` : ""}): ${t.next_action.what}`);
  lines.push("", "## Goal", t.goal ?? "_missing_", "", "## Done when", t.done_when ?? "_missing_");
  if (t.description) lines.push("", "## Description", t.description);
  lines.push("", "## Subtasks", ...(t.subtasks.length ? t.subtasks.map((s) => `- [${s.done ? "x" : " "}] ${s.title} _(#${s.id}, ${s.owner})_`) : ["_none_"]));
  lines.push("", "## Links", ...(t.links.length ? t.links.map((l) => `- ${l.kind}${l.state ? ` (${l.state})` : ""}: [${l.title}](${l.url})`) : ["_none_"]));
  lines.push("", "## Context", ...(t.context.length ? t.context.map((c) => `- ${c.at.slice(0, 16).replace("T", " ")} · ${c.author} · ${c.kind}: ${c.body}`) : ["_none_"]));
  return lines.join("\n");
}
