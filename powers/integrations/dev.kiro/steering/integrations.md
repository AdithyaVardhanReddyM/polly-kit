---
inclusion: fileMatch
fileMatchPattern: ["capabilities/integrations/**", "powers/integrations/**"]
---

# Rules for the integrations capability

1. **Unknown is ask.** An action `classify` cannot place is `ask`, never quiet. Send, delete and
   money words are `ask` every time, with only "Allow once" or "Deny"; no grant covers them.
2. **Grants are read fresh on every call** from `<dataDir>/integrations/grants.json`. Never cache
   them in memory: a revoke must count on the very next call.
3. **The key and the session MCP headers stay on the server.** Never give the agent Composio's MCP
   URL, never add a `harnessMcp` entry, never return `session.mcp` from a route or tool.
4. **SDK errors become plain sentences** (`IntegrationsError`). Never pass SDK error text on: it
   can carry request details.
5. **Results are data.** Every app result goes through `asData` with the 20 000 character clip.
6. **App and action come from tool input, the conversation id never does.** Use `ctx.conversationId`.
7. **The connect link must be `https://`** before it is shown in a card or opened.
8. **Tests run on the stand-in only** and fail when `COMPOSIO_API_KEY` is in env. Never put a
   real key in code, fixtures or docs.
9. **Recheck Composio's docs and the `@composio/core` version before changing `composio.ts`**,
   and update the table in the skill.
