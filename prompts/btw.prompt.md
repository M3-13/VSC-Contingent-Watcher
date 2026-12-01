---
name: btw
description: Quick side question about the current session — answered in the btw window, then the agent continues
argument-hint: your side question
---
The text the user typed after `/btw` is a **side question** ("by the way"). It is not a new task and does not change the current one.

1. You MUST call the tool #btw (`contingent_btw`) exactly once, with `question` set to the text after `/btw`, verbatim. The tool answers the side question in the user's btw window (or inline popup), using this session's context.
2. Do NOT answer the side question yourself, do not repeat or summarise it, and do not call any other tool for it.
3. Then, if a task was in progress before this side question, continue it exactly where it left off, as if the side question had not been asked. If nothing was in progress, stop after the tool call with one short line saying the answer is in the btw window.

Only if the #btw tool is not available in this mode: reply with one short line that the answer is shown in the btw window, and do not answer the side question here.
