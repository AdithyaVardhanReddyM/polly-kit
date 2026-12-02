// The real event source: one ConversationRunner (ACP session) per conversation, plus the asks
// that wait on the user, from the harness (session/request_permission) and from the app's own
// tool gate. The hub owns the conversation; this file owns the agent processes.

import { ConversationRunner, pickOption, RUN_TAG, type TurnSetup } from "@polly-kit/acp";
import type { AskCard } from "@polly-kit/capability-kit";
import type { Approval, ApprovalOption, SessionEvent } from "@polly-kit/agui";
import type { EventSource } from "./hub.ts";

/** Kinds of tool call that are never one of the app's own tools, whatever the title says. */
const NEVER = new Set(["execute", "edit", "delete", "move", "fetch", "switch_mode"]);
/**
 * How harnesses name a call of a tool on the MCP server named "app": `mcp__app__notes_add`,
 * `app: notes_add`, `@app/notes_add` or `app/notes_add`. The whole string must match.
 * shortcut: Kiro's exact form was not seen on a real prompt (no model spend); add its form here
 * if a Kiro ask for an app tool shows up as a plain card.
 */
const IDENTITY = /^(?:mcp__app__|app: ?|@app\/|app\/)([a-z][a-z0-9_]*)$/;

/** The app tool a harness ask or tool step is for, or null. */
export function appToolOf(title: string, kind: string | null | undefined, known: (name: string) => boolean): string | null {
  if (kind && NEVER.has(kind)) return null;
  const name = IDENTITY.exec(title.trim())?.[1];
  return name && known(name) ? name : null;
}

/** A tool call as its `tool_call` first showed it: title and kind. */
export interface SeenCall {
  title: string;
  kind: string | null;
}

/**
 * The app tool a harness permission ask is for, from structured identity only (an ask that
 * matches is answered by the app without the user, so a title the model can shape is not enough):
 * the harness's own `_meta` tool name when it gives one; otherwise a plain ("other") ask for a
 * tool call already seen whose first title was the app tool's MCP name.
 */
export function ownAppTool(data: { kind?: string | null; toolName?: string }, seen: SeenCall | undefined, known: (name: string) => boolean): string | null {
  if (data.toolName) return appToolOf(data.toolName, data.kind, known);
  const plain = (k: string | null | undefined) => k == null || k === "other";
  if (!plain(data.kind) || !seen || !plain(seen.kind)) return null;
  return appToolOf(seen.title, seen.kind, known);
}

const APP_OPTIONS: ApprovalOption[] = [
  { id: "allow", label: "Allow", kind: "allow_once" },
  { id: "deny", label: "Deny", kind: "reject_once" },
];

interface Waiting {
  approval: Approval;
  resolve(optionId: string | null): void;
}

export interface AcpSourceOptions {
  /** Where the hub takes events (folds and fans out). */
  emit(conversationId: string, e: SessionEvent): void;
  /** What a turn runs on, read at the start of each turn. */
  setup(conversationId: string): TurnSetup | Promise<TurnSetup>;
  cwd(conversationId: string): string;
  /** Whether `name` is a registered app tool. */
  isAppTool(name: string): boolean;
  /** Called on cancel and delete: ends the conversation's running app tool calls. */
  cancelTools(conversationId: string): void;
  /** Per-session overrides (tests). */
  session?: ConstructorParameters<typeof ConversationRunner>[0]["session"];
}

let appSeq = 0;

export class AcpSource implements EventSource {
  private readonly runners = new Map<string, ConversationRunner>();
  private readonly waiting = new Map<string, Waiting>();
  /** Harness asks answered by the app itself (its own tools): never shown. */
  private readonly hidden = new Set<string>();
  /** Conversations whose next "needs you" belongs to a hidden ask. */
  private readonly skipNeedsYou = new Set<string>();
  /** Tool steps that are app tool calls: step id -> "app_<name>". */
  private readonly appSteps = new Map<string, string>();
  /** The session's own stop reason per conversation, handed back to the hub. */
  private readonly lastStop = new Map<string, string>();
  /** Conversations whose running turn was cancelled. */
  private readonly cancelled = new Set<string>();
  /** Tool calls as first seen, per conversation: step id -> title and kind. */
  private readonly seenCalls = new Map<string, Map<string, SeenCall>>();
  /** The harness session each conversation last ran on (saved, to load again after a restart). */
  private readonly sessions = new Map<string, { harness: string; sessionId: string }>();
  /** Conversations restored from disk whose runner is not made yet. */
  private readonly restored = new Map<string, { harness?: string; sessionId?: string }>();

  constructor(private readonly opts: AcpSourceOptions) {}

  private runner(id: string): ConversationRunner {
    let r = this.runners.get(id);
    if (!r) {
      r = new ConversationRunner({
        conversationId: id,
        cwd: this.opts.cwd(id),
        onEvent: (e) => this.forward(id, e),
        approve: (a, signal) => this.approveHarness(a, signal),
        ...(this.opts.session ? { session: this.opts.session } : {}),
      });
      const from = this.restored.get(id);
      if (from) {
        this.restored.delete(id);
        r.restore(from);
      }
      this.runners.set(id, r);
    }
    return r;
  }

  /** Runner events as the hub wants them: the hub sends the user message and turn edges itself. */
  private forward(id: string, e: SessionEvent): void {
    if (e.type === "turn.end") this.lastStop.set(id, e.stopReason);
    if (e.type === "turn.start" || e.type === "turn.end") return;
    if (e.type === "item") {
      const item = e.item;
      if (item.type === "message" && item.role === "user") return;
      if (item.type === "approval" && item.source === "harness" && (this.hidden.has(item.id) || this.isOwnAsk(item))) {
        if (!this.hidden.has(item.id)) this.skipNeedsYou.add(id);
        this.hidden.add(item.id);
        return;
      }
      if (item.type === "step" && item.kind === "tool") {
        const calls = this.seenCalls.get(id) ?? new Map<string, SeenCall>();
        this.seenCalls.set(id, calls);
        if (!calls.has(item.id)) calls.set(item.id, { title: item.title, kind: item.tool ?? null });
        const name = this.appSteps.get(item.id) ?? appToolOf(item.title, item.tool, this.opts.isAppTool);
        if (name) {
          // The step keeps the app tool's own name, so a capability's renderer draws it.
          this.appSteps.set(item.id, name);
          this.opts.emit(id, { ...e, item: { ...item, tool: `app_${name}`, title: name } });
          return;
        }
      }
    }
    if (e.type === "state" && e.state === "needs_you" && this.skipNeedsYou.delete(id)) return;
    this.opts.emit(id, e);
  }

  /** A harness ask. A call of one of the app's own tools is allowed here, because the app's gate
   * decides that call itself (the only auto-allow); everything else waits for the user. */
  private approveHarness(a: Approval, signal: AbortSignal): Promise<string | null> {
    if (this.hidden.has(a.id) || this.isOwnAsk(a)) {
      this.hidden.add(a.id);
      return Promise.resolve(pickOption(a.options, "allow"));
    }
    return this.park(a, signal);
  }

  private isOwnAsk(a: Approval): boolean {
    const data = (a.data ?? {}) as { kind?: string | null; toolName?: string; toolCallId?: string };
    const seen = data.toolCallId ? this.seenCalls.get(a.conversationId)?.get(`tool-${data.toolCallId}`) : undefined;
    return ownAppTool(data, seen, this.opts.isAppTool) !== null;
  }

  private park(a: Approval, signal: AbortSignal): Promise<string | null> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve(null);
      const done = (v: string | null) => {
        this.waiting.delete(a.id);
        resolve(v);
      };
      this.waiting.set(a.id, { approval: a, resolve: done });
      signal.addEventListener("abort", () => done(null), { once: true });
    });
  }

  /** The app's tool gate asks the user: an app approval card in the conversation. */
  async askApp(conversationId: string, card: AskCard, signal: AbortSignal): Promise<boolean> {
    appSeq += 1;
    const approval: Approval = {
      type: "approval",
      id: `apr-app-${RUN_TAG}${appSeq}`,
      conversationId,
      source: "app",
      title: card.title,
      ...(card.detail ? { detail: card.detail } : {}),
      ...(card.kind ? { card: card.kind } : {}),
      ...(card.data !== undefined ? { data: card.data } : {}),
      options: APP_OPTIONS,
      status: "waiting",
      at: Date.now(),
    };
    this.opts.emit(conversationId, { type: "item", item: approval });
    this.opts.emit(conversationId, { type: "state", state: "needs_you" });
    const chosen = await this.park(approval, signal);
    const status: Approval["status"] = chosen === null ? "cancelled" : chosen === "allow" ? "allowed" : "denied";
    this.opts.emit(conversationId, { type: "item", item: { ...approval, status } });
    if (!this.waitingIn(conversationId)) this.opts.emit(conversationId, { type: "state", state: "working" });
    return status === "allowed";
  }

  private waitingIn(conversationId: string): boolean {
    return [...this.waiting.values()].some((w) => w.approval.conversationId === conversationId);
  }

  async prompt(id: string, text: string): Promise<string | undefined> {
    this.lastStop.delete(id);
    this.cancelled.delete(id);
    try {
      const setup = await this.opts.setup(id);
      await this.runner(id).send(text, setup);
    } finally {
      this.endAppAsks(id);
      const s = this.runners.get(id)?.current;
      if (s?.sessionId) this.sessions.set(id, { harness: s.harness.id, sessionId: s.sessionId });
    }
    // A turn cancelled before the session answered (a slow start) has no stop reason of its own.
    return this.lastStop.get(id) ?? (this.cancelled.has(id) ? "cancelled" : undefined);
  }

  /** A conversation saved before a restart: its next turn loads `session` when the harness can,
   * else starts fresh with a note saying so. */
  restore(id: string, session?: { harness: string; sessionId: string }): void {
    this.restored.set(id, session ?? {});
    if (session) this.sessions.set(id, session);
  }

  /** The harness session the conversation last ran on, if any. */
  sessionOf(id: string): { harness: string; sessionId: string } | undefined {
    return this.sessions.get(id);
  }

  /** The turn is over, however it ended: the conversation's app tool calls end with it, and
   * their asks still on screen answer cancelled, so a late Allow never runs a tool. */
  private endAppAsks(id: string): void {
    this.opts.cancelTools(id);
    for (const w of [...this.waiting.values()]) if (w.approval.conversationId === id && w.approval.source === "app") w.resolve(null);
  }

  cancel(id: string): void {
    this.cancelled.add(id);
    this.opts.cancelTools(id);
    for (const w of [...this.waiting.values()]) if (w.approval.conversationId === id) w.resolve(null);
    void this.runners.get(id)?.cancel();
  }

  /** "allow" / "deny" / an option id; no matching option answers cancelled. */
  answer(approvalId: string, decision: string): boolean {
    const w = this.waiting.get(approvalId);
    if (!w) return false;
    w.resolve(pickOption(w.approval.options, decision));
    return true;
  }

  remove(id: string): void {
    this.cancel(id);
    this.seenCalls.delete(id);
    this.sessions.delete(id);
    this.restored.delete(id);
    this.lastStop.delete(id);
    this.cancelled.delete(id);
    const r = this.runners.get(id);
    this.runners.delete(id);
    void r?.dispose();
  }

  runnerFor(id: string): ConversationRunner | undefined {
    return this.runners.get(id);
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.runners.values()].map((r) => r.dispose()));
    this.runners.clear();
  }
}
