---
name: "acp-client"
description: "Write the ACP client side of a harness app: spawn a coding-agent CLI, initialize, create a session, stream session/update, answer session/request_permission, cancel, and handle crashes. Use when connecting an app to Kiro CLI, Claude Code, Codex or any ACP agent in Python or TypeScript."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# ACP client

## Overview

ACP is JSON-RPC 2.0 over the harness's stdin and stdout, one message per line. Your app
spawns the harness and is the **client**. Two tested starting points ship with this skill:

| File | Language | SDK |
| --- | --- | --- |
| `scripts/minimal_client.py` | Python 3.12+ | `agent-client-protocol==1.1.0` |
| `assets/minimal-client.ts` | TypeScript, Node 22+ | `@agentclientprotocol/sdk@^2.12.0` (ACP v1 entry) |

Both were run against `testing-harness-apps/scripts/fake_agent.py` for: reply, tool call,
plan, thought, permission allow, empty turn, error, auth error and crash mid-turn.

```bash
uv run --with agent-client-protocol==1.1.0 python scripts/minimal_client.py "Say hi" -- kiro-cli acp
npx tsx assets/minimal-client.ts "Say hi" -- kiro-cli acp
```

## Prerequisites Checklist

- [ ] A harness with an ACP mode is installed and signed in (see the `harnesses` skill)
- [ ] Python with `agent-client-protocol`, or Node with `@agentclientprotocol/sdk`
- [ ] A fake agent for tests (see `testing-harness-apps`)

## Step-by-Step Guide

### 1. Spawn with a clean environment

Copy your process env, then remove your app's own secrets (its API token, database URL,
service keys). Keep only the key the chosen harness signs in with. Set `cwd` to the agent's
own folder, an absolute path.

### 2. Initialize

```python
init = await conn.initialize(
    protocol_version=acp.PROTOCOL_VERSION,
    client_capabilities=schema.ClientCapabilities(),   # no fs, no terminal
    client_info=schema.Implementation(name="my-app", title="My app", version="0.1.0"),
)
can_image = bool(init.agent_capabilities and init.agent_capabilities.prompt_capabilities
                 and init.agent_capabilities.prompt_capabilities.image)
```

Read `prompt_capabilities` before sending images. Read `auth_methods` to explain sign-in.

### 3. New session

```python
created = await conn.new_session(cwd=str(cwd), mcp_servers=[...])
session_id = created.session_id
options = created.config_options   # model, effort (category "model", "thought_level")
modes = created.modes              # e.g. plan / build
```

Set a choice with `set_config_option` (match by `category`, then by name) or
`set_session_mode`. Some harnesses take model and effort only from env variables instead.

### 4. Prompt and stream

```python
call = asyncio.create_task(conn.prompt(session_id=session_id, prompt=[
    schema.TextContentBlock(type="text", text=preamble + text),
]))
exited = asyncio.create_task(proc.wait())
await asyncio.wait({call, exited}, return_when=asyncio.FIRST_COMPLETED)
```

Always race the prompt against the process exiting. A crash can leave the call waiting
forever, or fail it with `ConnectionError("Connection closed")`. Treat both as "stopped
unexpectedly".

Updates arrive on your client's `session_update`:

| ACP update | Show as |
| --- | --- |
| `AgentMessageChunk` | streaming reply text (append chunks) |
| `AgentThoughtChunk` | a thought step |
| `ToolCallStart` / `ToolCallProgress` | a tool step by `tool_call_id`: title, kind, status, content, diffs |
| `AgentPlanUpdate` | the plan (replace, not append) |
| `ConfigOptionUpdate` / `CurrentModeUpdate` | settings changed |

### 5. Permissions

`request_permission(session_id, tool_call, options)` blocks the agent until you answer.
Show `tool_call.title`, its `raw_input`, and the options. Answer with
`AllowedOutcome(option_id=..., outcome="selected")` or `DeniedOutcome(outcome="cancelled")`.
Never save approvals to disk as reusable answers unless the user picked "always".

### 6. Cancel

Resolve any waiting permission asks as cancelled, send `session/cancel`, then kill the
process if it has not stopped after a few seconds (Polly waits 8 s).

### 7. End of turn

On the stop reason: close streaming text, mark open tool steps `failed`, and turn
`refusal`, `max_tokens` or an empty `end_turn` into a visible "No reply" step.

## Troubleshooting

### Error: the turn never ends after the harness died
**Cause:** awaiting only `prompt()`.
**Solution:** race it against `proc.wait()` as in step 4.

### Error: "Authentication required" (-32000)
**Cause:** the harness is signed out.
**Solution:** tell the user the exact sign-in command (`harnesses` skill table), then retry.

### Error: the pipe stalls on big outputs
**Cause:** stderr not drained, or a small stream limit.
**Solution:** read stderr in a task and keep the last lines for error messages.

## Best Practices

- One turn per agent at a time (a lock), and a generation counter so a cleared chat drops queued messages.
- Reuse a live session only if the harness, env, model choices and tool list are unchanged.
- Answer `ext_method` and `ext_notification` with empty results; harnesses send them.
- Cap tool output you keep (Polly: 24 KB per step) and mark it `truncated`.
