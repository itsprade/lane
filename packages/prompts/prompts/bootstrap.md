---
title: Bootstrap
description: Build my task list from scratch from git, GitHub, Slack and meetings.
args: projects?, days=14, channels?
shared: true
---
Build my task list from scratch for the last {days} days.
Projects: {projects}
Sources:
- Local repos: for each project in list_projects, run git in repo_path.
  Note branches with commits in the window and no merged PR.
- GitHub (gh CLI): my open PRs, PRs where my review is requested,
  issues assigned to me, in each project's github repo.
- Slack: messages that mention me or that I wrote with a commitment
  ("I'll", "will do", "on it"), plus threads in {channels}.
- Meetings: transcripts or notes from my meeting tool in the window.
  Only action items assigned to me.
Steps:
1. For each repo with work in the window and no project, call
   add_project with its github and/or repo_path.
2. Group findings into units of work. One PR = one task. A Slack ask
   and the PR that answers it = the same task.
3. For each task: propose_task with title, project, priority, goal,
   done_when if stated, links, 2-6 subtasks only when the work clearly
   has steps.
4. Lane: open PR in review -> waiting, branch with recent commits ->
   in_progress, merged this week -> done_week, everything else -> backlog.
5. Where someone else must act, set waiting_on to their name.
