// agent_send, agent_events, agent_cancel, approvals_list, approval_answer, acp_log, harness_check.
// Talks to the server app-dev started (stack.server()), never to another.

import type { Approval, Conversation, Item } from "@polly-kit/acp";
import { z } from "zod";
import type { Context } from "../context.ts";
import { DevError } from "../run.ts";
import type { Stack } from "../stack/stack.ts";
import { defineTool, type ToolSpec } from "../tools.ts";
import { acpLog } from "./acp-log.ts";
import { api, EventStream, type Server } from "./client.ts";
import { Folder, foldItems, type Turn } from "./fold.ts";

const DEFAULT_WAIT_MS = 60_000;
const CANCEL_WAIT_MS = 10_000;

export function agentTools(ctx: Context, stack: Stack): ToolSpec[] {
  const stream = new EventStream();
  /** The turn followed per conversation, until it ends. */
  const active = new Map<string, Folder>();
  ctx.onShutdown(() => stream.close());

  async function connect(): Promise<Server> {
    const s = stack.server();
    await stream.ensure(s);
    return s;
  }

  function follow(conversationId: string): Folder {
    const folder = new Folder(conversationId);
    active.set(conversationId, folder);
    const off = stream.listen((e) => {
      folder.push(e);
      if (folder.done) {
        off();
        if (active.get(conversationId) === folder) active.delete(conversationId);
      }
    });
    return folder;
  }

  /** Resolves at turn end, at a waiting approval (when asked), or after `ms`. */
  function wait(folder: Folder, ms: number, stopOnApproval = true): Promise<Turn> {
    const ready = () => folder.done || (stopOnApproval && folder.waiting);
    if (ready()) return Promise.resolve(folder.result());
    return new Promise((resolve) => {
      const timer = setTimeout(() => (off(), resolve(folder.result(true))), ms);
      const off = stream.listen(() => {
        if (!ready()) return;
        clearTimeout(timer);
        off();
        resolve(folder.result());
      });
    });
  }

  const hint = (t: Turn) => ({
    ...t,
    ...(!t.ended && t.approvals.some((a) => a.status === "waiting") ? { waitingOn: "approval", next: "approval_answer({ id, decision }) answers it and waits for the turn" } : {}),
    ...(t.ended === "timeout" ? { next: "still running: agent_events to read it, agent_cancel to stop it" } : {}),
  });

  return [
    defineTool(
      "agent_send",
      "Send a message to the app's agent (a new conversation on the fake agent unless conversationId is given); waits for the turn to end or ask, then returns its messages, steps, approvals and stop reason.",
      {
        text: z.string().min(1),
        conversationId: z.string().optional(),
        harness: z.string().optional().describe("For a new conversation. Default fake."),
        timeoutMs: z.number().int().min(100).max(600_000).optional().describe(`Default ${DEFAULT_WAIT_MS}.`),
      },
      async ({ text, conversationId, harness, timeoutMs }) => {
        const s = await connect();
        const id = conversationId ?? (await api<Conversation>(s, "POST", "/api/conversations", { harness: harness ?? "fake" })).id;
        const folder = follow(id);
        await api(s, "POST", `/api/conversations/${encodeURIComponent(id)}/messages`, { text });
        return { ok: true, ...hint(await wait(folder, timeoutMs ?? DEFAULT_WAIT_MS)) };
      },
    ),
    defineTool(
      "agent_events",
      "A conversation as it stands: state, messages, steps and approvals (from the server's saved items); `since` keeps only items at or after that epoch ms.",
      { conversationId: z.string(), since: z.number().optional() },
      async ({ conversationId, since }) => {
        const s = stack.server();
        const { conversation, items } = await api<{ conversation: Conversation; items: Item[] }>(s, "GET", `/api/conversations/${encodeURIComponent(conversationId)}`);
        const kept = since ? items.filter((i) => i.at >= since) : items;
        const followed = active.get(conversationId);
        return {
          ok: true,
          title: conversation.title,
          harness: conversation.harness,
          ...foldItems(conversationId, kept, { ended: followed ? false : true, stopReason: null, state: conversation.state, ...(conversation.error ? { error: conversation.error } : {}) }),
        };
      },
    ),
    defineTool("agent_cancel", "Cancel the conversation's turn; waits up to 10 s for it to stop.", { conversationId: z.string() }, async ({ conversationId }) => {
      const s = await connect();
      const folder = active.get(conversationId);
      await api(s, "POST", `/api/conversations/${encodeURIComponent(conversationId)}/cancel`);
      if (!folder) return { ok: true, conversationId, note: "cancel sent; app-dev was not following a turn on it" };
      return { ok: true, ...hint(await wait(folder, CANCEL_WAIT_MS, false)) };
    }),
    defineTool("approvals_list", "Asks waiting for an answer, across conversations.", {}, async () => {
      const list = await api<Approval[]>(stack.server(), "GET", "/api/approvals");
      return { ok: true, count: list.length, approvals: list.map((a) => ({ id: a.id, conversationId: a.conversationId, source: a.source, title: a.title, ...(a.detail ? { detail: a.detail.slice(0, 1000) } : {}), ...(a.card ? { card: a.card } : {}), options: a.options })) };
    }),
    defineTool(
      "approval_answer",
      "Answer one ask (allow, deny or an option id); when app-dev follows that turn it waits for the turn to end or ask again.",
      { id: z.string(), decision: z.string().min(1).describe('"allow", "deny" or an option id.'), timeoutMs: z.number().int().min(100).max(600_000).optional() },
      async ({ id, decision, timeoutMs }) => {
        const s = await connect();
        const waiting = await api<Approval[]>(s, "GET", "/api/approvals");
        const found = waiting.find((a) => a.id === id);
        if (!found) throw new DevError(`No waiting ask ${id}. Waiting: ${waiting.map((a) => `${a.id} (${a.title})`).join(", ") || "none"}.`);
        // Follow before answering, so the turn's end cannot slip past between the two calls.
        const folder = active.get(found.conversationId) ?? follow(found.conversationId);
        folder.push({ type: "approval", approval: found });
        await api(s, "POST", `/api/approvals/${encodeURIComponent(id)}`, { decision });
        folder.mark(id, decision === "deny" || /reject/.test(decision) ? "denied" : "allowed");
        return { ok: true, answered: id, decision, ...hint(await wait(folder, timeoutMs ?? DEFAULT_WAIT_MS)) };
      },
    ),
    defineTool(
      "acp_log",
      "Sum up the ACP wire tap for this run (<run>/acp, set as APP_ACP_TAP by stack_up): per harness process the methods, update kinds, tool names, errors and how it ended, plus the newest file's last lines.",
      { conversationId: z.string().optional(), last: z.number().int().min(1).max(500).optional().describe("Recent lines to show. Default 30.") },
      ({ conversationId, last }) => acpLog(ctx.run().acp, { ...(conversationId ? { conversationId } : {}), ...(last ? { last } : {}) }),
    ),
    defineTool(
      "harness_check",
      "The harnesses the server sees (GET /api/harnesses, or detected here when the server is down). probe: true also runs initialize + session/new on each named or installed one, with no prompt and no spend.",
      { harnesses: z.array(z.string()).optional(), probe: z.boolean().optional().describe("Default false.") },
      async ({ harnesses, probe }) => {
        const acp = await import("@polly-kit/acp");
        let list: Array<{ id: string; name: string; installed: boolean; isDefault: boolean; signIn?: string; install?: string }>;
        let from: string;
        try {
          list = await api(stack.server(), "GET", "/api/harnesses");
          from = "server";
        } catch {
          list = acp.detectHarnesses();
          from = "detected by app-dev (server not running)";
        }
        const picked = list.filter((h) => (harnesses?.length ? harnesses.includes(h.id) : h.installed));
        const unknown = (harnesses ?? []).filter((id) => !list.some((h) => h.id === id));
        const probes = probe ? await Promise.all(picked.map((h) => acp.probeHarness(h.id, { timeoutMs: 30_000 }))) : [];
        return {
          ok: true,
          from,
          harnesses: picked.map((h) => ({ id: h.id, name: h.name, installed: h.installed, isDefault: h.isDefault, ...(h.installed ? {} : { install: h.install }) })),
          ...(unknown.length ? { unknown } : {}),
          ...(probe ? { probes: probes.map((p) => ({ harness: p.harness, ok: p.ok, ms: p.ms, ...(p.error ? { error: p.error } : {}), ...(p.agentInfo ? { agent: p.agentInfo } : {}), ...(p.authMethods?.length ? { authMethods: p.authMethods } : {}), ...(p.options ? { options: p.options.map((o) => o.id) } : {}) })) } : {}),
        };
      },
    ),
  ];
}
