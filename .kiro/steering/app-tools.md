---
inclusion: fileMatch
fileMatchPattern: ["packages/app-tools/**", "capabilities/*/src/tools.ts", "capabilities/*/capability.ts"]
---

# App tools and the gate (`packages/app-tools`)

Written from `.kiro/specs/starter-template/design.md` and the `agent-tools-mcp` skill in `powers/acp-app-kit`, 2026-12-02.

Every ACP harness takes MCP servers in `session/new`. That is the one portable way to give any harness the app's tools.

```
harness --stdio--> app MCP server (no logic) --HTTP 127.0.0.1, per-session secret--> server --gate--> tool.run
```

## Defining a tool

```ts
defineTool({
  name: "notes_add",
  description: "Add a note to the open conversation.",
  input: z.object({ text: z.string() }),
  risk: "ask",          // "read" | "write" | "ask"
  run: async (input, ctx) => ({ ok: true }),
});
```

- Name: `<area>_<verb>`, lower snake case. The description says what it does and when to use it, in one or two sentences.
- `input` is a zod 4 schema; the server validates before `run`. Return plain JSON data; errors are words.
- `ctx` carries the conversation id and an `ask(card)` for capability approval cards. Identity comes from `ctx`, which the server fills from the session's env (`APP_CONVERSATION_ID`), never from `input`.

## The gate

| Risk | Runs |
| --- | --- |
| `read` | at once |
| `write` | at once, unless the user turned on "ask for writes" |
| `ask` | posts an approval card and waits (no timeout); after a no, 60 s of quiet for the same tool |

Capabilities use the same gate: phone `place_call` is `ask`, browser clicks on password fields or danger words are `ask`, integrations classify each action.

Because the gate already asked, the harness's own permission prompt for `app/*` tools is auto-answered `allow_once`. This is the only auto-allow in the app.

## The MCP server (`mcp-server.ts`)

- `@modelcontextprotocol/server` 2.4.0, stdio. Stdout is the MCP channel; log to stderr.
- Per session the server adds `appMcpServerEntry(session)`: `{ name: "app", command: node, args: [mcp-server.js], env: { APP_TOOL_URL, APP_TOOL_TOKEN, APP_CONVERSATION_ID } }`.
- It holds no logic: list tools from the server, forward each call to `POST /api/tools/<name>`. A long wait answers `{ pending: true, callId }` after 20 s; poll `GET /api/tools/calls/:callId`.
- `APP_TOOL_TOKEN` is per session, never the server's `APP_TOKEN`: the model's shell can reach localhost.

## Rules

- One server name (`app`) per session; give each session only the tools it needs.
- Never put a key, a provider URL or a provider's MCP headers in a tool result. A capability that wraps a provider's MCP (integrations) exposes the app's own tools behind the gate instead.
- Drop `conversationId`, `agentId` and similar from `input` if a model sends them.

## Tests

- An MCP client over stdio against the server on the fake agent: list, call, ask then allow, ask then deny, cancel while waiting. `pnpm --filter @polly-kit/app-tools test`.
- `sampleTools` (`samples.ts`) gives one tool per risk for tests and scenarios.
