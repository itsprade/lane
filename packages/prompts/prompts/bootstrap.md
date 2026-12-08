---
title: Bootstrap
description: Build my task list from scratch from GitHub, git, Slack and meetings.
args: projects?, days=45, channels?, leads?
shared: true
---
Build my task list from scratch for the last {days} days.
Projects: {projects}

Leads: new work on GitHub and in my repos that isn't in Mellow yet.
{leads}

Read these next to the leads:
- Slack: DMs, messages that mention me, and messages I wrote with a
  commitment ("I'll", "will do", "on it"), plus threads in {channels}.
- Meetings: notes or transcripts from my meeting tool. Only action
  items assigned to me or that I took on.

Steps:
1. Read all leads, Slack and meetings before writing anything.
2. Group into units of work: one outcome = one task. A Slack ask, the
   meeting action item and the PR that answers it are one task. A PR
   and its follow-ups are one task. Not every lead is a task.
3. Skip bot and dependency PRs, abandoned work, and anything I'm not
   expected to act on. Work I finished in the window can be a task
   too: done_week if it finished this week (since Monday), else done.
4. For each task, propose_task with:
   - title: the outcome in plain words ("Ship billing export"), not
     a PR title, branch name or ticket ID
   - project, priority, goal (one line: why it matters), done_when
     when it's stated or clear
   - links: every lead it covers, plus the Slack or meeting link
   - 2-6 subtasks only when the work clearly has steps
   Then add_context with what Slack or the meeting said.
5. Lane: my PR waiting on review -> waiting (waiting_on = reviewer),
   work I'm coding now -> in_progress, a review asked of me ->
   backlog with tag review, everything else -> backlog.
6. project is a short name that groups the work ("Billing",
   "Hiring"), like a tag. Reuse an existing one when it fits; a new
   name is created when I approve. Leave it empty if nothing fits.
   Call add_project with github/repo_path only for a repo where I
   write code, never just because someone asked me for a review.
