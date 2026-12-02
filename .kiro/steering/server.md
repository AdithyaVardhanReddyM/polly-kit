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
- `APP_DATA_DIR` overrides the data folder. Default: `<app-data>/<app name>/` (`~/Library/Application Support`, `%APPDATA%`, `$XDG_CONFIG_HOME` or `~/.config`). It is created with mode 0700.
- The agent's working folder (`APP_WORKDIR`) defaults to `<data>-workspace`, next to the data folder and never inside it, so the agent's shell can't read `settings.json`.
- `.env` at the repo root is loaded by `src/dotenv.ts` (shell variables win; empty example lines set nothing).

## Parts

| File | Does |
| --- | --- |
| `src/main.ts` | the process: `@hono/node-server` on 127.0.0.1, token, `.env`, ready line, serves `apps/web/dist` for `pnpm start` and the shells |
| `src/app.ts` | the HTTP app: health, conversations, cancel, options, approvals, harnesses, settings, `POST /api/tools/:name`, capability routes under `/cap/<id>/*`, the CopilotKit runtime |
| `src/runtime.ts` | wires the hub, the ACP source, app tools and their gate (`askWrites` from settings), capabilities, settings and saved conversations |
| `src/hub.ts` | conversations and their live events in memory; deleting a running one ends its run as cancelled |
| `src/acp-source.ts` | one ACP session per conversation; harness asks and app-tool asks; at turn end, waiting app-tool asks are cancelled |
| `src/conversations.ts` | each conversation saved to `<data>/conversations/<id>.json` (0600, atomic, debounced); restored idle on boot; `session/load` when the harness offers it, else a visible "starts fresh" note |
| `src/copilot.ts` | self-hosted `@copilotkit/runtime` at `/api/copilotkit/*`, one `AcpAgent` (an AG-UI `AbstractAgent`) per conversation |
| `src/settings.ts` | agent, model, effort, `askWrites`, saved keys and provider choices in `settings.json` (0600, atomic); env wins over the file |
| `src/capabilities.ts` | loads listed capabilities; `secrets()` covers every capability folder, listed or not, for `harnessEnv()` |
| `src/mcp-relay.ts` | `/api/mcp-relay/<capability>/<name>`: remote MCP servers whose key the server keeps (a `harnessMcp` entry with `secretHeaders`, e.g. Glen). Tool token only, fixed upstream from the manifest, https only, no redirects, allowlisted headers each way |
| `src/services.ts` | what capabilities get: `sendToAgent`, `status`, `waiting` (approvals as data: `card`, `data`), `answer`, `cancel`, `onConversationRemoved` |
| `src/sockets.ts`, `src/dotenv.ts`, `src/dev-events.ts` | WebSockets, `.env` loading, a scripted event source for tests |

## Rules

- Keys: read from env first, then the settings file. Never log a key, never send one to the page (`hasKey` and `source` only), never pass one to a harness except its own provider sign-in through `harnessEnv()` (#harnesses), which also strips anything shaped like a key or token.
- The gate fails closed: only `read` runs, and `write` runs only while `askWrites` is off; anything else asks.
- In dev the page gets the token from a `<meta name="app-token">` the Vite dev server injects; the proxy never adds it, so other local processes calling :5173 are not authorised.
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
