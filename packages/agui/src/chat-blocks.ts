// AG-UI messages back to what the chat lays out. Pure, so it runs in tests.
//
//   user message            -> a `user` block
//   assistant text          -> a `reply` block
//   reasoning, tool calls   -> one `steps` block per run of them between two messages
//   PLAN activity           -> left out here; latestPlan() reads it for the plan strip

import type { Message, ToolCall, ToolMessage } from "@ag-ui/core";
import { isLive, PLAN_ACTIVITY, stepOf } from "./events.ts";
import type { PlanEntry, Step } from "./items.ts";

/** One step as the chat lays it out: the tool call (for its renderer), its result, the step itself. */
export interface ChatStep {
  call: ToolCall;
  result?: ToolMessage;
  step: Step;
}

export type ChatBlock =
  | { kind: "user"; id: string; text: string }
  | { kind: "reply"; id: string; text: string }
  /** A run of steps between two messages. `running`: one of them is still going. */
  | { kind: "steps"; id: string; steps: ChatStep[]; running: boolean; failed: number };

export interface ChatBlocksOptions {
  /** The agent is working: a thought that is the newest message is still running. */
  busy?: boolean;
  /** Show finished steps and thoughts. Running and failed steps always show. Default true. */
  showFinished?: boolean;
}

const text = (content: unknown): string => (typeof content === "string" ? content : "");

export function chatBlocks(messages: readonly Message[], opts: ChatBlocksOptions = {}): ChatBlock[] {
  const showFinished = opts.showFinished ?? true;
  const results = new Map<string, ToolMessage>();
  for (const m of messages) if (m.role === "tool") results.set(m.toolCallId, m);

  const out: ChatBlock[] = [];
  let run: ChatStep[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const running = run.some((s) => isLive(s.step));
    const kept = showFinished ? run : run.filter((s) => isLive(s.step) || s.step.status === "failed");
    if (kept.length > 0) {
      out.push({ kind: "steps", id: `steps-${run[0]!.step.id}`, steps: kept, running, failed: kept.filter((s) => s.step.status === "failed").length });
    }
    run = [];
  };

  messages.forEach((m, i) => {
    if (m.role === "user") {
      flush();
      out.push({ kind: "user", id: m.id, text: text(m.content) });
    } else if (m.role === "reasoning") {
      const last = i === messages.length - 1;
      const step: Step = { type: "step", id: m.id, kind: "thought", title: "Thinking", status: opts.busy && last ? "running" : "done", detail: m.content, at: 0 };
      run.push({ call: { id: m.id, type: "function", function: { name: "acp_think", arguments: JSON.stringify(step) } }, step });
    } else if (m.role === "assistant" && m.toolCalls?.length) {
      for (const call of m.toolCalls) {
        const step = stepOf(call);
        if (step) run.push({ call, result: results.get(call.id), step });
      }
    } else if (m.role === "assistant") {
      const t = text(m.content);
      if (!t.trim()) return;
      flush();
      out.push({ kind: "reply", id: m.id, text: t });
    }
  });
  flush();
  return out;
}

export interface Plan {
  entries: PlanEntry[];
  done: number;
}

/** The newest plan, or null when there is none or it is empty. */
export function latestPlan(messages: readonly Message[]): Plan | null {
  let entries: PlanEntry[] | null = null;
  for (const m of messages) if (m.role === "activity" && m.activityType === PLAN_ACTIVITY) entries = (m.content.entries as PlanEntry[]) ?? [];
  if (!entries || entries.length === 0) return null;
  return { entries, done: entries.filter((e) => e.status === "completed").length };
}

/** The summary line of a run of steps. */
export function stepsLabel(b: { steps: readonly ChatStep[]; running: boolean; failed: number }): string {
  const n = b.steps.length;
  if (b.running) {
    const now = [...b.steps].reverse().find((s) => isLive(s.step));
    if (now) return now.step.title;
  }
  const word = n === 1 ? "step" : "steps";
  return b.failed ? `${n} ${word} · ${b.failed} failed` : `${n} ${word}`;
}
