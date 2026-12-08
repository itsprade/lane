---
title: Work on task
description: The hand-off message Mellow copies or launches.
args: id, subtask?
shared: false
---
Work on {id} from Mellow. Call start_session, then get_task {id} for the
goal, done_when, subtasks and links. Start with {subtask}. Tick subtasks as you finish them. If you need a decision
from me, use ask_question and stop. When done, or when you stop, call
end_session with what changed, where you left off and the next action.
