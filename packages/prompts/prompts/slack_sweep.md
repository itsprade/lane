---
title: Slack sweep
description: Turn Slack asks, commitments and decisions into tasks and context.
args: channels?, since
shared: true
---
Read Slack since {since} in {channels} and in DMs or threads that mention me.
- Asks to me -> new task or a subtask on an existing one. Link the permalink.
- My commitments ("I'll", "will do") -> same as above.
- Decisions about a task's scope -> add_context kind=decision.
- Someone blocked on me -> propose priority up, set_next_action owner=me.
- Someone promising me something -> waiting_on that person.
Ignore chatter, reactions and anything already linked to a task.
