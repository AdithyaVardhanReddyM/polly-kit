import { AbstractAgent, type BaseEvent, EventType, type Message } from "@ag-ui/client";
import { from, type Observable } from "rxjs";
import { describe, expect, it } from "vitest";
import { AGENT_OPTIONS, APPROVAL_REQUESTED, APPROVAL_RESOLVED, createAgUiState, itemsToMessages, toAgUiEvents, toolName } from "../src/index.ts";
import type { SessionEvent } from "../src/items.ts";
import { finalItems, TURN } from "./fixtures.ts";

const run = (events: readonly SessionEvent[]) => {
  const state = createAgUiState({ threadId: "c1", runId: "r1" });
  return events.flatMap((e) => toAgUiEvents(e, state));
};

/** Replays events through AG-UI's own client: it verifies the stream and folds it into messages. */
class Replay extends AbstractAgent {
  constructor(private readonly events: BaseEvent[]) {
    super({ agentId: "replay" });
  }
  run(): Observable<BaseEvent> {
    return from(this.events);
  }
}

async function replay(events: BaseEvent[], messages: Message[] = []): Promise<Message[]> {
  const agent = new Replay(events);
  agent.setMessages(messages);
  await agent.runAgent({ runId: "r1" });
  return agent.messages;
}

describe("toAgUiEvents", () => {
  it("brackets a turn with RUN_STARTED and RUN_FINISHED", () => {
    const types = run(TURN).map((e) => e.type);
    expect(types[0]).toBe(EventType.RUN_STARTED);
    expect(types.at(-1)).toBe(EventType.RUN_FINISHED);
    expect(types.filter((t) => t === EventType.RUN_STARTED)).toHaveLength(1);
  });

  it("streams text and thoughts as deltas and closes them when something else comes", () => {
    const events = run(TURN);
    const a1 = events.filter((e) => (e as { messageId?: string }).messageId === "a1").map((e) => e.type);
    expect(a1).toEqual([EventType.TEXT_MESSAGE_START, EventType.TEXT_MESSAGE_CONTENT, EventType.TEXT_MESSAGE_CONTENT, EventType.TEXT_MESSAGE_END]);
    const t1 = events.filter((e) => (e as { messageId?: string }).messageId === "t1").map((e) => e.type);
    expect(t1).toEqual([
      EventType.REASONING_START,
      EventType.REASONING_MESSAGE_START,
      EventType.REASONING_MESSAGE_CONTENT,
      EventType.REASONING_MESSAGE_CONTENT,
      EventType.REASONING_MESSAGE_END,
      EventType.REASONING_END,
    ]);
  });

  it("sends each tool update as the whole step and the result once", () => {
    const events = run(TURN).filter((e) => (e as { toolCallId?: string }).toolCallId === "s2");
    expect(events.map((e) => e.type)).toEqual([
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_END,
      EventType.TOOL_CALL_START,
      EventType.TOOL_CALL_ARGS,
      EventType.TOOL_CALL_END,
      EventType.TOOL_CALL_RESULT,
    ]);
    const last = JSON.parse((events[4] as unknown as { delta: string }).delta);
    expect(last).toMatchObject({ id: "s2", status: "done", command: "pnpm test", output: "1 passed" });
    expect((events[0] as unknown as { toolCallName: string }).toolCallName).toBe("acp_execute");
  });

  it("names tools acp_<kind> or keeps the app_ name", () => {
    expect(toolName({ kind: "tool", tool: "edit" })).toBe("acp_edit");
    expect(toolName({ kind: "tool" })).toBe("acp_other");
    expect(toolName({ kind: "tool", tool: "app_notes_add" })).toBe("app_notes_add");
    expect(toolName({ kind: "thought" })).toBe("acp_think");
    expect(toolName({ kind: "note" })).toBe("acp_note");
  });

  it("sends approvals, options and plans", () => {
    const events = run(TURN);
    const custom = events.filter((e) => e.type === EventType.CUSTOM).map((e) => (e as unknown as { name: string }).name);
    expect(custom).toEqual([APPROVAL_REQUESTED, APPROVAL_RESOLVED, AGENT_OPTIONS]);
    const plans = events.filter((e) => e.type === EventType.ACTIVITY_SNAPSHOT);
    expect(plans).toHaveLength(2);
    expect(plans[1]).toMatchObject({ messageId: "p1", activityType: "PLAN", replace: true });
  });

  it("ends the run with RUN_ERROR when the session is stuck, and sends nothing after", () => {
    const events = run([
      { type: "turn.start" },
      { type: "item", item: { type: "message", id: "a1", role: "agent", text: "Hel", streaming: true, at: 0 }, delta: "Hel" },
      { type: "state", state: "stuck", error: "Kiro CLI stopped unexpectedly." },
      { type: "turn.end", stopReason: "end_turn" },
    ]);
    expect(events.map((e) => e.type)).toEqual([EventType.RUN_STARTED, EventType.TEXT_MESSAGE_START, EventType.TEXT_MESSAGE_CONTENT, EventType.TEXT_MESSAGE_END, EventType.RUN_ERROR]);
    expect(events.at(-1)).toMatchObject({ message: "Kiro CLI stopped unexpectedly." });
  });

  it("marks a cancelled turn as cancelled", () => {
    const events = run([{ type: "turn.start" }, { type: "turn.end", stopReason: "cancelled" }]);
    expect(events.at(-1)).toMatchObject({ type: EventType.RUN_FINISHED, outcome: { type: "cancelled" } });
  });

  it("passes AG-UI's own verifier and folds into the same messages as the snapshot", async () => {
    const user: Message = { id: "u1", role: "user", content: "Fix the failing test" };
    const streamed = await replay(run(TURN), [user]);
    const snapshot = itemsToMessages(finalItems(TURN));
    // The stream has no place for a failed result's error field; the snapshot has it.
    const strip = (ms: Message[]) => ms.map((m) => JSON.parse(JSON.stringify(m, (k, v) => (k === "error" ? undefined : v))));
    expect(strip(streamed)).toEqual(strip(snapshot));
  });
});
