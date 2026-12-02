import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineTool, Gate, plainError, ToolRegistry, createSampleTools } from "../src/index.ts";

function setup(opts: ConstructorParameters<typeof Gate>[1] = {}) {
  const { tools, state } = createSampleTools();
  const registry = new ToolRegistry(tools);
  return { registry, state, gate: new Gate(registry, opts) };
}

const never = () => new Promise<boolean>(() => {});

afterEach(() => vi.useRealTimers());

describe("Gate", () => {
  it("runs a read tool without asking", async () => {
    const { gate } = setup();
    const approve = vi.fn(never);
    const r = await gate.run("screen_state", {}, { conversationId: "c1", approve });
    expect(r.isError).toBeUndefined();
    expect(JSON.parse(r.text)).toMatchObject({ route: "/", conversationId: "c1", notes: 0 });
    expect(approve).not.toHaveBeenCalled();
  });

  it("asks for an ask tool, waits, then runs on allow", async () => {
    const { gate, state } = setup();
    let answer!: (v: boolean) => void;
    const approve = vi.fn(() => new Promise<boolean>((r) => (answer = r)));
    const p = gate.run("notes_add", { text: "milk" }, { conversationId: "c1", approve });
    await Promise.resolve();
    expect(approve).toHaveBeenCalledOnce();
    expect(state.notes).toHaveLength(0);
    answer(true);
    const r = await p;
    expect(r.isError).toBeUndefined();
    expect(state.notes.map((n) => n.text)).toEqual(["milk"]);
  });

  it("a no is answered for 60 s without asking again, per tool and conversation", async () => {
    vi.useFakeTimers();
    const { gate, state } = setup();
    const approve = vi.fn(async () => false);
    const first = await gate.run("notes_add", { text: "a" }, { conversationId: "c1", approve });
    expect(first).toMatchObject({ isError: true, text: "The user said no to notes_add." });

    vi.advanceTimersByTime(59_000);
    const quiet = await gate.run("notes_add", { text: "b" }, { conversationId: "c1", approve });
    expect(quiet.isError).toBe(true);
    expect(approve).toHaveBeenCalledTimes(1);

    await gate.run("notes_add", { text: "c" }, { conversationId: "c2", approve });
    expect(approve).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(2_000);
    approve.mockImplementation(async () => true);
    const again = await gate.run("notes_add", { text: "d" }, { conversationId: "c1", approve });
    expect(again.isError).toBeUndefined();
    expect(approve).toHaveBeenCalledTimes(3);
    expect(state.notes.map((n) => n.text)).toEqual(["d"]);
  });

  it("abort ends the wait as not allowed, with no quiet window", async () => {
    const { gate, state } = setup();
    const ctl = new AbortController();
    const approve = vi.fn(never);
    const p = gate.run("notes_add", { text: "x" }, { conversationId: "c1", approve, signal: ctl.signal });
    await Promise.resolve();
    ctl.abort();
    const r = await p;
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/cancelled/);
    expect(state.notes).toHaveLength(0);
    approve.mockImplementation(async () => true);
    expect((await gate.run("notes_add", { text: "y" }, { conversationId: "c1", approve })).isError).toBeUndefined();
  });

  it("write runs unless askWrites is on", async () => {
    const tool = defineTool({ name: "w", description: "w", input: z.object({}), risk: "write", run: async () => ({ text: "ok" }) });
    const approve = vi.fn(async () => false);
    expect((await new Gate(new ToolRegistry([tool])).run("w", {}, { conversationId: "c", approve })).text).toBe("ok");
    expect((await new Gate(new ToolRegistry([tool]), { askWrites: true }).run("w", {}, { conversationId: "c", approve })).isError).toBe(true);
    // Read on every call: flipping the setting applies to the next call.
    let on = false;
    const gate = new Gate(new ToolRegistry([tool]), { askWrites: () => on });
    expect((await gate.run("w", {}, { conversationId: "c2", approve })).text).toBe("ok");
    on = true;
    expect((await gate.run("w", {}, { conversationId: "c3", approve })).isError).toBe(true);
  });

  it("fails closed: a risk that is not exactly read or write asks", async () => {
    for (const risk of ["Read", "", "delete", undefined, null] as unknown[]) {
      const tool = defineTool({ name: "odd", description: "", input: z.object({}), risk: (() => risk) as () => "read", run: async () => ({ text: "ran" }) });
      const approve = vi.fn(async () => false);
      const r = await new Gate(new ToolRegistry([tool])).run("odd", {}, { conversationId: `c-${String(risk)}`, approve });
      expect(approve).toHaveBeenCalledOnce();
      expect(r).toMatchObject({ isError: true, text: "The user said no to odd." });
    }
  });

  it("clips results and wraps external output as data; errors are plain sentences", async () => {
    const big = defineTool({ name: "big", description: "", input: z.object({}), risk: "read", run: async () => ({ text: "x".repeat(25_000) }) });
    const page = defineTool({ name: "page", description: "", input: z.object({}), risk: "read", external: "web page", run: async () => ({ text: "hi" }) });
    const boom = defineTool({
      name: "boom", description: "", input: z.object({}), risk: "read",
      run: async () => { throw new Error("TypeError: request failed with api_key=abc123secretvalue\n    at x (y.ts:1:1)"); },
    });
    const gate = new Gate(new ToolRegistry([big, page, boom]));
    const call = { conversationId: "c", approve: async () => true };
    const r = await gate.run("big", {}, call);
    expect(r.text.length).toBeLessThan(20_100);
    expect(r.text).toMatch(/clipped: 5000/);
    expect((await gate.run("page", {}, call)).text).toMatch(/^<data source="web page">/);
    const e = await gate.run("boom", {}, call);
    expect(e).toEqual({ isError: true, text: "Request failed with api_key=[hidden]." });
    expect(plainError(new Error("auth Bearer abcdefghijklmnop"))).toBe("Auth Bearer [hidden].");
  });
});
