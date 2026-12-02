// The app server's HTTP API and its `/api/events` WebSocket (docs/contracts.md).

import { DevError } from "../run.ts";

export type Server = { url: string; token: string };

/** One API call; non-2xx answers become words. */
export async function api<T = unknown>(s: Server, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${s.url}${path}`, {
      method,
      headers: { authorization: `Bearer ${s.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new DevError(`${method} ${path}: the server did not answer (${e instanceof Error ? e.message : String(e)}).`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  if (!res.ok) {
    const words = (json as { error?: unknown } | null)?.error;
    throw new DevError(`${method} ${path}: the server answered ${res.status}${typeof words === "string" ? `: ${words}` : text ? `: ${text.slice(0, 300)}` : ""}.`);
  }
  return json as T;
}

export type WsEvent = { type: string; conversationId?: string; [k: string]: unknown };

/** One WebSocket to `/api/events`, shared by every listener; reconnects on the next ensure(). */
export class EventStream {
  private ws: WebSocket | null = null;
  private url: string | null = null;
  private listeners = new Set<(e: WsEvent) => void>();

  async ensure(s: Server): Promise<void> {
    const url = `${s.url.replace(/^http/, "ws")}/api/events?token=${encodeURIComponent(s.token)}`;
    if (this.ws && this.url === url && this.ws.readyState === WebSocket.OPEN) return;
    this.close();
    const ws = new WebSocket(url);
    this.ws = ws;
    this.url = url;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new DevError("The /api/events WebSocket did not open in 5 s.")), 5000);
      ws.addEventListener("open", () => (clearTimeout(timer), resolve()), { once: true });
      ws.addEventListener("error", () => (clearTimeout(timer), reject(new DevError("The /api/events WebSocket failed to open (token refused or server down)."))), { once: true });
    });
    ws.addEventListener("message", (m) => {
      let e: WsEvent;
      try {
        e = JSON.parse(typeof m.data === "string" ? m.data : String(m.data)) as WsEvent;
      } catch {
        return;
      }
      for (const l of [...this.listeners]) l(e);
    });
  }

  listen(fn: (e: WsEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close(): void {
    try {
      this.ws?.close();
    } catch {
      // already closed
    }
    this.ws = null;
    this.url = null;
  }
}
