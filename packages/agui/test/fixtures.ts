// A recorded turn as the session emits it: one of every kind of update.
import type { Item, SessionEvent, Step } from "../src/items.ts";

const at = 1_760_000_000_000;
const step = (s: Partial<Step> & Pick<Step, "id" | "kind" | "title" | "status">): Step => ({ type: "step", at, ...s });

export const TURN: SessionEvent[] = [
  { type: "turn.start" },
  { type: "item", item: { type: "message", id: "u1", role: "user", text: "Fix the failing test", streaming: false, at } },
  { type: "item", item: step({ id: "t1", kind: "thought", title: "Thinking", status: "running", detail: "Look at " }), delta: "Look at " },
  { type: "item", item: step({ id: "t1", kind: "thought", title: "Thinking", status: "running", detail: "Look at the test first." }), delta: "the test first." },
  {
    type: "item",
    item: step({ id: "p1", kind: "plan", title: "Plan", status: "running", entries: [{ content: "Read the test", status: "in_progress" }, { content: "Fix it", status: "pending" }] }),
  },
  { type: "item", item: step({ id: "s1", kind: "tool", tool: "read", title: "Read math.test.ts", status: "pending", locations: [{ path: "src/math.test.ts" }] }) },
  { type: "item", item: step({ id: "s1", kind: "tool", tool: "read", title: "Read math.test.ts", status: "done", locations: [{ path: "src/math.test.ts" }], output: "expect(add(1, 2)).toBe(3)" }) },
  { type: "item", item: { type: "message", id: "a1", role: "agent", text: "The test ", streaming: true, at }, delta: "The test " },
  { type: "item", item: { type: "message", id: "a1", role: "agent", text: "The test expects 3.", streaming: true, at }, delta: "expects 3." },
  { type: "item", item: step({ id: "s2", kind: "tool", tool: "execute", title: "Run tests", status: "running", command: "pnpm test" }) },
  { type: "item", item: step({ id: "s2", kind: "tool", tool: "execute", title: "Run tests", status: "done", command: "pnpm test", output: "1 passed" }) },
  { type: "item", item: step({ id: "s3", kind: "tool", tool: "edit", title: "Edit math.ts", status: "failed", detail: "File is read-only", diffs: [{ path: "src/math.ts", old: "a - b", new: "a + b", truncated: false }] }) },
  {
    type: "item",
    item: { type: "approval", id: "apr-1", conversationId: "c1", source: "harness", title: "Edit math.ts", options: [{ id: "allow", label: "Allow", kind: "allow_once" }], status: "waiting", at },
  },
  {
    type: "item",
    item: { type: "approval", id: "apr-1", conversationId: "c1", source: "harness", title: "Edit math.ts", options: [{ id: "allow", label: "Allow", kind: "allow_once" }], status: "allowed", at },
  },
  { type: "item", item: step({ id: "s4", kind: "tool", tool: "app_notes_add", title: "Add a note", status: "done", input: { text: "hi" }, output: "Saved" }) },
  { type: "options", options: [{ id: "model", name: "Model", category: "model", value: "fast-1", choices: [{ value: "fast-1", name: "Fast" }] }] },
  {
    type: "item",
    item: step({ id: "p1", kind: "plan", title: "Plan", status: "done", entries: [{ content: "Read the test", status: "completed" }, { content: "Fix it", status: "completed" }] }),
  },
  { type: "item", item: { type: "message", id: "a2", role: "agent", text: "Fixed.", streaming: true, at }, delta: "Fixed." },
  { type: "turn.end", stopReason: "end_turn" },
];

/** The items after the turn: the last version of each, in the order first seen. */
export function finalItems(events: readonly SessionEvent[]): Item[] {
  const byId = new Map<string, Item>();
  for (const e of events) if (e.type === "item") byId.set(e.item.id, e.item);
  return [...byId.values()];
}
