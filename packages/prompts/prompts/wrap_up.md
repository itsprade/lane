---
title: Wrap up
description: Save where each in-progress task left off.
args: id?
shared: true
---
Wrap up {id}.
For each: end_session if one is open, add_context kind=left_off with
the last commit, what is half done and the very next step, then
set_next_action. Keep each left_off under 60 words.
