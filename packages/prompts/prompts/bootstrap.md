---
title: Bootstrap
description: Build my task list from scratch from GitHub, git, Slack and meetings.
args: projects?, days=45, channels?, leads?, about?, feedback?
shared: true
---
Build my task list from scratch for the last {days} days.
Projects: {projects}

{about}

{feedback}

Leads: new work on GitHub and in my repos that isn't in Mellow yet.
{leads}

Read these next to the leads, through my connectors:
- Slack: DMs, messages that mention me, and messages I wrote with a
  commitment ("I'll", "will do", "on it"), plus threads in {channels}.
- Email: threads where someone asked me for something or is waiting
  on my reply.
- Calendar: meetings in the window and the next week, to see what
  I'm working toward and who with.
- Meetings: notes or transcripts from my meeting tool. Only action
  items assigned to me or that I took on.

Aim for the 5-12 most important units of work, not everything you
found. A short list I trust beats a long one I have to clean up.

Steps:
1. Read all leads, Slack and meetings before writing anything.
2. Group into units of work: one outcome = one task. A Slack ask, the
   meeting action item and the PR that answers it are one task. A PR
   and its follow-ups are one task. Never one task per PR. Not every
   lead is a task.
3. Skip anything that isn't mine to act on: bot and dependency PRs,
   abandoned work, FYIs, other people's action items, reviews sent
   only to a team. Work I finished in the window can be a task too:
   done_week if it finished this week (since Monday), else done.
4. Rank what's left and keep the top: someone waiting on me first (a
   review or answer asked of me, something I promised), then
   deadlines, then what I touched most recently. Use what I said
   about myself to judge what matters right now.
5. For each task, propose_task with:
   - title: the outcome in plain words ("Ship billing export"), not
     a PR title, branch name or ticket ID
   - reason: one plain sentence on why it's mine and why now ("Maya
     asked for it in #billing on Tuesday"), with the link as source
   - projects, priority, goal (one line: why it matters), done_when
     when it's stated or clear
   - links: every lead it covers, plus the Slack or meeting link
   - 2-6 subtasks only when the work clearly has steps
   Then add_context with what Slack or the meeting said.
6. Status: my PR waiting on review -> waiting (waiting_on = reviewer),
   work I'm coding now -> in_progress, a review asked of me ->
   backlog with tag review, everything else -> backlog.
7. projects: one or more short names that group the work
   ("Billing", "Hiring"), like tags. Reuse existing names from
   list_projects when they fit; a new name is created when I approve.
   Leave it empty if nothing fits. Call add_project with
   github/repo_path only for a repo where I write code, never just
   because someone asked me for a review.
