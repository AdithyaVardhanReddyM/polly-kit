import { randomUUID } from "node:crypto";
import type { AskCard } from "@polly-kit/capability-kit";
import type { Gate, GateResult } from "./gate.ts";
import type { ToolRegistry } from "./registry.ts";

/** Who is calling, worked out by the server from the request (the session tool token). */
export interface ToolCaller {
  conversationId: string;
  /** Shows the approval card in the conversation; resolves true only on allow. */
  approve(card: AskCard, signal: AbortSignal): Promise<boolean>;
}

/** Returns the caller for a valid session tool token, or null. */
export type ToolAuth = (req: Request) => ToolCaller | null | Promise<ToolCaller | null>;

export interface ToolRoutesOptions {
  /** How long one HTTP answer waits before it says `{ pending, callId }`. */
  pendingAfterMs?: number;
  /** How long a finished call waits to be polled before it is dropped. */
  keepDoneMs?: number;
}

export interface ToolRoutes {
  /** GET /api/tools */
  list(req: Request): Promise<Response>;
  /** POST /api/tools/:name (name is the last path segment) */
  call(req: Request): Promise<Response>;
  /** GET /api/tools/calls/:callId (callId is the last path segment) */
  poll(req: Request): Promise<Response>;
  /** Dispatches the three above by method and path; null when the path is not one of them. */
  handle(req: Request): Promise<Response | null>;
  /** Ends every running or waiting call of a conversation (its turn was cancelled). */
  cancel(conversationId: string): void;
}

interface Running {
  conversationId: string;
  controller: AbortController;
  done: Promise<GateResult>;
  result?: GateResult;
  dropTimer?: ReturnType<typeof setTimeout>;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const problem = (status: number, error: string) => json({ error }, status);

const lastSegment = (req: Request) => decodeURIComponent(new URL(req.url).pathname.replace(/\/+$/, "").split("/").pop() ?? "");

export function createToolRoutes(registry: ToolRegistry, gate: Gate, auth: ToolAuth, opts: ToolRoutesOptions = {}): ToolRoutes {
  const pendingAfter = opts.pendingAfterMs ?? 20_000;
  const keepDone = opts.keepDoneMs ?? 10 * 60_000;
  const calls = new Map<string, Running>();

  /** Waits for the call up to `pendingAfter`; answers the result or `{ pending, callId }`. */
  async function answer(callId: string, run: Running): Promise<Response> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), pendingAfter)));
    const out = await Promise.race([run.done, late]);
    clearTimeout(timer);
    if (out === "late") return json({ pending: true, callId });
    calls.delete(callId);
    if (run.dropTimer) clearTimeout(run.dropTimer);
    return json(out);
  }

  async function caller(req: Request): Promise<ToolCaller | null> {
    try {
      return await auth(req);
    } catch {
      return null;
    }
  }

  const routes: ToolRoutes = {
    async list(req) {
      if (!(await caller(req))) return problem(401, "Not signed in.");
      return json(registry.describe());
    },

    async call(req) {
      const who = await caller(req);
      if (!who) return problem(401, "Not signed in.");
      const name = lastSegment(req);
      let body: { conversationId?: unknown; input?: unknown };
      try {
        body = (await req.json()) as typeof body;
      } catch {
        return problem(400, "The body must be JSON.");
      }
      if (body.conversationId !== undefined && body.conversationId !== who.conversationId) {
        return problem(403, "This token belongs to another conversation.");
      }
      const controller = new AbortController();
      const callId = randomUUID();
      const run: Running = { conversationId: who.conversationId, controller, done: Promise.resolve({ text: "" }) };
      run.done = gate
        .run(name, body.input ?? {}, { conversationId: who.conversationId, signal: controller.signal, approve: who.approve })
        .then((r) => {
          run.result = r;
          // shortcut: a finished call nobody polls is dropped after keepDoneMs; a persistent store is overkill for one process.
          run.dropTimer = setTimeout(() => calls.delete(callId), keepDone);
          run.dropTimer.unref?.();
          return r;
        });
      calls.set(callId, run);
      return answer(callId, run);
    },

    async poll(req) {
      const who = await caller(req);
      if (!who) return problem(401, "Not signed in.");
      const callId = lastSegment(req);
      const run = calls.get(callId);
      if (!run || run.conversationId !== who.conversationId) return problem(404, "There is no such call.");
      return answer(callId, run);
    },

    async handle(req) {
      const path = new URL(req.url).pathname.replace(/\/+$/, "");
      if (req.method === "GET" && path.endsWith("/api/tools")) return routes.list(req);
      if (req.method === "GET" && /\/api\/tools\/calls\/[^/]+$/.test(path)) return routes.poll(req);
      if (req.method === "POST" && /\/api\/tools\/[^/]+$/.test(path)) return routes.call(req);
      return null;
    },

    cancel(conversationId) {
      for (const run of calls.values()) if (run.conversationId === conversationId) run.controller.abort();
    },
  };
  return routes;
}
