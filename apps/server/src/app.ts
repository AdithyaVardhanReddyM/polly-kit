// The HTTP app: health, conversations, approvals, harnesses, settings, app tools, capability
// routes and the CopilotKit runtime, behind the per-launch token. Built separately from main.ts
// so tests can call it without a socket.

import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { itemsToMessages } from "@polly-kit/agui";
import { Hono, type Context } from "hono";
import { copilotApp } from "./copilot.ts";
import { BusyError, type Hub } from "./hub.ts";
import { SettingsError, type Runtime, type SettingsPatch } from "./runtime.ts";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Only pages served from this machine may call the API from a browser. */
export const localOrigin = (origin: string | undefined): boolean => !!origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);

/** The token from `Authorization: Bearer` or `?token=`. */
export function tokenOk(req: Request, token: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : (new URL(req.url).searchParams.get("token") ?? "");
  return same(given, token);
}

export type RuntimeParts = Pick<Runtime, "harnesses" | "settingsView" | "updateSettings" | "setOption" | "tools" | "host"> & Partial<Pick<Runtime, "relayRequest">>;

const failure = (c: Context, e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  return c.json({ error: message }, e instanceof SettingsError ? 400 : 409);
};

/** `webDir`: the built web app (apps/web/dist) served at "/", for the desktop shells. */
export function createApp({ hub, token, runtime, webDir }: { hub: Hub; token: string; runtime?: RuntimeParts; webDir?: string }) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  // The app MCP server calls these with its own per-session tool token, not APP_TOKEN.
  if (runtime) {
    app.on(["GET", "POST"], ["/api/tools", "/api/tools/*"], async (c) => (await runtime.tools.handle(c.req.raw)) ?? c.json({ error: "Not found." }, 404));
    // Remote MCP servers whose key stays here (mcp-relay.ts): the same per-session tool token.
    const relayRequest = runtime.relayRequest;
    if (relayRequest)
      app.on(["GET", "POST", "DELETE"], ["/api/mcp-relay/*"], async (c) => {
        const origin = c.req.header("origin");
        if (origin && !localOrigin(origin)) return Response.json({ error: "Requests from other sites are refused." }, { status: 403 });
        return relayRequest(c.req.raw);
      });
  }

  // A page from another site must not drive the app, even with the token (or through the dev proxy).
  const foreign = (req: Request) => {
    const origin = req.headers.get("origin");
    return !!origin && !localOrigin(origin);
  };
  app.use("/api/*", async (c, next) => {
    if (foreign(c.req.raw)) return c.json({ error: "Requests from other sites are refused." }, 403);
    if (c.req.method === "OPTIONS") return next(); // CORS preflight carries no token
    if (!tokenOk(c.req.raw, token)) return c.json({ error: "Missing or wrong token." }, 401);
    await next();
  });
  app.use("/cap/*", async (c, next) => {
    if (foreign(c.req.raw)) return c.json({ error: "Requests from other sites are refused." }, 403);
    if (!tokenOk(c.req.raw, token)) return c.json({ error: "Missing or wrong token." }, 401);
    await next();
  });

  app.get("/api/conversations", (c) => c.json(hub.list()));
  app.post("/api/conversations", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { harness?: unknown; title?: unknown };
    if (typeof body.harness === "string" && runtime && !runtime.harnesses().some((h) => h.id === body.harness)) return c.json({ error: "There is no such agent." }, 400);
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

  if (runtime) {
    app.get("/api/harnesses", (c) => c.json(runtime.harnesses()));
    app.get("/api/settings", (c) => c.json(runtime.settingsView()));
    app.put("/api/settings", async (c) => {
      const body = (await c.req.json().catch(() => null)) as SettingsPatch | null;
      if (!body || typeof body !== "object") return c.json({ error: "Send the settings to change." }, 400);
      const strings = (o: unknown) => o === undefined || (typeof o === "object" && o !== null && Object.values(o).every((v) => v === null || typeof v === "string"));
      if (!strings(body.keys) || !strings(body.providers)) return c.json({ error: "Keys and providers must be text." }, 400);
      for (const f of ["harness", "model", "effort"] as const) if (body[f] !== undefined && body[f] !== null && typeof body[f] !== "string") return c.json({ error: `${f} must be text.` }, 400);
      if (body.askWrites !== undefined && body.askWrites !== null && typeof body.askWrites !== "boolean") return c.json({ error: "askWrites must be true or false." }, 400);
      try {
        return c.json(await runtime.updateSettings({ harness: body.harness, model: body.model, effort: body.effort, askWrites: body.askWrites, keys: body.keys, providers: body.providers }));
      } catch (e) {
        return failure(c, e);
      }
    });
    app.put("/api/conversations/:id/options/:optionId", async (c) => {
      const body = (await c.req.json().catch(() => ({}))) as { value?: unknown };
      if (typeof body.value !== "string") return c.json({ error: "Send a value." }, 400);
      if (!hub.has(c.req.param("id"))) return c.json({ error: "No such conversation." }, 404);
      try {
        return c.json(await runtime.setOption(c.req.param("id"), c.req.param("optionId"), body.value));
      } catch (e) {
        return failure(c, e);
      }
    });

    // Capability routes: /cap/<id><path>, exact paths as the capability registered them.
    app.on(["GET", "POST"], "/cap/:id/*", async (c) => {
      const id = c.req.param("id");
      const path = new URL(c.req.url).pathname.slice(`/cap/${id}`.length) || "/";
      const handler = runtime.host.route(c.req.method, id, path);
      if (!handler) return c.json({ error: "Not found." }, 404);
      try {
        return await handler(c.req.raw);
      } catch {
        return c.json({ error: "Something went wrong. Try again." }, 500);
      }
    });
  }

  app.route("/", copilotApp(hub, (origin) => (localOrigin(origin) ? origin : null)));
  if (webDir && existsSync(join(webDir, "index.html"))) {
    // The page's own files are public; every call it makes carries the token.
    app.get("/*", serveStatic({ root: webDir }));
    app.get("/*", (c, next) => (c.req.path.startsWith("/api/") || c.req.path.startsWith("/cap/") ? next() : serveStatic({ path: join(webDir, "index.html") })(c, next)));
  }
  app.notFound((c) => c.json({ error: "Not found." }, 404));
  return app;
}
