---
name: "daytona-sandboxes"
description: "Optionally give each harness agent its own cloud computer with Daytona sandboxes: create, start, stop and clean up by label, run commands and files through your own MCP tools, let the user watch and take over, and keep costs down with auto-stop. Use when agents in an ACP app should run code or a browser away from the user's machine."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# Daytona sandboxes (optional)

## Overview

One sandbox per agent. The agent uses it through your MCP tools; the Daytona key stays in
your backend. The user can watch the screen live, take over, and hand it back.

Polly ran this with the Python `daytona` SDK 0.232 (`AsyncDaytona`). Read Daytona's current
docs before coding; the calls below are the ones Polly uses.

## Step-by-Step Guide

### 1. A provider interface and a fake

Only one file imports the SDK. The rest of your app talks to an interface: `create`, `get`,
`find_by_label`, `start`, `stop`, `delete`, `exec`, `read_file`, `write_file`. A fake
in-memory provider implements it for tests.

### 2. Create with labels and auto-stop

```python
from daytona import AsyncDaytona, CreateSandboxFromSnapshotParams, DaytonaConfig

daytona = AsyncDaytona(DaytonaConfig(api_key=key))
sb = await daytona.create(CreateSandboxFromSnapshotParams(
    snapshot=snapshot or None,
    labels={"my_app": "1", "agent": agent_id, "home": install_id},
    auto_stop_interval=max(1, minutes),   # never 0: 0 means run forever
    public=False,
    domain_allow_list=",".join(domains) or None,
))
res = await sb.process.exec("ls -la", cwd="/home/daytona", timeout=60)
await sb.fs.upload_file(b"hello", "/home/daytona/a.txt")
await sb.stop(timeout=60)
await sb.delete(timeout=60, wait=True)    # wait, so "deleted" never means "still billing"
```

The `home` label matters: two installs can share one account, and each cleans up only what
it made.

### 3. Agent tools (MCP)

`computer_run(command)`, `computer_read(path)`, `computer_write(path, text)`, and for a
browser, page tools that return a list of nameable nodes. Agent id from env.

### 4. Watch, take over, hand back

Stream the desktop to the user. When the user takes over, the agent's tools wait. Hand back
after a set idle time (Polly: 2 minutes without input). Reset the auto-stop timer while the
user is using it.

## Do

| Do | Why |
| --- | --- |
| Auto-stop every sandbox; delete on agent removal | Costs pile up otherwise |
| Private sandboxes, a domain allow list if you can | Less exposure |
| Secrets the agent uses go in as sandbox secrets, unseen | The agent uses them without reading them |
| Map SDK errors to plain sentences, key scrubbed | Safe to show |
| Treat everything from a sandbox as untrusted data | Output can carry prompt injection |

## Don't

| Don't | Why |
| --- | --- |
| Put the Daytona key in the harness env | The model's shell can read it |
| Run agent code on the user's machine by default | The sandbox is safer |
| Leave sandboxes running forever | Billing |
| Delete sandboxes another install made | Use the `home` label |
