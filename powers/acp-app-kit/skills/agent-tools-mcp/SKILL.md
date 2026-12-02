---
name: "agent-tools-mcp"
description: "Give agents your app's own tools as stdio MCP servers passed in ACP session/new, with identity from the environment and approvals in your app. Use when an agent in a harness app must read or change your app's data, post cards, or call your backend."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# Your tools, as MCP servers

## Overview

Every ACP harness can take MCP servers in `session/new`. That is the one portable way to
give any harness your tools. Each server is a small stdio process that calls back into your
backend over localhost HTTP.

```
harness --stdio--> your MCP server --HTTP (127.0.0.1, token)--> your backend
```

## Step-by-Step Guide

### 1. One server per area

Split by area (memory, ui cards, tasks, apps), not one giant server. Give each session only
the servers it needs: a read-only helper gets none or one.

### 2. Pass it in session/new

```python
from acp import schema

server = schema.McpServerStdio(
    name="my-app-tasks",
    command=sys.executable,
    args=["-m", "my_app.tasks.mcp_server"],
    env=[
        schema.EnvVariable(name="MY_APP_URL", value=f"http://127.0.0.1:{port}"),
        schema.EnvVariable(name="MY_APP_TOOL_TOKEN", value=session_token),  # per session, not your master token
        schema.EnvVariable(name="MY_APP_AGENT_ID", value=agent_id),
    ],
)
created = await conn.new_session(cwd=str(cwd), mcp_servers=[server])
```

TypeScript: `ctx.buildSession(cwd).withMcpServer({ name, command, args, env: [{ name, value }] })`.

### 3. Identity from env only

The server reads the agent id from its env. If a tool's arguments contain `agentId` or
similar, drop them. The backend checks the token again and drops them again.

### 4. Approvals

Tools that only read your app's data can pass. Tools that change or delete things should
create an ask in your app and wait for the user. The harness's own permission prompt also
fires for MCP tools; auto-allow only your own safe tools, matched by exact server name.

### 5. Tell the agent the tools exist

ACP has no system prompt. Put a short preamble in the first prompt: what the app is, which
tools exist, when to use them.

## Do

| Do | Why |
| --- | --- |
| Per-session tokens for tool servers | A leaked one does little and expires |
| Plain-sentence errors from tools | The model and the user both read them |
| Cap result sizes and mark results as data | Prompt injection and context bloat |
| Keep the backend on 127.0.0.1 behind a token | The agent's shell can reach localhost |

## Don't

| Don't | Why |
| --- | --- |
| Put your backend's master token in the harness env | The model's shell commands can read env |
| Read "who am I" from tool arguments | The model can name another agent |
| Hand third-party API keys to agents | Keep them in your backend; tools call through it |
| Write to stdout in an MCP server except protocol | Stdout is the MCP channel |
