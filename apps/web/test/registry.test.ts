import { describe, expect, it } from "vitest";
import type { CapabilitySlot } from "../src/app/capability-ui.ts";
import { slots } from "../src/app/slots.ts";
import { htmlDocument } from "../src/chat/AgentHtml.tsx";
import { lastLines, LookBody, PlainBody } from "../src/chat/bodies.tsx";
import { parseMarkdown } from "../src/chat/Markdown.tsx";
import { BUILT_IN, buildRenderers, FALLBACK, rendererFor } from "../src/chat/registry.tsx";
import { kindLabel } from "../src/chat/Steps.tsx";

const CallCard = () => null;

describe("render registry", () => {
  it("draws every built-in tool kind and ends with the plain fallback", () => {
    const names = buildRenderers([]).map((r) => r.name);
    for (const n of ["acp_edit", "acp_execute", "acp_read", "acp_search", "acp_think"]) expect(names).toContain(n);
    expect(names.at(-1)).toBe(FALLBACK);
  });

  it("unknown tools get the fallback", () => {
    const rs = buildRenderers([]);
    expect(rendererFor(rs, "acp_other")?.name).toBe(FALLBACK);
    expect(rendererFor(rs, "acp_execute")?.name).toBe("acp_execute");
  });

  it("takes a capability's renderers by tool name, and a capability can replace a built-in", () => {
    const cap: CapabilitySlot = { id: "phone", name: "Phone", ui: { renderers: { app_place_call: CallCard, acp_read: CallCard } } };
    const rs = buildRenderers([cap]);
    expect(rendererFor(rs, "app_place_call")?.name).toBe("app_place_call");
    expect(rs.filter((r) => r.name === "acp_read")).toHaveLength(1);
    expect(rs.length).toBe(Object.keys(BUILT_IN).length + 2);
  });

  it("starts with no capability slots", () => {
    expect(slots).toEqual([]);
  });
});

describe("step bodies", () => {
  it("keeps the last lines of a command's output", () => {
    const out = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(lastLines(out, 3)).toEqual({ lines: ["line 18", "line 19", "line 20"], hidden: 17 });
    expect(lastLines("")).toEqual({ lines: [], hidden: 0 });
    expect(lastLines("one\n\n")).toEqual({ lines: ["one"], hidden: 0 });
  });

  it("labels steps by kind", () => {
    expect(kindLabel({ type: "step", id: "a", kind: "tool", tool: "execute", title: "", status: "done", at: 0 })).toBe("Run");
    expect(kindLabel({ type: "step", id: "a", kind: "tool", tool: "app_notes_add", title: "", status: "done", at: 0 })).toBe("App");
    expect(kindLabel({ type: "step", id: "a", kind: "thought", title: "", status: "done", at: 0 })).toBe("Think");
  });

  it("draws nothing for a step with nothing to say", () => {
    expect(PlainBody({ step: { title: "x" } })).toBeNull();
    expect(LookBody({ step: { locations: [] } })).not.toBeNull();
  });
});

describe("agent text", () => {
  it("reads fences, lists and paragraphs", () => {
    const blocks = parseMarkdown("Fixed it.\n\n- one\n- two\n\n```ts\nconst a = 1;\n```\n1. first");
    expect(blocks.map((b) => b.kind)).toEqual(["p", "ul", "code", "ol"]);
    expect(blocks[2]).toEqual({ kind: "code", lang: "ts", text: "const a = 1;" });
  });

  it("frames agent HTML behind a policy that blocks the network", () => {
    const doc = htmlDocument("<p>hi</p>");
    expect(doc).toMatch(/Content-Security-Policy" content="default-src 'none';/);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<p>hi</p>"));
    expect(doc).not.toMatch(/connect-src/);
  });
});
