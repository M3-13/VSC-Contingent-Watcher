---
name: btw
description: Side question ("by the way") about the current session. It is answered in the Copilot Contingent btw window, not in this chat, and the agent then continues its task. Use only when the user types /btw.
argument-hint: your side question
disable-model-invocation: true
---
The text the user typed after `/btw` is a **side question** ("by the way"). It is not a new task and does not change the current one.

1. Call the tool `contingent_btw` (#btw, from the Copilot Contingent Watcher extension) exactly once, with `question` set to the text after `/btw`, verbatim. The tool answers the side question in the user's btw window (or inline popup), using this session's context and the user's btw model.
2. Do NOT answer the side question yourself, do not repeat or summarise it, and do not call any other tool for it.
3. Then, if a task was in progress before this side question, continue it exactly where it left off, as if the side question had not been asked. If nothing was in progress, stop after the tool call with one short line saying the answer is in the btw window.

If the `contingent_btw` tool is not available: do not answer the side question. Reply with one short line that the btw window shows the answer, and that the tool can be enabled under Chat: Open Customizations › Tools.
