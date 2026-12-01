---
name: verify
description: Have the last answer or work of this session checked by a stronger model. The result appears in the Copilot Contingent btw window, not in this chat, and the agent then continues its task. Use only when the user types /verify.
argument-hint: optional, what to check in particular
disable-model-invocation: true
---
The user typed `/verify`: they want your **last answer** in this session (including the changes you made) checked by a stronger model. It is not a new task and does not change the current one.

1. Call the tool `contingent_verify` (#verify, from the Copilot Contingent Watcher extension) exactly once. Set `focus` to the text the user typed after `/verify`, verbatim, or leave it empty if there is none. The tool has a stronger model check the last answer with this session's context and shows the result in the user's btw window.
2. Do NOT verify, review, repeat or summarise the answer yourself, and do not call any other tool for it.
3. Then, if a task was in progress, continue it exactly where it left off. If nothing was in progress, stop after the tool call with one short line saying the verification is in the btw window.

If the `contingent_verify` tool is not available: do not verify the answer yourself. Reply with one short line that the btw window shows the verification, and that the tool can be enabled under Chat: Open Customizations › Tools.
