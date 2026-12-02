// The HTTP app: health, conversations, approvals and the CopilotKit runtime, behind the
// per-launch token. Built separately from main.ts so tests can call it without a socket.

import { timingSafeEqual } from "node:crypto";
import { itemsToMessages } from "@polly-kit/agui";
import { Hono } from "hono";
import { copilotApp } from "./copilot.ts";
import { BusyError, type Hub } from "./hub.ts";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Only pages served from this machine may call the API from a browser. */
export const localOrigin = (origin: string | undefined): boolean => !!origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);

export function createApp({ hub, token }: { hub: Hub; token: string }) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.use("/api/*", async (c, next) => {
    if (c.req.method === "OPTIONS") return next(); // CORS preflight carries no token
    const header = c.req.header("authorization") ?? "";
    const given = header.startsWith("Bearer ") ? header.slice(7) : (c.req.query("token") ?? "");
    if (!same(given, token)) return c.json({ error: "Missing or wrong token." }, 401);
    await next();
  });

  app.get("/api/conversations", (c) => c.json(hub.list()));
  app.post("/api/conversations", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { harness?: unknown; title?: unknown };
    const conversation = hub.create({
      ...(typeof body.title === "string" ? { title: body.title.slice(0, 200) } : {}),
      ...(typeof body.harness === "string" ? { harness: body.harness } : {}),
    });
    return c.json(conversation, 201);
  });
  app.get("/api/conversations/:id", (c) => {
    const found = hub.get(c.req.param("id"));
    if (!found) return c.json({ error: "No such conversation." }, 404);
    return c.json({ ...found, messages: itemsToMessages(found.items) });
  });
  app.delete("/api/conversations/:id", (c) => (hub.delete(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such conversation." }, 404)));
  app.post("/api/conversations/:id/messages", async (c) => {
    const id = c.req.param("id");
    if (!hub.has(id)) return c.json({ error: "No such conversation." }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { text?: unknown };
    if (typeof body.text !== "string" || !body.text.trim()) return c.json({ error: "Say something first." }, 400);
    if (hub.busy(id)) return c.json({ error: new BusyError().message }, 409);
    void hub.send(id, body.text).catch(() => {});
    return c.body(null, 202);
  });
  app.post("/api/conversations/:id/cancel", (c) => {
    hub.cancel(c.req.param("id"));
    return c.body(null, 202);
  });

  app.get("/api/approvals", (c) => c.json(hub.approvals()));
  app.post("/api/approvals/:id", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { decision?: unknown };
    if (typeof body.decision !== "string") return c.json({ error: "Send a decision." }, 400);
    return hub.answer(c.req.param("id"), body.decision) ? c.json({ ok: true }) : c.json({ error: "That question is no longer waiting." }, 404);
  });

  app.route("/", copilotApp(hub, (origin) => (localOrigin(origin) ? origin : null)));
  app.notFound((c) => c.json({ error: "Not found." }, 404));
  return app;
}
