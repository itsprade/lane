---
title: Git sweep
description: Compare local branches and GitHub PRs with Mellow.
args: repos?
shared: true
---
Compare git and GitHub with Mellow for {repos}.
- Branch with commits, no task -> propose_task (lane in_progress).
- Open PR, no task -> propose_task, or add_link to the matching task.
- In progress with no commits in 3 days -> set_next_action bucket drifting.
- Merged PR not in done_week -> propose_change.
- PRs where my review is asked of me by name (not just my team) ->
  propose_task "Review: <PR title>",
  priority high if > 1 day old.
