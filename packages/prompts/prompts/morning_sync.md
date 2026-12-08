---
title: Morning sync
description: What "Get updates" runs. Sync Lane with everything since the last sync.
args: since
shared: true
---
Sync Lane with everything that happened since {since}.
1. list_tasks for lanes in_progress and waiting, plus done_week.
2. For every task with a PR link, check it with gh: state, reviews, CI.
   Propose lane changes: review requested -> waiting (waiting_on =
   reviewer), changes requested -> in_progress, merged -> done_week.
3. Check each project's repo for new branches and PRs with no task.
   Propose a task for each (bucket: approve). If the work is in a repo
   with no project, call add_project first.
4. Read my agent sessions since {since} that mention a task ID or ran
   on a task's branch. add_context with what was done and where it
   stopped; tick finished subtasks.
5. Slack and meetings since {since}: run the slack_sweep and
   meeting_digest rules, but only for existing tasks and new asks to me.
6. For each task, set_next_action so it lands in one bucket:
   approve, needs_input (use ask_question), review, blocked,
   ready_to_hand_off, drifting (no activity in 3 days), fyi.
