// WebSockets on the server's HTTP server: /api/events (every conversation's events, for shells
// and pages that are not in a run) and /cap/<id><path> (capability sockets). The token is
// checked before the upgrade.

import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { CapabilitySocket } from "@polly-kit/capability-kit";
import { WebSocketServer, type WebSocket } from "ws";
import { localOrigin, tokenOk } from "./app.ts";
import type { CapabilityHost } from "./capabilities.ts";
import type { Hub } from "./hub.ts";

/** A subscriber whose unsent messages pass this is dropped. */
export const MAX_QUEUE = 2000;

function asRequest(req: IncomingMessage): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  return new Request(`http://127.0.0.1${req.url ?? "/"}`, { headers });
}

function refuse(socket: Duplex, status: number, text: string): void {
  socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** Sends JSON to one socket, counting what the socket has not sent yet. */
export function queued(ws: WebSocket, max = MAX_QUEUE) {
  let pending = 0;
  return (data: unknown): void => {
    if (ws.readyState !== ws.OPEN) return;
    if (pending >= max) {
      ws.terminate();
      return;
    }
    pending += 1;
    ws.send(JSON.stringify(data), () => {
      pending -= 1;
    });
  };
}

export function capabilitySocket(ws: WebSocket): CapabilitySocket {
  return {
    send: (data) => {
      if (ws.readyState === ws.OPEN) ws.send(data);
    },
    close: (code, reason) => ws.close(code, reason),
    onMessage: (cb) => void ws.on("message", (data, binary) => cb(binary ? new Uint8Array(data as Buffer) : (data as Buffer).toString("utf8"))),
    onClose: (cb) => void ws.on("close", cb),
  };
}

export function attachSockets(server: Server, { hub, host, token }: { hub: Hub; host: CapabilityHost; token: string }): () => void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const request = asRequest(req);
    const path = new URL(request.url).pathname;
    const origin = request.headers.get("origin");
    if (origin && !localOrigin(origin)) return refuse(socket, 403, "Forbidden");
    if (!tokenOk(request, token)) return refuse(socket, 401, "Unauthorized");
    if (path === "/api/events") {
      return wss.handleUpgrade(req, socket, head, (ws) => {
        const send = queued(ws);
        const off = hub.subscribeAll((conversationId, e) => {
          send({ ...e, conversationId });
          if (e.type === "item" && e.item.type === "approval") send({ type: "approval", approval: e.item });
        });
        ws.on("close", off);
        ws.on("error", off);
      });
    }
    const m = /^\/cap\/([a-z][a-z0-9-]*)(\/.*)$/.exec(path);
    const handler = m ? host.socket(m[1]!, m[2]!) : null;
    if (!handler) return refuse(socket, 404, "Not Found");
    wss.handleUpgrade(req, socket, head, (ws) => {
      try {
        handler(capabilitySocket(ws), request);
      } catch {
        ws.close(1011, "error");
      }
    });
  };

  server.on("upgrade", onUpgrade);
  return () => {
    server.off("upgrade", onUpgrade);
    for (const c of wss.clients) c.terminate();
    wss.close();
  };
}
