// Conversations, their items and their live events, in memory (the runtime saves each change to
// disk through onChanged and restores them on boot, see conversations.ts). A turn's events come from an
// EventSource: the ACP session in the app (acp-source.ts), a scripted source in some tests. The
// hub folds every event into the store (upsert by id) and fans it out to the conversation's
// subscribers (the AG-UI agent) and to everyone on /api/events.

import { randomUUID } from "node:crypto";
import type { Approval, Conversation, Item, SessionEvent } from "@polly-kit/agui";

/** What runs a turn. `prompt` resolves when the turn is over, with its stop reason if known. */
export interface EventSource {
  prompt(conversationId: string, text: string, emit: (e: SessionEvent) => void): Promise<string | void>;
  cancel(conversationId: string): void;
  /** Answers a waiting approval; false when there is none with this id. */
  answer(approvalId: string, decision: string): boolean;
  /** The conversation was deleted: stop what runs for it. */
  remove?(conversationId: string): void;
}

type Listener = (e: SessionEvent) => void;
export type AnyListener = (conversationId: string, e: SessionEvent) => void;

interface Entry {
  conversation: Conversation;
  items: Item[];
  listeners: Set<Listener>;
  busy: boolean;
  /** A turn is open: its turn.end has not gone out yet. */
  open: boolean;
}

export class BusyError extends Error {
  constructor() {
    super("The agent is still working on the last message.");
  }
}

export class Hub {
  private readonly conversations = new Map<string, Entry>();
  private readonly everyone = new Set<AnyListener>();
  private readonly removed = new Set<(id: string) => void>();
  private readonly changed = new Set<(id: string) => void>();
  private source: EventSource;

  constructor(
    source: EventSource,
    /** The harness a new conversation gets; read at creation time. */
    private readonly harness: string | (() => string) = "fake",
  ) {
    this.source = source;
  }

  /** For wiring: a source that needs the hub is made after it. */
  setSource(source: EventSource): void {
    this.source = source;
  }

  list(): Conversation[] {
    return [...this.conversations.values()].map((e) => e.conversation).sort((a, b) => b.createdAt - a.createdAt);
  }

  create(opts: { id?: string; title?: string; harness?: string } = {}): Conversation {
    const conversation: Conversation = {
      id: opts.id ?? randomUUID(),
      title: opts.title?.trim() || "New chat",
      harness: opts.harness ?? (typeof this.harness === "function" ? this.harness() : this.harness),
      state: "idle",
      options: [],
      createdAt: Date.now(),
    };
    this.conversations.set(conversation.id, { conversation, items: [], listeners: new Set(), busy: false, open: false });
    this.touch(conversation.id);
    return conversation;
  }

  /** Puts back a conversation saved before a restart (not running, nothing waiting). */
  restore(conversation: Conversation, items: Item[]): void {
    if (this.conversations.has(conversation.id)) return;
    this.conversations.set(conversation.id, { conversation, items, listeners: new Set(), busy: false, open: false });
  }

  /** Called after any change to a conversation (to save it). */
  onChanged(fn: (id: string) => void): () => void {
    this.changed.add(fn);
    return () => this.changed.delete(fn);
  }

  private touch(id: string): void {
    for (const fn of [...this.changed]) {
      try {
        fn(id);
      } catch {
        // saving must not break the conversation
      }
    }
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
    // Close an open run first, so its subscribers (the AG-UI run) end instead of waiting forever.
    if (e.open) this.emit(id, { type: "turn.end", stopReason: "cancelled" });
    this.source.remove?.(id);
    this.conversations.delete(id);
    for (const fn of [...this.removed]) {
      try {
        fn(id);
      } catch {
        // a capability's cleanup must not break the delete
      }
    }
    return true;
  }

  onRemoved(fn: (id: string) => void): () => void {
    this.removed.add(fn);
    return () => this.removed.delete(fn);
  }

  approvals(): Approval[] {
    const out: Approval[] = [];
    for (const e of this.conversations.values()) for (const i of e.items) if (i.type === "approval" && i.status === "waiting") out.push(i);
    return out;
  }

  approval(id: string): Approval | undefined {
    return this.approvals().find((a) => a.id === id);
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

  /** Every event of every conversation (the /api/events socket). */
  subscribeAll(fn: AnyListener): () => void {
    this.everyone.add(fn);
    return () => this.everyone.delete(fn);
  }

  busy(id: string): boolean {
    return !!this.conversations.get(id)?.busy;
  }

  cancel(id: string): void {
    if (this.conversations.get(id)?.busy) this.source.cancel(id);
  }

  /** Folds one event into a conversation and fans it out. A second turn.end for one turn is dropped. */
  emit(id: string, ev: SessionEvent): void {
    const e = this.conversations.get(id);
    if (!e) return;
    if (ev.type === "turn.start") e.open = true;
    else if (ev.type === "turn.end") {
      if (!e.open) return;
      e.open = false;
    }
    this.fold(e, ev);
    this.touch(id);
    for (const fn of [...e.listeners]) fn(ev);
    for (const fn of [...this.everyone]) {
      try {
        fn(id, ev);
      } catch {
        // a broken subscriber is dropped by its owner
      }
    }
  }

  /**
   * Starts a turn with the user's text and resolves when it ends. One turn per conversation at
   * a time. `messageId` keeps the id the client gave the message, so its snapshot matches.
   */
  async send(id: string, text: string, messageId?: string): Promise<void> {
    const e = this.conversations.get(id) ?? this.entry(this.create({ id }));
    if (e.busy) throw new BusyError();
    e.busy = true;
    if (e.conversation.title === "New chat") e.conversation.title = text.trim().split("\n")[0]!.slice(0, 60);
    const emit = (ev: SessionEvent) => this.emit(id, ev);
    emit({ type: "turn.start" });
    emit({ type: "item", item: { type: "message", id: messageId ?? randomUUID(), role: "user", text, streaming: false, at: Date.now() } });
    let stopReason = "end_turn";
    try {
      stopReason = (await this.source.prompt(id, text, emit)) || stopReason;
    } catch (err) {
      emit({ type: "state", state: "stuck", error: err instanceof Error ? err.message : String(err) });
    } finally {
      e.busy = false;
      emit({ type: "turn.end", stopReason });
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
        // Asks still waiting keep the conversation on "needs you" whatever the agent says.
        c.state = ev.state === "working" && this.approvalsWaiting(e) ? "needs_you" : ev.state;
        if (ev.error) c.error = ev.error;
        break;
      case "options":
        c.options = ev.options;
        break;
      case "item": {
        const at = e.items.findIndex((i) => i.id === ev.item.id);
        if (at >= 0) e.items[at] = ev.item;
        else e.items.push(ev.item);
        if (ev.item.type === "approval" && e.open) c.state = this.approvalsWaiting(e) ? "needs_you" : "working";
        break;
      }
    }
  }

  private approvalsWaiting(e: Entry): boolean {
    return e.items.some((i) => i.type === "approval" && i.status === "waiting");
  }
}
