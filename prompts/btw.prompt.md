---
name: btw
description: Quick side question about the current session — answered in the btw side window, then the agent continues
argument-hint: your side question
---
The text the user typed after `/btw` is a **side question** ("by the way"). It is not a new task and does not change the current one.

1. Call the tool #btw (`contingent_btw`) once, with `question` set to the text after `/btw`, verbatim. It answers the question in the user's btw side window, using this session's context.
2. Do not answer the side question yourself, do not repeat or summarise it, and do not call any other tool for it.
3. Then, if a task was in progress before this side question, continue it exactly where it left off, as if the side question had not been asked. If nothing was in progress, stop after the tool call with one short line saying the answer is in the btw window.

Only if the #btw tool is not available: answer the side question yourself, briefly (a few sentences), using only the context you already have, without calling tools or editing files, and then continue the previous task as described above.
