---
inclusion: always
---

<!-- onboarding: fill me -->

# Tech stack, commands and hard rules

The stack below is the template's and is already true. Onboarding (#onboard) fills in the app's own parts (marked _fill_) and removes the marker line above.

## Stack

| Part | Tech |
| --- | --- |
| Runtime | Node 22.22+, ESM, TypeScript 7.0.2 run directly (`tsx` 4.23.15 for server and tools, Vite for the web). pnpm 12 workspace, package scope `@polly-kit/*`, imports with `.ts` extensions, no build step for packages |
| `apps/web` | Vite 8.4.1 + React 19.3.1, CopilotKit headless (`@copilotkit/react-core` 1.91.0, `/v2` hooks, no `react-ui`, no CopilotKit CSS), `@ag-ui/client` / `@ag-ui/core` 1.0.5. Design tokens in `apps/web/src/theme/tokens.css` |
| `apps/server` | Node on 127.0.0.1 with a per-launch secret, hono 4.13.23 + `@hono/node-server` 2.1.11, ws 8.23.1, self-hosted `@copilotkit/runtime` 1.91.0 |
| `packages/acp` | ACP client on `@agentclientprotocol/sdk` 2.12.0 (builder API, protocol v1): harness table, `harnessEnv()`, session, turn, approvals, fake agent, wire tap, probe |
| `packages/agui` | Pure ACP update to AG-UI event mapping |
| `packages/app-tools` | `defineTool`, the gate, a stdio MCP server per session (`@modelcontextprotocol/server` 2.4.0) |
| `packages/capability-kit` | `CapabilityManifest`, registry, provider and stand-in choice, secrets list |
| `capabilities/*` | Adapter + stand-in + real providers; provider SDKs load on demand |
| `shells/desktop` | Tauri v2, server as a sidecar |
| `shells/macos` | SwiftUI + WKWebView, XcodeGen `project.yml` |
| `tools/dev-mcp` | Dev-only stdio MCP server `app-dev` (#dev-mcp), `playwright-core` 1.65.2 |
| Tests | vitest 5.1.2, zod 4.6.7 |
| _App parts_ | _fill: anything the app adds (a database, a library, a hosted service)_ |

Versions are pinned exactly. The shared list lives in `docs/contracts.md`.

## Commands (from the repo root)

- `pnpm install` once.
- `pnpm dev`: server and web together. The server prints `APP_SERVER_READY port=<n>`.
- `pnpm test`: every vitest suite (`vitest.setup.ts` sets `APP_STANDINS=all`).
- `pnpm typecheck`: `tsc --noEmit` in each package.
- One package: `pnpm --filter <pkg> test`, `pnpm --filter <pkg> typecheck`, or `pnpm vitest --run <folder>`.
- _fill: the app's own commands, if any._

## How the pieces connect

- The page renders and asks; the server holds every key; the harness CLI is the only agent. The app never calls a model API for agent work.
- Page to server: AG-UI over HTTP (SSE) through the self-hosted CopilotKit runtime, plus `/api/*` and the `/api/events` WebSocket, all behind the per-launch secret (`APP_TOKEN`).
- Server to agent: ACP over stdio to the harness the user picked (#harnesses). The app's own tools reach the agent as a stdio MCP server passed in `session/new` (#app-tools).
- Capabilities (`app.config.ts` `capabilities`) plug in adapters, tools, routes and UI. Each has a stand-in that needs no key.

## Hard rules

1. No real API call, phone call, sandbox, browser session or paid request in tests, scenarios or setup. Stand-ins are on by default (`APP_STANDINS`).
2. No secret in the repo or in a harness's environment. Keys live in env or the 0600 settings file; `harnessEnv()` strips the app's and every capability's secrets.
3. Identity comes from the tool server's environment, never from tool arguments.
4. Agent-written HTML renders only in a sandboxed iframe with no network.
5. UI uses only the CSS variables in `tokens.css`; no status dots or pulse animations; status in words, only when wrong (#web-ui).
6. A provider SDK is imported only in its own file, `capabilities/<id>/src/<provider>.ts`.
7. Before writing against a library or service, read its current docs; pin the exact version.
8. _fill: the app's own rules._
