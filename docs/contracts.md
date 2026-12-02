# Contracts between packages

Every package builds against these. Change them only with every user updated in the same commit.

## Runtime

- Node 22.22+, ESM, TypeScript run directly (`tsx` for the server and tools, Vite for the web). Workspace packages export `./src/index.ts`; no build step for packages.
- Package scope `@polly-kit/*`. Imports between files use `.ts` extensions.
- Pinned versions (exact): typescript 7.0.2, vitest 5.1.2, tsx 4.23.15, zod 4.6.7, vite 8.4.1, react 19.3.1, @vitejs/plugin-react 6.3.1, @agentclientprotocol/sdk 2.12.0, @ag-ui/core 1.0.5, @ag-ui/client 1.0.5, @copilotkit/react-core 1.91.0, @copilotkit/runtime 1.91.0, @modelcontextprotocol/server 2.4.0, @modelcontextprotocol/client 2.4.0, hono 4.13.23, @hono/node-server 2.1.11, ws 8.23.1, playwright-core 1.65.2.

## Packages

| Package | Exports |
| --- | --- |
| `@polly-kit/capability-kit` | `CapabilityManifest`, `ToolDef`, `Risk`, `RiskContext`, `ToolContext`, `AskCard`, `ProviderSpec`, `HarnessMcp` (with `secretHeaders` for relayed servers), `CapabilityServices`, `WaitingApproval`, `CapApi`, `defineApp`, `defineCapability`, `pickProvider`, `standinsForced`, `asData` |
| `@polly-kit/acp` | items (`packages/acp/src/items.ts`, also types-only at `@polly-kit/acp/items` for UI code), `HARNESSES`, `detectHarnesses()`, `defaultHarness()`, `harnessEnv()`, `AcpSession`, `fakeAgentCommand()`, `tapCommand()`, `probeHarness()` |
| `@polly-kit/agui` | `toAgUiEvents(event, state)` (SessionEvent -> AG-UI BaseEvent[]), `itemsToMessages(items)` (snapshot), `chatBlocks(messages)` |
| `@polly-kit/app-tools` | `ToolRegistry`, `Gate`, `appMcpServerEntry(session)` (the `session/new` MCP entry), `sampleTools` |
| `capabilities/<id>` (`@polly-kit/cap-<id>`) | default export: its `CapabilityManifest`; `./ui` export: `{ panel?, renderers?, settings? }` React modules |

## Capability server hooks

- `ToolDef.risk` is a `Risk` or `(input, { conversationId }) => Risk`.
- `routes(router, adapter, services)`: `services: CapabilityServices` = `{ sendToAgent(conversationId, text), status(conversationId), waiting(conversationId), answer(approvalId, decision, conversationId), cancel(conversationId), onConversationRemoved(cb) }`. `waiting` returns `WaitingApproval[]` (`id, source, title, card?, data?, options`) so a capability decides on card data, never on titles. `answer` acts only on a waiting approval of that conversation.

## Server HTTP API (`apps/server`, 127.0.0.1)

Auth: `Authorization: Bearer <APP_TOKEN>` or `?token=` (WS and first page load). In dev the Vite proxy adds no credentials; the Vite dev server puts the token in the page as `<meta name="app-token">` (dev only, never in a build) and the page sends it itself. A request whose `Origin` is not `http(s)://127.0.0.1|localhost` is refused (403). `/` serves the built web app (`APP_WEB_DIR`, default `apps/web/dist`) when it exists. Ready line on stdout: `APP_SERVER_READY port=<n>`. `APP_PORT=0` picks a free port. `APP_DATA_DIR` overrides the data folder (made user-only, 0700). Conversations are saved to `<data>/conversations/<id>.json` (0600, `{ version: 1, conversation, items, messages, session?: { harness, sessionId } }`, written at most every 400 ms while a turn streams) and restored on boot idle, with waiting asks dropped; the next turn of a restored chat uses ACP `session/load` when the harness offers `loadSession`, else starts fresh with a visible note step "The agent starts fresh". Deleting a conversation deletes its file. A turn's app tool asks end with the turn (answered cancelled), whatever ended it.

| Method | Path | Body / answer |
| --- | --- | --- |
| GET | `/api/health` | `{ ok: true }` (no token) |
| GET | `/api/harnesses` | `HarnessStatus[]` `{ id, name, installed, path?, command, install, signIn, keyEnv[], isDefault }` |
| GET | `/api/conversations` | `Conversation[]` |
| POST | `/api/conversations` | `{ harness?, title? }` -> `Conversation` |
| GET | `/api/conversations/:id` | `{ conversation, items: Item[] }` |
| DELETE | `/api/conversations/:id` | 204 |
| POST | `/api/conversations/:id/messages` | `{ text }` -> 202 |
| POST | `/api/conversations/:id/cancel` | 202 |
| PUT | `/api/conversations/:id/options/:optionId` | `{ value }` |
| GET | `/api/approvals` | `Approval[]` (waiting) |
| POST | `/api/approvals/:id` | `{ decision: "allow" \| "deny" \| <optionId> }` |
| GET | `/api/settings` | `{ harness, model, effort, askWrites, capabilities: [{ id, name, on, provider, providers:[{id,name,keys:[{name,hasKey,source}]}] }] }` |
| PUT | `/api/settings` | partial `{ harness?, model?, effort?, askWrites?: boolean, keys?: { NAME: value \| null }, providers?: { capId: providerId } }` (only key names a capability declares) -> the GET answer |
| GET | `/api/tools` | app MCP server -> server, session tool token: `[{ name, description, inputSchema }]` |
| GET, POST, DELETE | `/api/mcp-relay/:capability/:name` | harness -> server -> a remote MCP server whose key the server keeps (`HarnessMcp.secretHeaders`); header `Authorization: Bearer <session tool token>` (never `APP_TOKEN`); the upstream URL and secret headers come from the capability, never the request |
| POST | `/api/tools/:name` | app MCP server -> server; header `Authorization: Bearer <session tool token>`, body `{ conversationId?, input }`; long waits answer `{ pending: true, callId }` after 20 s, poll `GET /api/tools/calls/:callId` |
| ALL | `/api/copilotkit/*` | self-hosted CopilotKit runtime (AG-UI) |
| WS | `/api/events` | JSON `SessionEvent & { conversationId }` and `{ type: "approval", approval }` fan-out (drop a subscriber whose queue passes 2000) |
| * | `/cap/<id>/*` | capability routes |

`askWrites` (default false): when true, app tools with risk `write` ask the user too, not only `ask` ones. The gate fails closed: a risk other than exactly `read`, or `write` with `askWrites` off, asks. Fields left out of a PUT stay as they are; `null`, `""` or `false` clears one.

The harness process env never holds `APP_TOKEN`, `APP_*_KEY`, any `secrets` or provider `keys` name of any capability folder (listed in app.config.ts or not), other harnesses' provider keys, or any name ending in `_API_KEY`, `_KEY`, `_TOKEN`, `_SECRET`, `_SID` or `_PASSWORD` (any case; `_PUBLIC_KEY` and `_PUBLISHABLE_KEY` are kept). The harness's own provider variables are kept as inherited unless a key is chosen for it, which then replaces them all.

## Web hook for app-dev

`window.__app` (dev builds only): `{ ready: boolean, state(): { route, conversationId, items: number, approvals: number, panel }, go(route) }`.

## Env names

`APP_TOKEN`, `APP_PORT`, `APP_DATA_DIR`, `APP_WORKDIR` (agent working folder, default `<data>-workspace`, next to the data folder and never inside it), `APP_WEB_DIR`, `APP_STANDINS` (`all` or comma list), `APP_ALLOW_REAL`, `APP_DEFAULT_HARNESS`, `APP_ACP_TAP` (folder), `APP_DEV_STANDINS_ONLY`. Capability keys keep their provider's own names (`DAYTONA_API_KEY`, ...).

## Design tokens (`apps/web/src/theme/tokens.css`)

Capability UI uses only these CSS variables, never literal colours:
`--pk-font` (Urbanist, system sans fallback), `--pk-bg`, `--pk-surface`, `--pk-surface-2`, `--pk-border`, `--pk-text`, `--pk-text-muted`, `--pk-accent` (soft violet), `--pk-accent-soft`, `--pk-green-soft`, `--pk-yellow-soft`, `--pk-blue-soft`, `--pk-danger`, `--pk-danger-soft`, `--pk-radius` (12px), `--pk-radius-sm` (8px), `--pk-shadow`.
Light theme only. No status dots, no pulsing; status appears in words, and only when something is wrong.

## Capability UI export (`capabilities/<id>/ui/index.ts`)

```ts
export const ui = {
  panel?: React.ComponentType<{ conversationId: string; api: CapApi }>,   // side panel tab
  renderers?: Record<string, React.ComponentType<{ step: Step; api: CapApi }>>,          // keyed by tool name, e.g. "app_place_call"
  cards?: Record<string, React.ComponentType<{ approval: Approval; answer(d: "allow" | "deny"): void; api: CapApi }>>, // keyed by Approval.card
  settings?: React.ComponentType<{ api: CapApi }>,
};
// CapApi (from @polly-kit/capability-kit) = { base: string /* "/cap/<id>" */, fetch(path, init?), ws(path), saveKeys?(keys: Record<string, string | null>) }
// saveKeys is given in Settings only; it PUTs /api/settings { keys }.
// Step and Approval: `import type { Step, Approval } from "@polly-kit/acp/items"`.
```
