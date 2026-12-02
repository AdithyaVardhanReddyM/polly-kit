# @polly-kit/app-tools

App actions for the agent, behind one gate, offered to the harness through a small stdio MCP server.

- `defineTool`, `ToolRegistry`: tools by name (`ToolDef` from `@polly-kit/capability-kit`).
- `Gate.run(name, input, { conversationId, signal, approve })`: `read` runs; `write` runs unless `askWrites`; `ask` asks on every call and waits with no timeout. An abort ends the wait as not allowed. A "no" is answered for 60 s without asking again (same tool and conversation). Text is clipped to 20,000 characters; tools with `external` set are wrapped with `asData`. Errors come back as one plain sentence with key-shaped values hidden.
- `createToolRoutes(registry, gate, auth)`: framework-free `(req: Request) => Promise<Response>` handlers (`list`, `call`, `poll`, `handle`, plus `cancel(conversationId)`). `auth(req)` returns `{ conversationId, approve }` for a valid session tool token, else `null`.
- `appMcpServerEntry({ url, token, conversationId })`: the ACP `session/new` stdio entry. Runs `src/mcp-server.ts` through `node --import <tsx loader>`, no build needed.
- `sampleTools`: `screen_state` (read) and `notes_add` (ask), in memory. Delete `src/samples.ts` and its export to remove them.

## HTTP contract used by the MCP server

All with `Authorization: Bearer <APP_TOOL_TOKEN>`.

| Method | Path | Answer |
| --- | --- | --- |
| GET | `/api/tools` | `[{ name, description, inputSchema }]` (JSON Schema of the input). Not yet in `docs/contracts.md`. |
| POST | `/api/tools/:name` | body `{ conversationId, input }` -> `{ text, data?, image?, isError? }`, or `{ pending: true, callId }` after 20 s |
| GET | `/api/tools/calls/:callId` | same answer; waits up to 20 s again |

The MCP server takes `conversationId` from `APP_CONVERSATION_ID` only and drops any `conversationId` or `agentId` in the agent's arguments. The server checks the body's `conversationId` against the token's conversation (403 on mismatch).

## Local addition to the contract

`ToolDef` has no way to say its output came from outside, so `AppTool = ToolDef & { external?: string }`; `external` is the `asData` source name.
