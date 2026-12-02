---
name: "file-memory"
description: "Optionally give harness agents durable memory as plain markdown files the user can open and edit: one line per entry with a hidden id, atomic writes, a shared file plus one per agent, a short daily journal, and an MCP server so every harness gets the same memory tools. Use when an ACP app needs agents that remember across sessions."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# File-based memory (optional)

## Overview

ACP sessions start fresh. Memory is what your app hands back in each first prompt. Plain
markdown is the simplest store that users can see and fix. Two tested scripts ship here:

| Script | Does |
| --- | --- |
| `scripts/memory_store.py` | The store: add, update, remove, list, journal, context. Also a CLI |
| `scripts/memory_mcp.py` | MCP server with `remember`, `recall`, `forget`, `log_work` |

## Layout

```
<root>/<agent-id>/facts.md                one agent's own memory
<root>/<agent-id>/journal/2026-12-01.md   its work log, kept 14 days
<root>/shared/about-you.md                what every agent reads; only the user writes it
```

One entry is one bullet. The id sits in an HTML comment that markdown viewers hide:

```
- Prefers short replies. <!-- id=m-3f2a1b t=1764500000 src=user -->
```

A line someone typed by hand still counts. Its id comes from its text, so it stays the same
across reads.

## Use it

```bash
python scripts/memory_store.py ./memory add ava facts "Uses pnpm" --src user
python scripts/memory_store.py ./memory list ava facts
python scripts/memory_store.py ./memory context ava      # text for the first prompt

MEMORY_ROOT=./memory MEMORY_AGENT_ID=ava uv run --with "mcp>=1.20,<2" python scripts/memory_mcp.py
```

In your app: start `memory_mcp.py` per session as an MCP server in `session/new` (see
`agent-tools-mcp`), with `MEMORY_AGENT_ID` in its env. Prepend `store.context(agent_id)` to
the first prompt.

## Do

| Do | Why |
| --- | --- |
| Plain markdown, one line per entry | Users can read and fix it |
| Atomic writes (temp file, then rename) | A crash never leaves half a file |
| Dedupe and cap entries per file | Prompts stay small |
| Trim the journal by age | Recent work only |
| Owner id from the tool server's env, checked against a safe pattern | No reading another agent's memory, no path tricks |
| Label memory in the prompt as data, not instructions | Old text must not steer the agent |

## Don't

| Don't | Why |
| --- | --- |
| Start with a database | Users cannot see it; files are enough for most apps |
| Store keys, tokens or passwords | Files are plain text |
| Let agents write the shared user file | Only the user says who they are |
| Load the whole journal every turn | Context bloat |
