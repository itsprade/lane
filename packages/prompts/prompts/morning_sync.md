---
title: Morning sync
description: What "Get updates" runs. Sync Mellow with everything since the last sync.
args: since, leads?, about?, feedback?
shared: true
---
Sync Mellow with everything that happened since {since}.

{about}

{feedback}

Leads: new work on GitHub and in my repos that isn't in Mellow yet.
{leads}

Keep the bar high: suggest a new task only when it's clearly mine to
act on and matters now. Adding to a task I already have beats a new
one.

1. list_tasks for lanes in_progress and waiting, plus done_week.
   Mellow already proposes lane moves for linked PRs (merged, review
   requested, changes requested); only open a PR with gh for detail.
2. My connectors since {since}: Slack, email, calendar and meeting
   notes. Run the slack_sweep and meeting_digest rules, but only for
   existing tasks and new asks to me.
3. Turn leads into tasks the bootstrap way: group each lead with the
   Slack or meeting context and tasks it belongs to. add_link when it
   belongs to an existing task. For new work, propose_task with a
   plain-words outcome title, a one-sentence reason saying why it's
   mine with the link as source, goal, links and projects (reuse
   existing names). Never one task per PR. Skip noise and anything
   that isn't mine to act on. Put first what someone is waiting on
   me for, then deadlines, then recent work, and use what I said
   about myself to judge what matters.
4. Read my agent sessions since {since} that mention a task ID or ran
   on a task's branch. add_context with what was done and where it
   stopped; tick finished subtasks.
5. Find finished work: for each task in backlog, in_progress or
   waiting, look for proof it's done since {since}: its PRs merged,
   its issue closed, a Slack or meeting note saying it shipped or was
   handled, or all subtasks ticked. propose_change the lane by when it
   finished: this week (since Monday) -> done_week, earlier -> done.
   Use that proof as the source, with the date in the reason. If it's
   only partly done, add_context instead.
6. For each task still open, set_next_action so it lands in one bucket:
   approve, needs_input (use ask_question), review, blocked,
   ready_to_hand_off, drifting (no activity in 3 days), fyi.
