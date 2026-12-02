// Conversations, their items and their live events, in memory. A turn's events come from an
// EventSource: the ACP session in the app, a scripted source in dev and tests. The hub folds
// every event into the store (upsert by id) and fans it out to subscribers (the AG-UI agent).

import { randomUUID } from "node:crypto";
import type { Approval, Conversation, Item, SessionEvent } from "@polly-kit/agui";

/** What runs a turn. `prompt` resolves when the turn is over. */
export interface EventSource {
  prompt(conversationId: string, text: string, emit: (e: SessionEvent) => void): Promise<void>;
  cancel(conversationId: string): void;
  /** Answers a waiting approval; false when there is none with this id. */
  answer(approvalId: string, decision: string): boolean;
}

type Listener = (e: SessionEvent) => void;

interface Entry {
  conversation: Conversation;
  items: Item[];
  listeners: Set<Listener>;
  busy: boolean;
}

export class BusyError extends Error {
  constructor() {
    super("The agent is still working on the last message.");
  }
}

export class Hub {
  private readonly conversations = new Map<string, Entry>();

  constructor(
    private readonly source: EventSource,
    private readonly harness = "fake",
  ) {}

  list(): Conversation[] {
    return [...this.conversations.values()].map((e) => e.conversation).sort((a, b) => b.createdAt - a.createdAt);
  }

  create(opts: { id?: string; title?: string; harness?: string } = {}): Conversation {
    const conversation: Conversation = {
      id: opts.id ?? randomUUID(),
      title: opts.title?.trim() || "New chat",
      harness: opts.harness ?? this.harness,
      state: "idle",
      options: [],
      createdAt: Date.now(),
    };
    this.conversations.set(conversation.id, { conversation, items: [], listeners: new Set(), busy: false });
    return conversation;
  }

  get(id: string): { conversation: Conversation; items: Item[] } | null {
    const e = this.conversations.get(id);
    return e ? { conversation: e.conversation, items: e.items } : null;
  }

  has(id: string): boolean {
    return this.conversations.has(id);
  }

  hasItem(conversationId: string, itemId: string): boolean {
    return !!this.conversations.get(conversationId)?.items.some((i) => i.id === itemId);
  }

  delete(id: string): boolean {
    const e = this.conversations.get(id);
    if (!e) return false;
    if (e.busy) this.source.cancel(id);
    return this.conversations.delete(id);
  }

  approvals(): Approval[] {
    const out: Approval[] = [];
    for (const e of this.conversations.values()) for (const i of e.items) if (i.type === "approval" && i.status === "waiting") out.push(i);
    return out;
  }

  answer(approvalId: string, decision: string): boolean {
    return this.source.answer(approvalId, decision);
  }

  subscribe(id: string, fn: Listener): () => void {
    const e = this.conversations.get(id);
    if (!e) return () => {};
    e.listeners.add(fn);
    return () => e.listeners.delete(fn);
  }

  busy(id: string): boolean {
    return !!this.conversations.get(id)?.busy;
  }

  cancel(id: string): void {
    if (this.conversations.get(id)?.busy) this.source.cancel(id);
  }

  /**
   * Starts a turn with the user's text and resolves when it ends. One turn per conversation at
   * a time. `messageId` keeps the id the client gave the message, so its snapshot matches.
   */
  async send(id: string, text: string, messageId?: string): Promise<void> {
    const e = this.conversations.get(id) ?? this.entry(this.create({ id }));
    if (e.busy) throw new BusyError();
    e.busy = true;
    let ended = false;
    const emit = (ev: SessionEvent) => {
      if (ended) return;
      if (ev.type === "turn.end") ended = true;
      this.fold(e, ev);
      for (const fn of [...e.listeners]) fn(ev);
    };
    if (e.conversation.title === "New chat") e.conversation.title = text.trim().split("\n")[0]!.slice(0, 60);
    emit({ type: "turn.start" });
    emit({ type: "item", item: { type: "message", id: messageId ?? randomUUID(), role: "user", text, streaming: false, at: Date.now() } });
    try {
      await this.source.prompt(id, text, emit);
    } catch (err) {
      emit({ type: "state", state: "stuck", error: err instanceof Error ? err.message : String(err) });
    } finally {
      emit({ type: "turn.end", stopReason: "end_turn" });
      e.busy = false;
    }
  }

  private entry(c: Conversation): Entry {
    return this.conversations.get(c.id)!;
  }

  private fold(e: Entry, ev: SessionEvent): void {
    const c = e.conversation;
    switch (ev.type) {
      case "turn.start":
        c.state = "working";
        delete c.error;
        break;
      case "turn.end":
        if (c.state !== "stuck") c.state = "idle";
        break;
      case "state":
        c.state = ev.state;
        if (ev.error) c.error = ev.error;
        break;
      case "options":
        c.options = ev.options;
        break;
      case "item": {
        const at = e.items.findIndex((i) => i.id === ev.item.id);
        if (at >= 0) e.items[at] = ev.item;
        else e.items.push(ev.item);
        if (ev.item.type === "approval") c.state = this.approvalsWaiting(e) ? "needs_you" : "working";
        break;
      }
    }
  }

  private approvalsWaiting(e: Entry): boolean {
    return e.items.some((i) => i.type === "approval" && i.status === "waiting");
  }
}
