import { describe, expect, it } from "vitest";
import { chatBlocks, itemsToMessages, latestPlan, stepsLabel } from "../src/index.ts";
import { finalItems, TURN } from "./fixtures.ts";

const messages = itemsToMessages(finalItems(TURN));

describe("chatBlocks", () => {
  it("lays out user, steps between messages, and replies", () => {
    const blocks = chatBlocks(messages);
    expect(blocks.map((b) => b.kind)).toEqual(["user", "steps", "reply", "steps", "reply"]);
    const first = blocks[1];
    if (first?.kind !== "steps") throw new Error("expected steps");
    expect(first.steps.map((s) => s.step.id)).toEqual(["t1", "s1"]);
    expect(first.steps[1]?.result?.content).toBe("expect(add(1, 2)).toBe(3)");
  });

  it("counts failed steps and keeps them when finished steps are hidden", () => {
    const blocks = chatBlocks(messages, { showFinished: false });
    const steps = blocks.filter((b) => b.kind === "steps");
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ failed: 1, running: false });
    if (steps[0]?.kind !== "steps") throw new Error("expected steps");
    expect(steps[0].steps.map((s) => s.step.id)).toEqual(["s3"]);
    expect(stepsLabel(steps[0])).toBe("1 step · 1 failed");
  });

  it("keeps running steps visible and names the current one", () => {
    const running = itemsToMessages([
      { type: "message", id: "u", role: "user", text: "go", streaming: false, at: 0 },
      { type: "step", id: "x", kind: "tool", tool: "execute", title: "Run pnpm test", status: "running", command: "pnpm test", at: 0 },
    ]);
    const [, steps] = chatBlocks(running, { showFinished: false });
    expect(steps).toMatchObject({ kind: "steps", running: true });
    if (steps?.kind !== "steps") throw new Error("expected steps");
    expect(stepsLabel(steps)).toBe("Run pnpm test");
  });

  it("shows a thought as running only while it is the newest message of a busy turn", () => {
    const ms = itemsToMessages([
      { type: "message", id: "u", role: "user", text: "go", streaming: false, at: 0 },
      { type: "step", id: "t", kind: "thought", title: "Thinking", status: "running", detail: "hmm", at: 0 },
    ]);
    const busy = chatBlocks(ms, { busy: true })[1];
    const idle = chatBlocks(ms)[1];
    expect(busy?.kind === "steps" && busy.steps[0]?.step.status).toBe("running");
    expect(idle?.kind === "steps" && idle.steps[0]?.step.status).toBe("done");
  });

  it("skips tool calls whose arguments are still unreadable", () => {
    const blocks = chatBlocks([{ id: "m", role: "assistant", toolCalls: [{ id: "c", type: "function", function: { name: "acp_read", arguments: '{"id":' } }] }]);
    expect(blocks).toEqual([]);
  });
});

describe("latestPlan", () => {
  it("reads the newest plan and counts what is done", () => {
    expect(latestPlan(messages)).toMatchObject({ done: 2, entries: [{ content: "Read the test" }, { content: "Fix it" }] });
    expect(latestPlan([])).toBeNull();
  });
});
