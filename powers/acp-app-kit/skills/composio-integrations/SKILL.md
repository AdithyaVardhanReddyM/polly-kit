---
name: "composio-integrations"
description: "Optionally give harness agents third-party app tools (Gmail, Slack, GitHub, Notion and more) through Composio, kept behind your own MCP server and an approval gate so agents never see the Composio key. Use when agents in an ACP app need connected apps."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# Composio for app tools (optional)

## Overview

Composio signs users in to apps and runs app actions. In a harness app, the agent must never
hold the Composio key. Put Composio behind **your** backend, expose one small MCP server to
agents, and run every call through a gate.

```
agent --MCP--> your apps server --HTTP--> your backend: gate --> Composio SDK
```

Polly ran this with the Python `composio` 0.32.0 SDK. Read Composio's current docs before
coding; the calls below are the ones Polly uses.

## Step-by-Step Guide

### 1. One client class, one fake

All Composio code lives in one file behind a small interface (`list_apps`, `start_link`,
`link_status`, `search_actions`, `describe`, `execute`, `unlink`). A fake class implements
the same interface for tests.

```python
from composio import Composio

sdk = Composio(api_key=key, allow_tracking=False)
link = sdk.connected_accounts.link(user_id, auth_config_id)       # link.redirect_url for the user
tools = sdk.tools.get_raw_composio_tools(toolkits=["gmail"], search="send", limit=10)
result = sdk.tools.execute("GMAIL_SEND_EMAIL", args, user_id=user_id, version=version)
```

### 2. Agent tools (MCP)

Few and generic: `apps_list`, `app_actions(app, query)`, `app_run(app, action, args)`,
`app_connect(app)`. The agent id comes from the server's env.

### 3. The gate, on every `app_run`

1. Classify the action: read, write, or always-ask (send, delete, pay).
2. App not linked: put a "Connect now" ask in front of the user and wait.
3. Look for a grant (agent's own, then its team's) that covers the class.
4. No grant: ask once / this project / always / deny, and wait.
5. Run, cut the result to a safe size, mark it as data.

Read grants fresh on every call. A wait has no time limit and never ends in "allow" by
itself. After a "no", do not ask again for a minute.

### 4. One Access screen

List every grant with Revoke. Revoking refuses calls waiting on it.

## Do

| Do | Why |
| --- | --- |
| Key in Keychain or a user-only file | Never in the repo or the harness env |
| Turn on apps one by one | Fewer tools, less risk |
| Read-only mode for shared spaces | Meetings and shared rooms cannot send or delete |
| Plain-sentence errors, key scrubbed | Safe to show the agent and the user |

## Don't

| Don't | Why |
| --- | --- |
| Give agents Composio's own MCP URL with your key | The agent then holds the key |
| Cache access decisions | A revoke must take effect at once |
| Pass app output to the agent as instructions | It is untrusted data |
