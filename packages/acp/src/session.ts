// One ACP connection to one harness process. The app is the ACP client: it spawns the harness,
// sends `initialize` and `session/new`, then `session/prompt` per turn, and turns the agent's
// `session/update`s and `session/request_permission`s into SessionEvents. It knows nothing about
// routes or storage.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import { approvalFromRequest, statusFor } from "./approvals.ts";
import { harnessEnv } from "./env.ts";
import type { Harness } from "./harnesses.ts";
import type { Approval, ConfigChoice, ConfigOption, SessionEvent } from "./items.ts";
import { tapCommand } from "./tap.ts";
import { Turn } from "./turn.ts";

export const START_TIMEOUT_MS = 90_000;
export const CANCEL_GRACE_MS = 8_000;
export const STOP_GRACE_MS = 6_000;
export const STDERR_LINES = 12;
/** A harness with session modes but no mode config option gets this one, set through `session/set_mode`. */
export const MODE_OPTION = "__mode";
const CLIENT_INFO = { name: "polly-kit", title: "polly-kit", version: "0.1.0" };

/** A failure with a line the user can read. */
export class AgentError extends Error {
  override name = "AgentError";
}

export interface AcpSessionOptions {
  harness: Harness;
  /** Absolute working folder for the agent. */
  cwd: string;
  conversationId: string;
  onEvent(event: SessionEvent): void;
  /** Asks the user. Resolves to the chosen option id, or null (cancelled). `signal` aborts when
   * the turn is cancelled; the session then answers cancelled without waiting. */
  approve(approval: Approval, signal: AbortSignal): Promise<string | null>;
  /** Child env; default `harnessEnv(harness)`. */
  env?: NodeJS.ProcessEnv;
  /** MCP servers for `session/new` (stdio and http entries). */
  mcpServers?: acp.McpServer[];
  /** Option values applied once the session exists, keyed by option id or by category
   * (`model`, `thought_level`, `mode`). A value the harness does not offer is skipped. */
  choices?: Record<string, string>;
  /** What this session was set up with; the runner restarts the session when it changes. */
  stamp?: string;
  /** Sent ahead of the first prompt (ACP has no system prompt). */
  preamble?: string;
  /** Wire tap folder; default APP_ACP_TAP. null turns the tap off. */
  tapDir?: string | null;
  startTimeoutMs?: number;
  cancelGraceMs?: number;
  stopGraceMs?: number;
  /** Overrides `harness.command` (tests). */
  command?: string[];
  /** A session this harness made before (an app restart): loaded with `session/load` when the
   * harness can, else a new session starts. `resumed` says which happened. */
  loadSessionId?: string;
}

/** sha256 of the parts, 16 hex chars: a session is reused only while this is unchanged. */
export function sessionStamp(...parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
}

const CATEGORIES = new Set(["model", "thought_level", "mode"]);
const BOOL_CHOICES: ConfigChoice[] = [
  { value: "true", name: "On" },
  { value: "false", name: "Off" },
];

/** ACP config options as the app's, plus the session modes as one more option (`__mode`) when
 * the harness offers modes but no mode option of its own. */
export function readOptions(raw: acp.SessionConfigOption[] | null | undefined, modes: acp.SessionModeState | null | undefined): ConfigOption[] {
  const out: ConfigOption[] = [];
  for (const o of raw ?? []) {
    const category = (o.category && CATEGORIES.has(o.category) ? o.category : "other") as ConfigOption["category"];
    if (o.type === "boolean") {
      out.push({ id: o.id, name: o.name, category, value: String(o.currentValue), choices: BOOL_CHOICES });
      continue;
    }
    const choices: ConfigChoice[] = [];
    for (const item of o.options) {
      if ("group" in item) for (const c of item.options) choices.push({ value: c.value, name: c.name });
      else choices.push({ value: item.value, name: item.name });
    }
    out.push({ id: o.id, name: o.name, category, value: String(o.currentValue), choices });
  }
  if (modes?.availableModes.length && !out.some((o) => o.category === "mode")) {
    out.push({ id: MODE_OPTION, name: "Mode", category: "mode", value: modes.currentModeId, choices: modes.availableModes.map((m) => ({ value: m.id, name: m.name })) });
  }
  return out;
}

const live = new Set<ChildProcessWithoutNullStreams>();
let exitHooked = false;
function hookExit(): void {
  if (exitHooked) return;
  exitHooked = true;
  // Never leave a harness running after the app is gone.
  process.once("exit", () => {
    for (const c of live) killTree(c);
  });
}

function killTree(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    // Detached on POSIX: the negative pid kills the group (npx and the adapter it starts).
    if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
    else child.kill("SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

export class AcpSession {
  readonly harness: Harness;
  readonly stamp: string;
  options: ConfigOption[] = [];
  protocolVersion: number | null = null;
  authMethods: acp.AuthMethod[] = [];
  agentInfo: acp.Implementation | null = null;
  /** Whether the agent takes images in a prompt. */
  canImage = false;
  sessionId: string | null = null;
  /** Whether `loadSessionId` was loaded (the harness has the history) instead of a new session. */
  resumed = false;
  modes: acp.SessionModeState | null = null;
  prompts = 0;

  private readonly opts: AcpSessionOptions;
  private child: ChildProcessWithoutNullStreams | null = null;
  private conn: acp.ClientConnection | null = null;
  private exited: Promise<number | null> = new Promise(() => {});
  private stderr: string[] = [];
  private turn: Turn | null = null;
  private readonly asks = new Set<AbortController>();
  private cancelling = false;
  private killTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly booleans = new Set<string>();

  constructor(opts: AcpSessionOptions) {
    this.opts = opts;
    this.harness = opts.harness;
    this.stamp = opts.stamp ?? "";
  }

  get alive(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null && this.sessionId !== null && !this.stopped;
  }

  /** The last lines the harness wrote to stderr. */
  get stderrTail(): string[] {
    return [...this.stderr];
  }

  private emit(e: SessionEvent): void {
    try {
      this.opts.onEvent(e);
    } catch {
      // A broken listener must not break the session.
    }
  }

  // --- Lifetime ------------------------------------------------------------------------------

  async start(): Promise<void> {
    const h = this.harness;
    const base = this.opts.command ?? h.command;
    const command = this.opts.tapDir === null ? base : tapCommand(base, `${this.opts.conversationId}-${h.id}`, this.opts.tapDir ?? process.env.APP_ACP_TAP);
    const [cmd, ...args] = command;
    if (!cmd) throw new AgentError(`${h.name} has no launch command.`);
    const env = this.opts.env ?? harnessEnv(h);
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(cmd, args, { cwd: this.opts.cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
    } catch (e) {
      throw this.spawnError(e, base);
    }
    this.child = child;
    live.add(child);
    hookExit();
    const spawnFailed = new Promise<never>((_, reject) => child.once("error", (e) => reject(this.spawnError(e, base))));
    spawnFailed.catch(() => {});
    this.exited = new Promise((resolve) =>
      child.once("exit", (code) => {
        live.delete(child);
        resolve(code);
      }),
    );
    child.stdin.on("error", () => {});
    let partial = "";
    child.stderr.on("data", (b: Buffer) => {
      // Drained so the pipe never fills; the tail explains a crash.
      const parts = (partial + b.toString("utf8")).split("\n");
      partial = parts.pop() ?? "";
      for (const line of parts) if (line.trim()) this.stderr.push(line.trimEnd());
      if (this.stderr.length > STDERR_LINES) this.stderr.splice(0, this.stderr.length - STDERR_LINES);
    });

    const stream = acp.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);
    this.conn = acp
      .client({ name: CLIENT_INFO.name })
      .onRequest(acp.methods.client.session.requestPermission, (ctx) => this.onPermission(ctx.params))
      .onNotification(acp.methods.client.session.update, (ctx) => this.onUpdate(ctx.params))
      // Extension calls are not errors: answer `{}`. Anything else we did not advertise is unknown.
      .onRequest("*", (ctx) => {
        if (ctx.method.startsWith("_")) return {};
        throw acp.RequestError.methodNotFound(ctx.method);
      })
      .onNotification("*", () => {})
      .connect(stream);

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AgentError(`${h.name} took too long to start.`)), this.opts.startTimeoutMs ?? START_TIMEOUT_MS);
    });
    const died = this.exited.then(() => {
      throw new AgentError(this.withTail(`${h.name} stopped unexpectedly.`));
    });
    died.catch(() => {});
    try {
      await Promise.race([this.handshake(), timeout, spawnFailed, died]);
    } catch (e) {
      await this.stop();
      throw this.explain(e);
    } finally {
      clearTimeout(timer);
    }
  }

  private async handshake(): Promise<void> {
    const agent = this.conn!.agent;
    const params: acp.InitializeRequest = {
      protocolVersion: acp.PROTOCOL_VERSION,
      // No fs and no terminal: the agent uses its own tools and asks through request_permission.
      clientCapabilities: {},
      clientInfo: CLIENT_INFO,
    };
    const init = await agent.request(acp.methods.agent.initialize, params);
    this.protocolVersion = init.protocolVersion;
    this.authMethods = init.authMethods ?? [];
    this.agentInfo = init.agentInfo ?? null;
    this.canImage = Boolean(init.agentCapabilities?.promptCapabilities?.image);
    const mcpServers = this.opts.mcpServers ?? [];
    const old = this.opts.loadSessionId;
    if (old && init.agentCapabilities?.loadSession) {
      try {
        // The agent replays the history as updates before it answers; sessionId is still null
        // then, so onUpdate drops them (the app has that history already).
        const loaded = (await agent.request(acp.methods.agent.session.load, { sessionId: old, cwd: this.opts.cwd, mcpServers })) ?? {};
        this.sessionId = old;
        this.resumed = true;
        this.prompts = 1; // the preamble went out with the session's first prompt
        this.modes = loaded.modes ?? null;
        this.setOptions(loaded.configOptions, loaded.modes);
      } catch {
        // Gone or refused: a new session below.
      }
    }
    if (!this.resumed) {
      const created = await agent.request(acp.methods.agent.session.new, { cwd: this.opts.cwd, mcpServers });
      this.sessionId = created.sessionId;
      this.modes = created.modes ?? null;
      this.setOptions(created.configOptions, created.modes);
    }
    await this.applyChoices();
    this.emit({ type: "options", options: this.options });
  }

  private spawnError(e: unknown, command: string[]): AgentError {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT" || code === "EACCES") return new AgentError(`Could not run \`${command.join(" ")}\`. Is ${this.harness.name} installed?`);
    return new AgentError(`${this.harness.name} could not start: ${(e as Error)?.message ?? String(e)}`);
  }

  private withTail(text: string): string {
    const tail = this.stderr[this.stderr.length - 1];
    return tail && !text.includes(tail) ? `${text} (${tail})` : text;
  }

  /** Turns an agent failure into a line the user can act on. */
  explain(error: unknown): AgentError {
    if (error instanceof AgentError) return error;
    const text = error instanceof Error ? error.message || error.name : String(error);
    const code = (error as { code?: unknown } | null)?.code;
    const data = (error as { data?: unknown } | null)?.data;
    const all = `${text} ${typeof data === "string" ? data : JSON.stringify(data ?? "")}`.toLowerCase();
    if (code === -32000 || /auth|login|log in|sign in|api key/.test(all)) {
      const how = this.harness.signIn || this.harness.binary;
      return new AgentError(`${this.harness.name} is not signed in. Run \`${how}\` in a terminal, then send again.`);
    }
    return new AgentError(this.withTail(`${this.harness.name} failed: ${text}`));
  }

  /** Ends the session: closes the pipe, waits a little for the harness to exit, then kills it. */
  async stop(): Promise<void> {
    if (this.stopped && !this.child) return;
    this.stopped = true;
    for (const a of this.asks) a.abort();
    const child = this.child;
    try {
      this.conn?.close();
    } catch {
      // already closed
    }
    if (!child) return;
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      let t: NodeJS.Timeout | undefined;
      await Promise.race([this.exited, new Promise((r) => (t = setTimeout(r, this.opts.stopGraceMs ?? STOP_GRACE_MS)))]);
      clearTimeout(t);
      killTree(child);
    }
    if (this.killTimer) clearTimeout(this.killTimer);
  }

  /** Kills the harness at once. */
  kill(): void {
    this.stopped = true;
    for (const a of this.asks) a.abort();
    if (this.child) killTree(this.child);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.stop();
  }

  // --- Settings ------------------------------------------------------------------------------

  private setOptions(raw: acp.SessionConfigOption[] | null | undefined, modes: acp.SessionModeState | null | undefined): void {
    const mode = modes === undefined || modes === null ? this.options.find((o) => o.id === MODE_OPTION) : undefined;
    for (const o of raw ?? []) if (o.type === "boolean") this.booleans.add(o.id);
    this.options = [...readOptions(raw, modes), ...(mode ? [mode] : [])];
  }

  private async applyChoices(): Promise<void> {
    // Model first: some harnesses (Kiro) only offer an effort option once a model is picked.
    const entries = Object.entries(this.opts.choices ?? {}).sort(([a], [b]) => Number(b === "model") - Number(a === "model"));
    for (const [key, value] of entries) {
      const option = this.options.find((o) => o.id === key) ?? this.options.find((o) => o.category === key);
      if (!option || option.value === value || !option.choices.some((c) => c.value === value)) continue;
      try {
        await this.set(option, value);
      } catch {
        // An option the agent refuses is left as it is.
      }
    }
  }

  /** Changes one setting in the running session and returns the options as they now are. */
  async setOption(optionId: string, value: string): Promise<ConfigOption[]> {
    if (!this.alive) throw new AgentError(`${this.harness.name} is not running.`);
    const option = this.options.find((o) => o.id === optionId);
    if (!option) throw new AgentError(`${this.harness.name} has no setting ${JSON.stringify(optionId)}.`);
    if (!option.choices.some((c) => c.value === value)) throw new AgentError(`${option.name} cannot be ${JSON.stringify(value)}.`);
    try {
      await this.set(option, value);
    } catch (e) {
      throw this.explain(e);
    }
    this.emit({ type: "options", options: this.options });
    return this.options;
  }

  private async set(option: ConfigOption, value: string): Promise<void> {
    const agent = this.conn!.agent;
    const sessionId = this.sessionId!;
    if (option.id === MODE_OPTION) {
      await agent.request(acp.methods.agent.session.setMode, { sessionId, modeId: value });
      option.value = value;
      return;
    }
    const answer = this.booleans.has(option.id)
      ? await agent.request(acp.methods.agent.session.setConfigOption, { sessionId, configId: option.id, type: "boolean", value: value === "true" })
      : await agent.request(acp.methods.agent.session.setConfigOption, { sessionId, configId: option.id, value });
    if (answer.configOptions?.length) this.setOptions(answer.configOptions, null);
    else option.value = value;
  }

  // --- Turns ---------------------------------------------------------------------------------

  /** Runs one turn to the end and returns ACP's stop reason. Throws AgentError with a readable line. */
  async prompt(text: string, images: { mime: string; data: string }[] = []): Promise<string> {
    if (!this.alive || !this.conn) throw new AgentError(`${this.harness.name} is not running.`);
    const first = this.prompts === 0;
    this.prompts += 1;
    this.cancelling = false;
    const body = first && this.opts.preamble ? `${this.opts.preamble}\n\n${text}` : text;
    const prompt: acp.ContentBlock[] = [{ type: "text", text: body }];
    if (this.canImage) for (const i of images) prompt.push({ type: "image", mimeType: i.mime, data: i.data });
    const turn = new Turn((e) => this.emit(e));
    this.turn = turn;
    this.emit({ type: "turn.start" });
    this.emit({ type: "state", state: "working" });
    let stopReason: string | null = null;
    try {
      const call = this.conn.agent.request(acp.methods.agent.session.prompt, { sessionId: this.sessionId!, prompt });
      const died = this.exited.then(() => "exit" as const);
      const outcome = await Promise.race([call.then((r) => r.stopReason).catch((e: unknown) => ({ error: e })), died]);
      if (outcome === "exit" || (typeof outcome === "object" && (this.exitedNow() || (await this.exitsSoon())))) {
        if (this.cancelling) {
          stopReason = "cancelled";
          return stopReason;
        }
        throw new AgentError(this.withTail(`${this.harness.name} stopped unexpectedly.`));
      }
      if (typeof outcome === "object") {
        throw this.explain(outcome.error);
      }
      stopReason = outcome;
      return stopReason;
    } finally {
      if (this.killTimer) clearTimeout(this.killTimer);
      this.killTimer = null;
      turn.finish(stopReason);
      this.turn = null;
      this.emit({ type: "turn.end", stopReason: stopReason ?? "error" });
    }
  }

  private exitedNow(): boolean {
    return !this.child || this.child.exitCode !== null || this.child.signalCode !== null;
  }

  /** A request that failed because the pipe closed: give the exit event a moment to land. */
  private async exitsSoon(): Promise<boolean> {
    if (!this.conn?.signal.aborted) return false;
    let t: NodeJS.Timeout | undefined;
    const r = await Promise.race([this.exited.then(() => true), new Promise<boolean>((res) => (t = setTimeout(() => res(true), 200)))]);
    clearTimeout(t);
    return r;
  }

  /** Cancels the running turn: waiting asks answer cancelled, `session/cancel` goes out, and the
   * harness is killed if the turn has not ended `cancelGraceMs` later. During a start (no
   * session yet, e.g. a slow `npx` download) the harness is killed at once, so the start ends. */
  async cancel(): Promise<void> {
    this.cancelling = true;
    for (const a of this.asks) a.abort();
    if (this.sessionId === null && this.child && !this.exitedNow()) {
      this.kill();
      return;
    }
    if (!this.alive || !this.conn) return;
    if (this.turn && !this.killTimer) {
      this.killTimer = setTimeout(() => {
        this.killTimer = null;
        if (this.turn) this.kill();
      }, this.opts.cancelGraceMs ?? CANCEL_GRACE_MS);
    }
    try {
      await this.conn.agent.notify(acp.methods.agent.session.cancel, { sessionId: this.sessionId! });
    } catch {
      // The kill timer covers an agent that cannot be told.
    }
  }

  // --- What the agent tells us ---------------------------------------------------------------

  private onUpdate(n: acp.SessionNotification): void {
    if (n.sessionId !== this.sessionId) return;
    const u = n.update;
    if (this.turn?.update(u)) return;
    if (u.sessionUpdate === "config_option_update") {
      this.setOptions(u.configOptions, null);
      this.emit({ type: "options", options: this.options });
    } else if (u.sessionUpdate === "current_mode_update") {
      const mode = this.options.find((o) => o.id === MODE_OPTION);
      if (mode) {
        mode.value = u.currentModeId;
        this.emit({ type: "options", options: this.options });
      }
    } else if (!this.turn && ["agent_message_chunk", "agent_thought_chunk", "tool_call", "tool_call_update", "plan"].includes(u.sessionUpdate)) {
      // An update outside a turn (some agents send a greeting): show it in a turn of its own.
      const t = new Turn((e) => this.emit(e));
      t.update(u);
      t.finish(null);
    }
    // Every other kind (commands, usage, session info) is not shown.
  }

  private async onPermission(req: acp.RequestPermissionRequest): Promise<acp.RequestPermissionResponse> {
    this.turn?.closeOpen();
    const approval = approvalFromRequest(req, this.opts.conversationId);
    const ctl = new AbortController();
    let chosen: string | null = null;
    if (!this.cancelling && !this.stopped) {
      this.asks.add(ctl);
      this.emit({ type: "item", item: approval });
      this.emit({ type: "state", state: "needs_you" });
      const aborted = new Promise<null>((r) => ctl.signal.addEventListener("abort", () => r(null), { once: true }));
      try {
        chosen = await Promise.race([this.opts.approve(approval, ctl.signal), aborted]);
      } catch {
        chosen = null;
      } finally {
        this.asks.delete(ctl);
      }
      if (chosen !== null && !approval.options.some((o) => o.id === chosen)) chosen = null;
      if (ctl.signal.aborted) chosen = null;
      this.emit({ type: "item", item: { ...approval, status: statusFor(approval.options, chosen) } });
      if (!this.cancelling && !this.stopped) this.emit({ type: "state", state: "working" });
    }
    return chosen === null ? { outcome: { outcome: "cancelled" } } : { outcome: { outcome: "selected", optionId: chosen } };
  }
}
