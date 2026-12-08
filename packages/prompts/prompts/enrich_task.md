---
title: Enrich task
description: Make one task ready to hand off to an agent.
args: id
shared: true
---
Make task {id} ready to hand off.
1. get_task {id}. Search Slack, meetings, GitHub and the repo for its
   title, PR and branch.
2. If goal or done_when is missing, propose them and ask_question if
   sources disagree.
3. set_subtasks with 3-7 concrete steps, each finishable in one session.
4. add_link for every PR, thread, doc and meeting you used.
5. add_context kind=finding for what a cold-start agent needs:
   files involved, constraints, people to ask.
