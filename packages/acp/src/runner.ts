// One conversation's turns: one at a time, on a session that is reused while its stamp
// (harness, env, model, effort) is unchanged and started fresh after a crash, a cancel kill or
// a setup change. A conversation restored after an app restart loads its old session when the
// harness can (`session/load`); otherwise its next turn starts fresh and says so in a note.

import type * as acp from "@agentclientprotocol/sdk";
import type { Approval, ConfigOption, Message, SessionEvent, Step } from "./items.ts";
import type { Harness } from "./harnesses.ts";
import { AcpSession, AgentError, sessionStamp, type AcpSessionOptions } from "./session.ts";
import { newId, noteStep } from "./turn.ts";

/** What a turn runs on. A change of `stamp` (default: a hash of harness, env and choices) restarts the session. */
export interface TurnSetup {
  harness: Harness;
  env?: NodeJS.ProcessEnv;
  mcpServers?: acp.McpServer[];
  choices?: Record<string, string>;
  preamble?: string;
  stamp?: string;
}

export interface ConversationRunnerOptions {
  conversationId: string;
  cwd: string;
  onEvent(event: SessionEvent): void;
  approve(approval: Approval, signal: AbortSignal): Promise<string | null>;
  /** Extra session options (timeouts, tap folder, command override). */
  session?: Partial<Pick<AcpSessionOptions, "startTimeoutMs" | "cancelGraceMs" | "stopGraceMs" | "tapDir" | "command">>;
}

export class ConversationRunner {
  private session: AcpSession | null = null;
  private lock: Promise<unknown> = Promise.resolve();
  private cancelled = false;
  private disposed = false;
  /** Set for a conversation restored from disk until its next session starts. */
  private restoredFrom: { harness?: string; sessionId?: string } | null = null;

  constructor(private readonly opts: ConversationRunnerOptions) {}

  get current(): AcpSession | null {
    return this.session;
  }

  get options(): ConfigOption[] {
    return this.session?.options ?? [];
  }

  /** This conversation has history from before an app restart, and maybe the session it ran on. */
  restore(from: { harness?: string; sessionId?: string }): void {
    this.restoredFrom = from;
  }

  /** Queues one user message; resolves when its turn has ended (it never rejects: failures
   * become a failed "Could not answer" step and state `stuck`). */
  send(text: string, setup: TurnSetup): Promise<void> {
    const run = this.lock.then(() => this.turn(text, setup));
    this.lock = run.catch(() => {});
    return run;
  }

  private emit(e: SessionEvent): void {
    try {
      this.opts.onEvent(e);
    } catch {
      // listener errors stay out of the turn
    }
  }

  private async turn(text: string, setup: TurnSetup): Promise<void> {
    if (this.disposed) return;
    this.cancelled = false;
    const user: Message = { type: "message", id: newId("msg"), role: "user", text, streaming: false, at: Date.now() };
    this.emit({ type: "item", item: user });
    this.emit({ type: "state", state: "working" });
    try {
      const session = await this.ensure(setup);
      if (this.cancelled) throw new AgentError("cancelled");
      await session.prompt(text);
      if (!session.alive) await this.drop();
      this.emit({ type: "state", state: "idle" });
    } catch (e) {
      // The next message starts a new session.
      const words = e instanceof Error ? e.message : String(e);
      await this.drop();
      if (this.cancelled) {
        this.emit({ type: "state", state: "idle" });
        return;
      }
      this.emit({ type: "item", item: noteStep("Could not answer", words) });
      this.emit({ type: "state", state: "stuck", error: words });
    }
  }

  private async ensure(setup: TurnSetup): Promise<AcpSession> {
    const stamp = setup.stamp ?? sessionStamp(setup.harness.id, setup.env ?? null, setup.choices ?? {}, (setup.mcpServers ?? []).map((m) => m.name));
    if (this.session?.alive && this.session.stamp === stamp) return this.session;
    await this.drop();
    if (this.cancelled) throw new AgentError("cancelled");
    const from = this.restoredFrom;
    const loadSessionId = from?.sessionId && from.harness === setup.harness.id ? from.sessionId : undefined;
    const session = new AcpSession({
      ...this.opts.session,
      harness: setup.harness,
      cwd: this.opts.cwd,
      conversationId: this.opts.conversationId,
      onEvent: (e) => this.emit(e),
      approve: (a, signal) => this.opts.approve(a, signal),
      ...(setup.env ? { env: setup.env } : {}),
      ...(setup.mcpServers ? { mcpServers: setup.mcpServers } : {}),
      ...(setup.choices ? { choices: setup.choices } : {}),
      ...(setup.preamble ? { preamble: setup.preamble } : {}),
      ...(loadSessionId ? { loadSessionId } : {}),
      stamp,
    });
    this.session = session;
    await session.start();
    if (from) {
      this.restoredFrom = null;
      if (!session.resumed) {
        const note: Step = { type: "step", id: newId("note"), kind: "note", title: "The agent starts fresh", detail: `${setup.harness.name} does not remember this chat from before the app restarted. Repeat anything it needs to know.`, status: "done", at: Date.now() };
        this.emit({ type: "item", item: note });
      }
    }
    return session;
  }

  private async drop(): Promise<void> {
    const s = this.session;
    this.session = null;
    if (s) await s.stop();
  }

  /** Cancels the running turn (or the session start). */
  async cancel(): Promise<void> {
    this.cancelled = true;
    await this.session?.cancel();
  }

  async setOption(optionId: string, value: string): Promise<ConfigOption[]> {
    if (!this.session?.alive) throw new AgentError("The agent is not running; send a message first.");
    return this.session.setOption(optionId, value);
  }

  /** Stops the session and drops queued turns. */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.cancelled = true;
    await this.session?.cancel().catch(() => {});
    await this.drop();
  }
}
