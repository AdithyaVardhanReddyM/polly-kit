// The app's stdio MCP server, one per harness session. It holds no logic: it lists the app's
// tools from the server and forwards each call there. Stdout is the MCP channel only.
//
// Env: APP_TOOL_URL (server base URL), APP_TOOL_TOKEN (session tool token), APP_CONVERSATION_ID.
import { fromJsonSchema, McpServer, type CallToolResult, type JsonSchemaType } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import type { ToolListing } from "./registry.ts";

// Anything printed by accident must not corrupt the MCP stream.
console.log = console.error;
console.info = console.error;

const base = (process.env.APP_TOOL_URL ?? "").replace(/\/+$/, "");
const token = process.env.APP_TOOL_TOKEN ?? "";
const conversationId = process.env.APP_CONVERSATION_ID ?? "";

if (!base || !token || !conversationId) {
  process.stderr.write("app tools: APP_TOOL_URL, APP_TOOL_TOKEN and APP_CONVERSATION_ID must be set\n");
  process.exit(1);
}

const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };

/** Ids come from this process's env, never from the agent's arguments. */
const STRIPPED = new Set(["conversationId", "agentId", "conversation_id", "agent_id"]);

type Answer = { pending: true; callId: string } | { text: string; data?: unknown; image?: { mime: string; base64: string }; isError?: boolean };

async function listTools(): Promise<ToolListing[]> {
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${base}/api/tools`, { headers });
      if (!res.ok) throw new Error(`the app answered ${res.status}`);
      return (await res.json()) as ToolListing[];
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  throw last;
}

async function forward(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<CallToolResult> {
  const input = Object.fromEntries(Object.entries(args ?? {}).filter(([k]) => !STRIPPED.has(k)));
  try {
    let res = await fetch(`${base}/api/tools/${encodeURIComponent(name)}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ conversationId, input }),
      signal,
    });
    let out = (await res.json()) as Answer & { error?: string };
    // Long waits (an approval card) answer pending; keep polling until the result arrives.
    while (res.ok && "pending" in out && out.pending) {
      res = await fetch(`${base}/api/tools/calls/${encodeURIComponent(out.callId)}`, { headers, signal });
      out = (await res.json()) as Answer & { error?: string };
    }
    if (!res.ok) return { content: [{ type: "text", text: out.error ?? `The app answered ${res.status}.` }], isError: true };
    if ("pending" in out) return { content: [{ type: "text", text: "The app gave no result." }], isError: true };
    const content: CallToolResult["content"] = [{ type: "text", text: out.text }];
    if (out.image) content.push({ type: "image", data: out.image.base64, mimeType: out.image.mime });
    return { content, ...(out.isError ? { isError: true } : {}) };
  } catch {
    const text = signal.aborted ? `${name} was cancelled.` : "The app did not answer. Is it still running?";
    return { content: [{ type: "text", text }], isError: true };
  }
}

const tools = await listTools().catch((err: unknown) => {
  process.stderr.write(`app tools: could not list tools: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});

serveStdio(() => {
  const server = new McpServer({ name: "app", version: "0.1.0" }, { capabilities: { tools: {} } });
  for (const t of tools) {
    server.registerTool(
      t.name,
      { description: t.description, inputSchema: fromJsonSchema<Record<string, unknown>>(t.inputSchema as JsonSchemaType) },
      (args, ctx) => forward(t.name, args, ctx.mcpReq.signal),
    );
  }
  return server;
});
