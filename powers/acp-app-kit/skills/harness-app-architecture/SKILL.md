---
name: "harness-app-architecture"
description: "Plan an app that runs on the user's own coding-agent CLIs (Kiro CLI, Claude Code, Codex, Gemini CLI, OpenCode) over ACP, with AG-UI for its interface. Use when starting a harness-based app, choosing its layers, or checking a design against proven rules."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# Harness app architecture

## Overview

A harness app has no agent loop of its own. The agent is a real CLI the user already pays
for. Your app is the **ACP client**: it starts the CLI, sends prompts, streams what comes
back, and puts the agent's work in a better interface. These rules come from building
Polly, a macOS app that runs a whole office of agents this way.

## The layers

| Layer | Pick | Status |
| --- | --- | --- |
| Agent wire | ACP (Agent Client Protocol), JSON-RPC over stdio | Must |
| UI events | AG-UI messages and events | Strongly recommended |
| Your tools for agents | stdio MCP servers passed in `session/new` | Recommended |
| React chat UI | CopilotKit, headless (`copilotkit-headless` skill) | Optional |
| App integrations | Composio behind your own MCP server (`composio-integrations`) | Optional |
| A computer per agent | Daytona sandboxes (`daytona-sandboxes`) | Optional |
| Memory | Markdown files (`file-memory`) | Optional |

```
UI (AG-UI messages)  <--  your backend (ACP client)  --stdio-->  harness CLI (the agent)
                              |                                       |
                              +-- your MCP servers  <--- stdio -------+
```

## Which skill to read next

| Task | Skill |
| --- | --- |
| Start a harness, run turns, permissions, cancel | `acp-client` |
| Which CLIs, their commands, sign-in, quirks | `harnesses` |
| Draw turns in a UI | `ag-ui-mapping` |
| Give agents your own tools | `agent-tools-mcp` |
| Test with no account or spend | `testing-harness-apps` |

## Do

| Do | Why |
| --- | --- |
| Treat the harness as the agent; you are only the client | No model keys, no loop to maintain |
| Keep one table of harnesses and their quirks | Each adapter names fields differently |
| Start every harness from an env without your secrets | It runs shell commands for the model |
| Give your tools as MCP servers; ids from their env | One agent cannot act as another |
| Park permission asks and show them to the user | The human stays in charge |
| Start a fresh session per conversation start; set a start timeout | Resume support differs per harness |
| Kill harness processes when your app exits | No stray agents running on the user's account |
| Put context in the first prompt | ACP has no system prompt |
| Ship a fake agent and test against it | No account, no spend, no flakes |
| Record the JSON-RPC wire in dev runs, redacted | Most bugs are visible on the wire |
| Turn failures into one sentence the user can act on | "Claude Code is not signed in. Run `claude` and sign in." |

## Don't

| Don't | Why |
| --- | --- |
| Call a model API yourself for agent work | That is the harness's job and the user's account |
| Advertise fs or terminal client capabilities by default | The agent then reads and writes through your app; a large trust surface |
| Let a tool read "which agent am I" from its arguments | The model can lie |
| Trust an adapter's model list | Adapters lag new models; keep your own list |
| Run a real harness in tests | A fake run once sent a real message on the owner's account |
| Render agent-written HTML outside a sandboxed iframe | It is untrusted |
| Assume one shape for tool output | Codex, OpenCode and others differ |
| Leave a turn's open steps hanging when it ends | Mark them failed so the UI does not spin forever |

## Shape of a turn

1. The user sends a message. Your app takes a per-agent lock (one turn at a time).
2. Reuse a live session if nothing that shaped it changed (harness, env, model, tools). Else spawn, `initialize`, `session/new`.
3. `session/prompt` with your preamble plus the text.
4. Map every `session/update` to your UI items and push them to the page.
5. On `session/request_permission`, park the ask, show it, wait for the answer.
6. On the stop reason, close open steps, save the transcript, release the lock.
