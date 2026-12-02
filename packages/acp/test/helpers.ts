import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConversationRunner, findHarness, type Approval, type ConversationRunnerOptions, type Item, type SessionEvent, type Step } from "../src/index.ts";

export const fake = findHarness("fake")!;

export type Approver = (a: Approval, signal: AbortSignal) => Promise<string | null>;

/** A runner on the fake agent that records every event. */
export function fakeRunner(approve: Approver = async () => null, session: ConversationRunnerOptions["session"] = {}) {
  const events: SessionEvent[] = [];
  const items = new Map<string, Item>();
  const runner = new ConversationRunner({
    conversationId: "c1",
    cwd: mkdtempSync(join(tmpdir(), "acp-test-")),
    onEvent: (e) => {
      events.push(e);
      if (e.type === "item") items.set(e.item.id, e.item);
    },
    approve,
    session: { tapDir: null, ...session },
  });
  const send = (text: string, extra: Partial<Parameters<ConversationRunner["send"]>[1]> = {}) => runner.send(text, { harness: fake, ...extra });
  const all = () => [...items.values()];
  const steps = () => all().filter((i): i is Step => i.type === "step");
  const agentText = () =>
    all()
      .filter((i) => i.type === "message" && i.role === "agent")
      .map((i) => (i.type === "message" ? i.text.trim() : ""))
      .join(" | ");
  const states = () => events.flatMap((e) => (e.type === "state" ? [e.state] : []));
  const lastState = () => [...events].reverse().find((e) => e.type === "state") as Extract<SessionEvent, { type: "state" }> | undefined;
  const stopReasons = () => events.flatMap((e) => (e.type === "turn.end" ? [e.stopReason] : []));
  const reset = () => {
    events.length = 0;
    items.clear();
  };
  return { runner, events, items, send, all, steps, agentText, states, lastState, stopReasons, reset };
}
