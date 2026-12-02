---
inclusion: fileMatch
fileMatchPattern: ["apps/server/**"]
---

# The server (`apps/server`)

Written from `.kiro/specs/starter-template/design.md` and `docs/contracts.md`, 2026-12-02. The HTTP table in `docs/contracts.md` is the contract; change it only with every caller in the same commit.

## What it is

- One Node process on `127.0.0.1`. It is the only process that holds keys. The page renders and asks; the harness is the agent.
- Start: `APP_PORT=0` picks a free port. When listening it prints exactly `APP_SERVER_READY port=<n>` on stdout; shells and app-dev wait for that line.
- Every route except `GET /api/health` needs `Authorization: Bearer <APP_TOKEN>` (or `?token=` for the WebSocket and the first page load). A missing `APP_TOKEN` gets a fresh random one per launch.
- `APP_DATA_DIR` overrides the data folder. Default: `<app-data>/<app name>/` (`~/Library/Application Support`, `%APPDATA%`, `$XDG_CONFIG_HOME` or `~/.config`).

## Parts

| File | Does |
| --- | --- |
| `src/main.ts` | hono app + `@hono/node-server`, ws upgrade for `/api/events`, auth, ready line |
| `src/copilot.ts` | self-hosted `@copilotkit/runtime` at `/api/copilotkit/*`, one `AcpAgent` (an AG-UI `AbstractAgent`) per conversation |
| `src/routes/` | conversations, messages, cancel, options, approvals, settings, harnesses, `POST /api/tools/:name`, capability routes under `/cap/<id>/*` |
| `src/settings-store.ts` | `settings.json` in the data folder, mode 0600, atomic write; env wins over the file |

## Rules

- Keys: read from env first, then the settings file. Never log a key, never send one to the page (`hasKey` and `source` only), never pass one to a harness except the chosen provider's sign-in key through `harnessEnv()` (#harnesses).
- The model's shell can reach localhost too. So the app tool server gets its own per-session secret (`APP_TOOL_TOKEN`), never `APP_TOKEN`, and the server checks it on `POST /api/tools/:name`.
- Long tool waits (an ask the user has not answered) answer `{ pending: true, callId }` after 20 s; the MCP server polls `GET /api/tools/calls/:callId`.
- `/api/events` fans out `SessionEvent & { conversationId }` and approval events. Drop a subscriber whose queue passes 2000 instead of blocking the others.
- Errors to the page are one sentence the user can act on ("Codex is not signed in. Run `codex login`."), never a stack.
- Kill every harness child on exit. A turn never outlives the server.
- Capability routes come from `manifest.routes(app, adapter)`; the server mounts them under `/cap/<id>/` and does not know their shape.

## Tests

- vitest against the fake agent (`fakeAgentCommand()`), a real child process, no network: `pnpm --filter @polly-kit/server test`.
- Check auth on every new route: no secret, a wrong one, the right one.
- End to end on stand-ins: `stack_up` then `agent_send` through app-dev (#dev-mcp).
