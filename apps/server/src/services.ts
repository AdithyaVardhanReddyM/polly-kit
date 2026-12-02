// What capabilities get from the server about conversations (CapabilityServices). Every id a
// page or a model sends is checked here before anything acts on it.

import type { CapabilityServices } from "@polly-kit/capability-kit";
import { BusyError, type Hub } from "./hub.ts";

const STATE_WORDS: Record<string, string> = { idle: "idle", working: "working", needs_you: "waiting for the user", stuck: "stopped with an error" };
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);

export function createServices(hub: Hub): CapabilityServices {
  const need = (id: string) => {
    if (!hub.has(id)) throw new Error("There is no such conversation.");
  };
  return {
    async sendToAgent(conversationId, text) {
      need(conversationId);
      if (hub.busy(conversationId)) throw new BusyError();
      void hub.send(conversationId, text).catch(() => {});
    },
    async status(conversationId) {
      const found = hub.get(conversationId);
      if (!found) return "There is no such conversation.";
      const { conversation: c, items } = found;
      const lines = [`State: ${STATE_WORDS[c.state] ?? c.state}${c.error ? ` (${clip(c.error, 300)})` : ""}`];
      const step = [...items].reverse().find((i) => i.type === "step" && (i.status === "running" || i.status === "pending"));
      if (step && step.type === "step") lines.push(`Current step: ${clip(step.title, 200)}`);
      const reply = [...items].reverse().find((i) => i.type === "message" && i.role === "agent");
      if (reply && reply.type === "message") lines.push(`Last reply: ${clip(reply.text, 1200)}`);
      for (const a of hub.approvals().filter((x) => x.conversationId === conversationId)) {
        lines.push(`Waiting: ${a.id}: ${clip(a.title, 200)} (options: allow, deny${a.options.length > 2 ? `, ${a.options.map((o) => o.id).join(", ")}` : ""})`);
      }
      return lines.join("\n");
    },
    async waiting(conversationId) {
      return hub
        .approvals()
        .filter((a) => a.conversationId === conversationId && a.status === "waiting")
        .map((a) => ({
          id: a.id,
          source: a.source,
          title: a.title,
          ...(a.card ? { card: a.card } : {}),
          ...(a.data !== undefined ? { data: a.data } : {}),
          options: a.options.map((o) => o.id),
        }));
    },
    async answer(approvalId, decision, conversationId) {
      const a = hub.approval(approvalId);
      if (!a || a.conversationId !== conversationId) throw new Error("That question is not waiting in this conversation.");
      if (!hub.answer(approvalId, decision)) throw new Error("That question is no longer waiting.");
    },
    async cancel(conversationId) {
      need(conversationId);
      hub.cancel(conversationId);
    },
    onConversationRemoved: (cb) => hub.onRemoved(cb),
  };
}
