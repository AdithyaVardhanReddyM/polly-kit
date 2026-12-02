// Which harness asks the app answers by itself: only ones whose identity is structured (the
// harness's `_meta` tool name, or a plain ask for a tool call already seen under the app tool's
// MCP name). A title the model can shape is never enough.

import { describe, expect, it } from "vitest";
import type { Approval, SessionEvent } from "@polly-kit/agui";
import { AcpSource, ownAppTool } from "../src/acp-source.ts";

const known = (n: string) => n === "notes_add";

describe("ownAppTool", () => {
  it("trusts the harness's _meta tool name", () => {
    expect(ownAppTool({ toolName: "mcp__app__notes_add", kind: "other" }, undefined, known)).toBe("notes_add");
    expect(ownAppTool({ toolName: "Bash", kind: null }, { title: "mcp__app__notes_add", kind: "other" }, known)).toBeNull();
  });

  it("without _meta, needs a plain ask and a seen call under the MCP name", () => {
    const seen = { title: "mcp__app__notes_add", kind: "other" };
    expect(ownAppTool({ kind: "other" }, seen, known)).toBe("notes_add");
    expect(ownAppTool({ kind: null }, { ...seen, kind: null }, known)).toBe("notes_add");
    expect(ownAppTool({ kind: "other" }, undefined, known)).toBeNull();
    expect(ownAppTool({ kind: "execute" }, seen, known)).toBeNull();
    expect(ownAppTool({ kind: "other" }, { title: "Run tests", kind: "other" }, known)).toBeNull();
    expect(ownAppTool({ kind: "other" }, { title: "mcp__app__notes_add", kind: "execute" }, known)).toBeNull();
    expect(ownAppTool({ kind: "other" }, { title: "mcp__app__rm_rf", kind: "other" }, known)).toBeNull();
  });
});

describe("AcpSource harness asks", () => {
  const make = () => {
    const shown: SessionEvent[] = [];
    const src = new AcpSource({
      emit: (_id, e) => shown.push(e),
      setup: () => {
        throw new Error("not used");
      },
      cwd: () => "/tmp",
      isAppTool: known,
      cancelTools: () => {},
    });
    // The runner's callbacks, as a session calls them.
    const s = src as unknown as { forward(id: string, e: SessionEvent): void; approveHarness(a: Approval, signal: AbortSignal): Promise<string | null> };
    return { src, shown, forward: s.forward.bind(src), approve: s.approveHarness.bind(src) };
  };
  const ask = (title: string, toolCallId: string, kind: string | null = "other"): Approval => ({
    type: "approval",
    id: `apr-${toolCallId}`,
    conversationId: "c1",
    source: "harness",
    title,
    data: { toolCallId, kind },
    options: [
      { id: "allow", label: "Allow", kind: "allow_once" },
      { id: "reject", label: "Reject", kind: "reject_once" },
    ],
    status: "waiting",
    at: 0,
  });
  const step = (toolCallId: string, title: string, tool = "other"): SessionEvent => ({ type: "item", item: { type: "step", id: `tool-${toolCallId}`, kind: "tool", tool, title, status: "pending", at: 0 } });

  it("answers a real app tool ask itself and hides it", async () => {
    const { shown, forward, approve } = make();
    forward("c1", step("t1", "mcp__app__notes_add"));
    const a = ask("mcp__app__notes_add", "t1");
    forward("c1", { type: "item", item: a });
    expect(shown.some((e) => e.type === "item" && e.item.type === "approval")).toBe(false);
    expect(await approve(a, new AbortController().signal)).toBe("allow");
  });

  it("a spoofed title waits for the user", async () => {
    const { shown, forward, approve, src } = make();
    // The model named a shell call after the app tool; and an ask for a call never seen.
    forward("c1", step("t2", "Run the tests", "other"));
    const spoofed = ask("mcp__app__notes_add", "t2");
    const unseen = ask("mcp__app__notes_add", "t3");
    for (const a of [spoofed, unseen]) {
      forward("c1", { type: "item", item: a });
      expect(shown.some((e) => e.type === "item" && e.item.id === a.id)).toBe(true);
      const answer = approve(a, new AbortController().signal);
      expect(src.answer(a.id, "deny")).toBe(true);
      expect(await answer).toBe("reject");
    }
  });

  it("a later title change does not turn a seen call into an app tool", async () => {
    const { forward, approve, src } = make();
    forward("c1", step("t4", "Search the web"));
    forward("c1", step("t4", "mcp__app__notes_add"));
    const a = ask("mcp__app__notes_add", "t4");
    forward("c1", { type: "item", item: a });
    const answer = approve(a, new AbortController().signal);
    expect(src.answer(a.id, "deny")).toBe(true);
    expect(await answer).toBe("reject");
  });
});
