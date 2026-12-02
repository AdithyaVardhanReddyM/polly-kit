import { asData, type AskCard, type Risk, type ToolResult } from "@polly-kit/capability-kit";
import type { ToolRegistry } from "./registry.ts";
import { plainError } from "./errors.ts";

export const RESULT_LIMIT = 20_000;
export const DENY_QUIET_MS = 60_000;

export interface GateOptions {
  /** Ask before `write` tools too (the user's "ask for writes" setting). Read on every call. */
  askWrites?: boolean | (() => boolean);
  /** How long a "no" is remembered for the same tool and conversation. */
  quietMs?: number;
  /** Longest text handed back to the agent. */
  limit?: number;
}

export interface GateCall {
  /** From the caller's session, never from tool input. */
  conversationId: string;
  signal?: AbortSignal;
  /** Supplied by the server: shows the card and resolves true only when the user allows. */
  approve(card: AskCard, signal: AbortSignal): Promise<boolean>;
}

export type GateResult = ToolResult & { isError?: true };

const fail = (text: string): GateResult => ({ text, isError: true });

export class Gate {
  #registry: ToolRegistry;
  #opts: GateOptions;
  /** conversationId + NUL + tool name -> time the "no" stops counting. */
  #quiet = new Map<string, number>();

  constructor(registry: ToolRegistry, opts: GateOptions = {}) {
    this.#registry = registry;
    this.#opts = opts;
  }

  async run(name: string, input: unknown, call: GateCall): Promise<GateResult> {
    const tool = this.#registry.get(name);
    if (!tool) return fail(`There is no app tool named ${name}.`);

    const parsed = tool.input.safeParse(input ?? {});
    if (!parsed.success) {
      const why = parsed.error.issues
        .slice(0, 3)
        .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
        .join("; ");
      return fail(`The input for ${name} is not valid (${why}).`);
    }

    const signal = call.signal ?? new AbortController().signal;
    const ask = (card: AskCard) => this.#ask(name, card, call, signal);

    let risk: Risk;
    try {
      risk = typeof tool.risk === "function" ? tool.risk(parsed.data, { conversationId: call.conversationId }) : tool.risk;
    } catch (err) {
      return fail(plainError(err));
    }

    // Fail closed: only an exact "read", or "write" with "ask for writes" off, runs without asking.
    const runsFreely = risk === "read" || (risk === "write" && !this.#askWrites());
    if (!runsFreely) {
      const until = this.#quiet.get(this.#key(call.conversationId, name));
      if (until !== undefined && Date.now() < until) {
        return fail(`The user said no to ${name} less than a minute ago. Do not ask again yet.`);
      }
      const allowed = await ask({ title: `Allow ${name}?`, detail: describeInput(parsed.data), kind: `tool.${name}`, data: parsed.data });
      if (!allowed) {
        if (signal.aborted) return fail(`The request to run ${name} was cancelled before the user answered.`);
        return fail(`The user said no to ${name}.`);
      }
    }

    if (signal.aborted) return fail(`${name} was cancelled.`);

    let out: ToolResult;
    try {
      out = await tool.run(parsed.data, { conversationId: call.conversationId, signal, ask });
    } catch (err) {
      if (signal.aborted) return fail(`${name} was cancelled.`);
      return fail(plainError(err, `${name} failed.`));
    }

    const limit = this.#opts.limit ?? RESULT_LIMIT;
    const text = tool.external ? asData(tool.external, out.text ?? "", limit) : clip(out.text ?? "", limit);
    return { ...out, text };
  }

  /** Forget remembered "no" answers (all, or one conversation's). */
  clearQuiet(conversationId?: string): void {
    if (conversationId === undefined) return this.#quiet.clear();
    for (const k of this.#quiet.keys()) if (k.startsWith(`${conversationId}\u0000`)) this.#quiet.delete(k);
  }

  #askWrites(): boolean {
    const a = this.#opts.askWrites;
    return typeof a === "function" ? a() : a === true;
  }

  #key(conversationId: string, name: string): string {
    return `${conversationId}\u0000${name}`;
  }

  /** Waits for the user with no timeout. An abort ends the wait as not allowed. A no starts the quiet window. */
  async #ask(name: string, card: AskCard, call: GateCall, signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    let onAbort!: () => void;
    const aborted = new Promise<false>((resolve) => {
      onAbort = () => resolve(false);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const answer = call.approve(card, signal).then((v) => v === true, () => false);
      const allowed = await Promise.race([answer, aborted]);
      if (signal.aborted) return false;
      if (!allowed) this.#quiet.set(this.#key(call.conversationId, name), Date.now() + (this.#opts.quietMs ?? DENY_QUIET_MS));
      return allowed;
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n[clipped: ${text.length - limit} characters dropped]` : text;
}

function describeInput(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  const s = typeof input === "string" ? input : JSON.stringify(input, null, 2);
  if (!s || s === "{}") return undefined;
  return s.length > 2000 ? `${s.slice(0, 2000)}...` : s;
}
