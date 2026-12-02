// A small stand-in for apps/server, for app-dev's tests: the parts of docs/contracts.md app-dev
// calls (health, harnesses, conversations, messages, cancel, approvals, /api/events, the ready
// line, a tap file in APP_ACP_TAP). It acts like the fake agent:
//   write <path>       one harness ask; allow -> "Wrote <path>."
//   apptool <name> ..  the app's gate ask; allowed -> "<name> said: Added the note."
//   slow               runs until cancelled
//   tour ...           one harness ask (Write NOTES.md); the reply says whether it was allowed
//   anything else      "Echo: <text>"
// Run: node --import tsx test/standin-server.ts (env APP_TOKEN, APP_PORT, APP_ACP_TAP).

import { appendFileSync, mkdirSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";

type Item = Record<string, unknown> & { id: string; type: string; at: number };
type Conv = { id: string; title: string; harness: string; state: string; options: []; createdAt: number; items: Item[]; cancel?: () => void };

const token = process.env.APP_TOKEN ?? "";
const tapDir = process.env.APP_ACP_TAP;
const convs = new Map<string, Conv>();
const asks = new Map<string, { item: Item; resolve: (allow: boolean) => void }>();
const sockets = new Set<WebSocket>();
let n = 0;

const send = (e: unknown) => {
  const text = JSON.stringify(e);
  for (const s of sockets) s.send(text);
};

function tap(c: Conv, dir: string, msg: unknown) {
  if (!tapDir) return;
  mkdirSync(tapDir, { recursive: true });
  appendFileSync(join(tapDir, `${c.id}-fake-1.jsonl`), `${JSON.stringify({ t: Date.now() / 1000, dir, msg })}\n`);
}

function upsert(c: Conv, item: Item) {
  const i = c.items.findIndex((x) => x.id === item.id);
  if (i >= 0) c.items[i] = item;
  else c.items.push(item);
  if (item.type === "approval") send({ type: "approval", approval: item });
  else send({ type: "item", item, conversationId: c.id });
}

function state(c: Conv, s: string) {
  c.state = s;
  send({ type: "state", state: s, conversationId: c.id });
}

function say(c: Conv, text: string) {
  upsert(c, { type: "message", id: `m${++n}`, role: "agent", text, streaming: false, at: Date.now() });
  tap(c, "out", { jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
}

function ask(c: Conv, title: string, source: "harness" | "app"): Promise<boolean> {
  const item: Item = { type: "approval", id: `apr-${++n}`, conversationId: c.id, source, title, options: [{ id: "allow", label: "Allow", kind: "allow_once" }, { id: "reject", label: "Reject", kind: "reject_once" }], status: "waiting", at: Date.now() };
  upsert(c, item);
  state(c, "needs_you");
  return new Promise((resolve) => asks.set(item.id, { item, resolve }));
}

async function turn(c: Conv, text: string) {
  send({ type: "turn.start", conversationId: c.id });
  state(c, "working");
  tap(c, "in", { jsonrpc: "2.0", id: n, method: "session/prompt", params: { prompt: [{ type: "text", text }] } });
  const [word, ...rest] = text.trim().split(/\s+/);
  let stopReason = "end_turn";
  const key = (word ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (key === "tour") {
    const ok = await ask(c, "Write NOTES.md", "harness");
    state(c, "working");
    say(c, ok ? "Done. Wrote `NOTES.md`, 4 lines, after you allowed it." : "Done. Skipped `NOTES.md`: you said no.");
  } else if (word === "write") {
    const path = rest[0] ?? "notes.md";
    const ok = await ask(c, `Write ${path}`, "harness");
    state(c, "working");
    say(c, ok ? `Wrote ${path}.` : `Did not write ${path}.`);
  } else if (word === "apptool") {
    const name = rest[0] ?? "";
    // The real server answers the harness's own ask for app tools; only the gate asks.
    const gate = await ask(c, `Allow ${name}?`, "app");
    state(c, "working");
    say(c, gate ? `${name} said: Added the note. There are 1 notes now.` : `${name} failed: the user said no`);
  } else if (word === "slow") {
    await new Promise<void>((resolve) => (c.cancel = resolve));
    stopReason = "cancelled";
  } else say(c, `Echo: ${text}`);
  state(c, "idle");
  tap(c, "out", { jsonrpc: "2.0", id: n, result: { stopReason } });
  send({ type: "turn.end", stopReason, conversationId: c.id });
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const ch of req) chunks.push(ch as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function json(res: ServerResponse, status: number, value?: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(value === undefined ? "" : JSON.stringify(value));
}

const authed = (req: IncomingMessage) => {
  const url = new URL(req.url ?? "/", "http://x");
  return req.headers.authorization === `Bearer ${token}` || url.searchParams.get("token") === token;
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;
  if (p === "/api/health") return json(res, 200, { ok: true });
  if (!authed(req)) return json(res, 401, { error: "Missing or wrong token." });
  const m = req.method;
  if (m === "GET" && p === "/api/harnesses")
    return json(res, 200, [{ id: "fake", name: "Fake agent", installed: true, command: ["node"], install: "", signIn: "", keyEnv: [], isDefault: process.env.APP_DEFAULT_HARNESS === "fake" }]);
  if (m === "POST" && p === "/api/conversations") {
    const b = await body(req);
    const c: Conv = { id: `c${++n}`, title: "New chat", harness: String(b.harness ?? "fake"), state: "idle", options: [], createdAt: Date.now(), items: [] };
    convs.set(c.id, c);
    const { items: _i, cancel: _c, ...view } = c;
    return json(res, 201, view);
  }
  if (m === "GET" && p === "/api/approvals") return json(res, 200, [...asks.values()].map((a) => a.item));
  const ap = /^\/api\/approvals\/([^/]+)$/.exec(p);
  if (m === "POST" && ap) {
    const a = asks.get(ap[1]!);
    if (!a) return json(res, 404, { error: "No such ask." });
    const { decision } = await body(req);
    asks.delete(ap[1]!);
    const allow = decision === "allow";
    const c = convs.get(String(a.item.conversationId))!;
    upsert(c, { ...a.item, status: allow ? "allowed" : "denied" });
    a.resolve(allow);
    return json(res, 200, { ok: true });
  }
  const cm = /^\/api\/conversations\/([^/]+)(\/messages|\/cancel)?$/.exec(p);
  const c = cm ? convs.get(cm[1]!) : undefined;
  if (cm && !c) return json(res, 404, { error: "No such conversation." });
  if (c && m === "GET" && !cm![2]) {
    const { items, cancel: _c, ...view } = c;
    return json(res, 200, { conversation: view, items });
  }
  if (c && m === "POST" && cm![2] === "/messages") {
    const { text } = await body(req);
    upsert(c, { type: "message", id: `m${++n}`, role: "user", text: String(text), streaming: false, at: Date.now() });
    void turn(c, String(text));
    return json(res, 202);
  }
  if (c && m === "POST" && cm![2] === "/cancel") {
    c.cancel?.();
    c.cancel = undefined;
    return json(res, 202);
  }
  return json(res, 404, { error: "not found" });
});

const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  if (new URL(req.url ?? "/", "http://x").pathname !== "/api/events" || !authed(req)) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
  });
});

server.listen(Number(process.env.APP_PORT ?? 0), "127.0.0.1", () => {
  console.log(`APP_SERVER_READY port=${(server.address() as AddressInfo).port}`);
  console.log(`stand-ins: ${process.env.APP_STANDINS} harness: ${process.env.APP_DEFAULT_HARNESS}`);
});
const stop = () => process.exit(0);
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
