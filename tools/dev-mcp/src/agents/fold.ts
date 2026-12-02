// Folds a conversation's events (or its saved items) into one short turn: messages, steps,
// approvals and state. Pure; the tools feed it.

import type { Approval, ConversationState, Item, Message, Step } from "@polly-kit/acp";
import type { WsEvent } from "./client.ts";

const short = (s: string | undefined, n = 2000) => (s && s.length > n ? `…${s.slice(-n)}` : s);

export type Turn = {
  conversationId: string;
  /** false while running; true at turn.end; "timeout" when the wait ran out first. */
  ended: boolean | "timeout";
  stopReason: string | null;
  state: ConversationState | null;
  error?: string;
  reply: string | null;
  messages: Array<{ id: string; role: Message["role"]; text: string; streaming: boolean }>;
  steps: Array<{ id: string; kind: Step["kind"]; tool?: string; title: string; status: Step["status"]; output?: string; detail?: string }>;
  approvals: Array<{ id: string; title: string; status: Approval["status"]; source: Approval["source"]; card?: string; options: Approval["options"] }>;
};

export class Folder {
  readonly items = new Map<string, Item>();
  state: ConversationState | null = null;
  error: string | undefined;
  stopReason: string | null = null;
  done = false;
  /** Asks answered here; a late "waiting" copy of one must not undo the answer. */
  private readonly answered = new Map<string, Approval["status"]>();

  constructor(readonly conversationId: string) {}

  /** Stores an item, keeping a local answer over a stale waiting copy. */
  private put(item: Item): void {
    const mine = item.type === "approval" && item.status === "waiting" ? this.answered.get(item.id) : undefined;
    this.items.set(item.id, mine && item.type === "approval" ? { ...item, status: mine } : item);
  }

  /** Takes one /api/events event; true when it belonged to this conversation. */
  push(e: WsEvent): boolean {
    if (e.type === "approval") {
      const a = e.approval as Approval | undefined;
      if (!a || a.conversationId !== this.conversationId) return false;
      this.put(a);
      return true;
    }
    if (e.conversationId !== this.conversationId) return false;
    if (e.type === "item") {
      this.put(e.item as Item);
    } else if (e.type === "state") {
      this.state = e.state as ConversationState;
      this.error = typeof e.error === "string" ? e.error : undefined;
    } else if (e.type === "turn.end") {
      this.done = true;
      this.stopReason = String(e.stopReason ?? "");
    } else if (e.type === "turn.start") {
      this.done = false;
      this.stopReason = null;
    }
    return true;
  }

  /** An approval answered here, before the server's update arrives. */
  mark(id: string, status: Approval["status"]): void {
    this.answered.set(id, status);
    const a = this.items.get(id);
    if (a?.type === "approval") this.items.set(id, { ...a, status });
  }

  get waiting(): boolean {
    return [...this.items.values()].some((i) => i.type === "approval" && i.status === "waiting");
  }

  result(timedOut = false): Turn {
    return foldItems(this.conversationId, [...this.items.values()], {
      ended: this.done ? true : timedOut ? "timeout" : false,
      stopReason: this.stopReason,
      state: this.state,
      ...(this.error ? { error: this.error } : {}),
    });
  }
}

export function foldItems(conversationId: string, items: Item[], status: Pick<Turn, "ended" | "stopReason" | "state" | "error">): Turn {
  const messages: Turn["messages"] = [];
  const steps: Turn["steps"] = [];
  const approvals: Turn["approvals"] = [];
  for (const i of items) {
    if (i.type === "message") messages.push({ id: i.id, role: i.role, text: short(i.text)!, streaming: i.streaming });
    else if (i.type === "step")
      steps.push({
        id: i.id,
        kind: i.kind,
        ...(i.tool ? { tool: i.tool } : {}),
        title: i.title,
        status: i.status,
        ...(i.output ? { output: short(i.output, 1000) } : {}),
        ...(i.detail ? { detail: short(i.detail, 500) } : {}),
      });
    else approvals.push({ id: i.id, title: i.title, status: i.status, source: i.source, ...(i.card ? { card: i.card } : {}), options: i.options });
  }
  const reply = [...messages].reverse().find((m) => m.role === "agent")?.text ?? null;
  return { conversationId, ...status, reply, messages, steps, approvals };
}
