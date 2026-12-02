// Session events to AG-UI events. Deterministic and free of I/O: the only thing it touches is
// the `state` you pass in, which remembers what this run has already opened and sent.
//
//   agent message (first chunk / more / streaming false or anything else) -> TEXT_MESSAGE_START / CONTENT / END
//   thought step                       -> REASONING_START, REASONING_MESSAGE_START / CONTENT / END, REASONING_END
//   tool or note step (each update)    -> TOOL_CALL_START, TOOL_CALL_ARGS (the whole step), TOOL_CALL_END
//                                         AG-UI's reducer replaces the arguments when a known call starts again
//   step done or failed (once)         -> TOOL_CALL_RESULT
//   plan step                          -> ACTIVITY_SNAPSHOT (PLAN, replaced)
//   approval                           -> CUSTOM approval.requested (waiting) / approval.resolved
//   options                            -> CUSTOM agent.options
//   turn.start / turn.end              -> RUN_STARTED / RUN_FINISHED
//   state "stuck" with an error        -> RUN_ERROR (ends the run)
//
// User messages are not streamed: the client that started the run already holds them, and a
// reconnect gets them from the snapshot (itemsToMessages).

import { type BaseEvent, EventType } from "@ag-ui/core";
import { AGENT_OPTIONS, APPROVAL_REQUESTED, APPROVAL_RESOLVED, callMessageId, isOver, PLAN_ACTIVITY, resultMessageId, toolName } from "./events.ts";
import type { Message, SessionEvent, Step } from "./items.ts";

export interface AgUiState {
  threadId: string;
  runId: string;
  started: boolean;
  finished: boolean;
  /** The agent message being streamed, and how many characters of it went out. */
  text: { id: string; sent: number } | null;
  /** Thoughts being streamed: id -> characters sent. */
  thinking: Map<string, number>;
  /** Messages and thoughts already ended; later updates to them are dropped. */
  closed: Set<string>;
  /** Steps whose result went out. */
  results: Set<string>;
}

export function createAgUiState(run: { threadId: string; runId: string }): AgUiState {
  return { ...run, started: false, finished: false, text: null, thinking: new Map(), closed: new Set(), results: new Set() };
}

const ev = <T extends object>(type: EventType, body: T): BaseEvent => ({ type, ...body }) as BaseEvent;

/** The AG-UI events for one session event, in order. Updates `state`. */
export function toAgUiEvents(event: SessionEvent, state: AgUiState): BaseEvent[] {
  if (state.finished) return [];
  const out: BaseEvent[] = [];
  const start = () => {
    if (state.started) return;
    state.started = true;
    out.push(ev(EventType.RUN_STARTED, { threadId: state.threadId, runId: state.runId }));
  };

  switch (event.type) {
    case "turn.start":
      start();
      break;
    case "turn.end":
      start();
      closeAll(state, out);
      state.finished = true;
      out.push(
        ev(EventType.RUN_FINISHED, {
          threadId: state.threadId,
          runId: state.runId,
          outcome: event.stopReason === "cancelled" ? { type: "cancelled" } : { type: "success" },
        }),
      );
      break;
    case "state":
      if (event.state === "stuck" && event.error) {
        start();
        closeAll(state, out);
        state.finished = true;
        out.push(ev(EventType.RUN_ERROR, { message: event.error }));
      }
      break;
    case "options":
      start();
      out.push(ev(EventType.CUSTOM, { name: AGENT_OPTIONS, value: event.options }));
      break;
    case "item": {
      const item = event.item;
      if (item.type === "message") {
        if (item.role === "user") break;
        start();
        message(item, event.delta, state, out);
      } else if (item.type === "approval") {
        start();
        out.push(ev(EventType.CUSTOM, { name: item.status === "waiting" ? APPROVAL_REQUESTED : APPROVAL_RESOLVED, value: item }));
      } else {
        start();
        step(item, event.delta, state, out);
      }
      break;
    }
  }
  return out;
}

function message(m: Message, delta: string | undefined, state: AgUiState, out: BaseEvent[]): void {
  if (state.closed.has(m.id)) return;
  if (state.text?.id !== m.id) {
    closeAll(state, out);
    state.text = { id: m.id, sent: 0 };
    out.push(ev(EventType.TEXT_MESSAGE_START, { messageId: m.id, role: "assistant" }));
  }
  const open = state.text;
  const more = delta ?? m.text.slice(open.sent);
  if (more) {
    out.push(ev(EventType.TEXT_MESSAGE_CONTENT, { messageId: m.id, delta: more }));
    open.sent += more.length;
  }
  if (!m.streaming) closeText(state, out);
}

function step(s: Step, delta: string | undefined, state: AgUiState, out: BaseEvent[]): void {
  if (s.kind === "thought") {
    thought(s, delta, state, out);
    return;
  }
  closeAll(state, out);
  if (s.kind === "plan") {
    out.push(ev(EventType.ACTIVITY_SNAPSHOT, { messageId: s.id, activityType: PLAN_ACTIVITY, content: { entries: s.entries ?? [], status: s.status }, replace: true }));
    return;
  }
  out.push(ev(EventType.TOOL_CALL_START, { toolCallId: s.id, toolCallName: toolName(s), parentMessageId: callMessageId(s.id) }));
  out.push(ev(EventType.TOOL_CALL_ARGS, { toolCallId: s.id, delta: JSON.stringify(s) }));
  out.push(ev(EventType.TOOL_CALL_END, { toolCallId: s.id }));
  if (isOver(s) && !state.results.has(s.id)) {
    state.results.add(s.id);
    out.push(ev(EventType.TOOL_CALL_RESULT, { messageId: resultMessageId(s.id), toolCallId: s.id, role: "tool", content: resultText(s) }));
  }
}

function thought(s: Step, delta: string | undefined, state: AgUiState, out: BaseEvent[]): void {
  if (state.closed.has(s.id)) return;
  let sent = state.thinking.get(s.id);
  if (sent === undefined) {
    closeText(state, out);
    sent = 0;
    state.thinking.set(s.id, 0);
    out.push(ev(EventType.REASONING_START, { messageId: s.id }));
    out.push(ev(EventType.REASONING_MESSAGE_START, { messageId: s.id, role: "reasoning" }));
  }
  const more = delta ?? (s.detail ?? "").slice(sent);
  if (more) {
    out.push(ev(EventType.REASONING_MESSAGE_CONTENT, { messageId: s.id, delta: more }));
    state.thinking.set(s.id, sent + more.length);
  }
  if (isOver(s)) closeThought(s.id, state, out);
}

/** What a finished step says as its result. */
export function resultText(s: Step): string {
  return s.output || s.detail || (s.status === "failed" ? "Failed" : "Done");
}

function closeText(state: AgUiState, out: BaseEvent[]): void {
  if (!state.text) return;
  out.push(ev(EventType.TEXT_MESSAGE_END, { messageId: state.text.id }));
  state.closed.add(state.text.id);
  state.text = null;
}

function closeThought(id: string, state: AgUiState, out: BaseEvent[]): void {
  out.push(ev(EventType.REASONING_MESSAGE_END, { messageId: id }));
  out.push(ev(EventType.REASONING_END, { messageId: id }));
  state.thinking.delete(id);
  state.closed.add(id);
}

function closeAll(state: AgUiState, out: BaseEvent[]): void {
  closeText(state, out);
  for (const id of [...state.thinking.keys()]) closeThought(id, state, out);
}
