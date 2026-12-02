import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { appMcpServerEntry, createSampleTools, createToolRoutes, Gate, ToolRegistry } from "../src/index.ts";

const TOKEN = "test-tool-token";
const { tools, state } = createSampleTools();
const registry = new ToolRegistry(tools);
const asked: string[] = [];
let http: Server;
let client: Client;

const routes = createToolRoutes(
  registry,
  new Gate(registry),
  (req) =>
    req.headers.get("authorization") === `Bearer ${TOKEN}`
      ? {
          conversationId: "conv-1",
          // Auto-approve, slower than pendingAfterMs so the pending/poll path runs.
          approve: async (card) => {
            asked.push(card.title);
            await new Promise((r) => setTimeout(r, 150));
            return true;
          },
        }
      : null,
  { pendingAfterMs: 40 },
);

beforeAll(async () => {
  http = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const request = new Request(`http://127.0.0.1${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.method === "GET" ? undefined : Buffer.concat(chunks),
    });
    const out = (await routes.handle(request)) ?? new Response("not found", { status: 404 });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const port = (http.address() as AddressInfo).port;

  const entry = appMcpServerEntry({ url: `http://127.0.0.1:${port}`, token: TOKEN, conversationId: "conv-1" });
  expect(entry.command).toBe(process.execPath);
  const env = Object.fromEntries(entry.env.map((e) => [e.name, e.value]));
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, env: { PATH: process.env.PATH ?? "", ...env }, stderr: "inherit" }));
}, 30_000);

afterAll(async () => {
  await client?.close();
  await new Promise((r) => http?.close(r));
});

describe("app MCP server over stdio", () => {
  it("lists the app tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["notes_add", "screen_state"]);
  });

  it("calls screen_state with the conversation from env, not from args", async () => {
    const r = await client.callTool({ name: "screen_state", arguments: {} });
    const first = r.content[0] as { type: string; text: string };
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(first.text)).toMatchObject({ conversationId: "conv-1" });
  });

  it("calls notes_add through the approval and the pending poll", async () => {
    const r = await client.callTool({ name: "notes_add", arguments: { text: "buy milk" } });
    expect(r.isError).toBeFalsy();
    expect((r.content[0] as { text: string }).text).toMatch(/Added the note/);
    expect(asked).toEqual(["Allow notes_add?"]);
    expect(state.notes.map((n) => n.text)).toEqual(["buy milk"]);
  });
});
