---
inclusion: auto
name: dev-mcp
description: Run, drive, screenshot and check the app from a coding agent with the app-dev MCP server - stack (server + web on stand-ins), page (open, click, type, read window.__app, screenshot), agent (send a message, read events, answer asks, read the ACP wire, check harnesses) and scenarios. Use when verifying UI or agent behaviour in the running app, or when editing tools/dev-mcp.
---

# app-dev (the dev tool server)

How to run the app, drive it and look at it from a coding agent, then fix what you find in the same turn. Written from `.kiro/specs/starter-template/design.md` and the tool definitions, 2026-12-02. The `defineTool` calls in `tools/dev-mcp/src/{stack,page,agents,scenario}/tools.ts` are the source of truth (each tool's own description is what the agent sees); if they differ from this page, update this page.

## What it is and is not

- A stdio MCP server in its own pnpm project, `tools/dev-mcp/` (Node, TypeScript via `tsx`, `@modelcontextprotocol/server` 2.4.0, `playwright-core`).
- For the agent building the app. The app's own agent tools (`packages/app-tools`) are a different server.
- Dev only: not in the app build, the desktop bundle or `dist`.
- It drives headless Chrome on the Vite dev server. It does **not** drive the Tauri window or the macOS WKWebView.
- The page owns its state and shows it through one hook, `window.__app`.

## Connect

| Where | How |
| --- | --- |
| Kiro in this repo | `.kiro/settings/mcp.json` lists `app-dev`: `pnpm --dir tools/dev-mcp start`, env `APP_REPO_ROOT=.` and `APP_DEV_STANDINS_ONLY=1` |
| Custom agents | each agent's own `mcpServers.app-dev` entry, with `APP_DEV_STANDINS_ONLY=1` |
| `pnpm` not found | the client's PATH may lack it; use the full path to pnpm as the command |

First time: `cd tools/dev-mcp && pnpm install`. Google Chrome must be installed (`channel: "chrome"`); nothing is downloaded at tool time.

Every tool returns short JSON. A failure is `{ ok: false, error: "<words>" }`, never a stack. Results are scrubbed (the server's secret, session secrets, key shapes, `Bearer` values, `?token=` and `key=` query params) and clipped to 20,000 characters.

## Tools

### stack

| Tool | Args | Does |
| --- | --- | --- |
| `stack_up` | `parts?` (`server`, `web`; default both), `standins?: { off?: string[] }`, `dataDir?`, `webPort?` | Starts the server (`APP_PORT=0`, fresh `APP_TOKEN`, `APP_DATA_DIR=<run>/data`, `APP_STANDINS=all`) and Vite; returns each address when ready. `.env` and the settings file are never read. With `APP_DEV_STANDINS_ONLY=1`, any `standins.off` is refused unless `APP_ALLOW_REAL=1` |
| `stack_down` | none | Stops what app-dev started, and only that |
| `stack_status` | none | What runs, where, since when, which stand-ins are on |
| `logs` | `since?`, `level?`, `source?` | Last 200 scrubbed lines tagged `server`, `web`, `page:<id>`, `app-dev` |

### page

| Tool | Args | Does |
| --- | --- | --- |
| `page_open` | `route?`, `width?`, `height?`, `name?` | Opens the app in headless Chrome with the secret, waits for `window.__app.ready`; returns id, load time, console errors |
| `page_close` | `id` | Closes one page |
| `do` | `page?`, `steps` | Real input in order (1 to 100 steps): `{ click: selector }` or `{ click: { text } }`, `{ type: { selector, text } }`, `{ key: "Enter" }`, `{ wait: ms \| selector }`. Stops at the first failure and names it |
| `state` | `page?` | `window.__app.state()`: `route, conversationId, items, approvals, panel` |
| `screenshot` | `page?`, `name?`, `selector?` | PNG in the run folder; returns its path. Read the image before saying how it looks |

### agent

| Tool | Args | Does |
| --- | --- | --- |
| `agent_send` | `text`, `conversationId?`, `harness?` (default `fake`), `timeoutMs?` (default 60000, max 600000) | Sends a message, waits for the turn to end or an ask; returns items and stop reason. On timeout the turn keeps running: `agent_events` reads it, `agent_cancel` stops it |
| `agent_events` | `conversationId`, `since?` | The conversation's events (AG-UI and approvals) |
| `agent_cancel` | `conversationId` | Cancels the turn; waits up to 10 s for it to stop |
| `approvals_list` | none | Waiting asks |
| `approval_answer` | `id`, `decision` (`allow`, `deny` or an option id), `timeoutMs?` (default 60000) | Answers one ask, then waits for the turn to end or ask again |
| `acp_log` | `conversationId?`, `last?` | Summary of the wire tap for the run: methods, update kinds, tool names, errors |
| `harness_check` | `harnesses?` (default installed), `probe?` (default false) | The harnesses the server sees (or detected here when it is down). With `probe: true`, also initialize + `session/new` on each, no prompt, no spend |

### scenarios

| Tool | Args | Does |
| --- | --- | --- |
| `scenario_list` | `tags?` | Scenario files in `tools/dev-mcp/scenarios/` |
| `scenario_run` | `name` or `tags` (default all), `standins?`, `stopOnFail?` | Runs them on one stack; writes `report.json` and `junit.xml` in the run folder. `stopOnFail: true` skips the rest after the first failure. The same stand-in lock as `stack_up` applies |

## Run folder

`tools/dev-mcp/.runs/<yyyymmdd-hhmmss>/` (git-ignored): `data/ shots/ logs/ acp/ scenarios/<time>/`. The newest 10 are kept.

## Check loops

- **UI change:** `stack_up` -> `page_open` -> `do` -> `screenshot` -> read it -> fix -> repeat. `stack_down` at the end.
- **Agent behaviour:** `stack_up({ parts: ["server"] })` -> `agent_send` on `fake` -> `agent_events` -> `acp_log` when something is off. Most bugs are visible on the wire: a missing update kind, an ask nobody answered, a step never closed.
- **Regression:** add a scenario, `scenario_run` it, keep it.

## What it cannot test

The desktop window, the macOS shell, real providers (stand-ins only unless the owner unlocks them), and real harness turns unless the owner asks.
