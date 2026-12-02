import { z } from "zod";
import { asData, type AskCard, type ToolContext, type ToolDef, type ToolResult } from "@polly-kit/capability-kit";
import { outline, unknownRef, type BrowserAdapter, type PageInfo, type SnapshotNode } from "./adapter.ts";
import { classify, dangerWord, isEnter } from "./risk.ts";

const ref = z.string().regex(/^e\d+$/, "a ref like e12 from browser_snapshot");

// The gate's per-call risk function only sees the tool input, not the conversation, so it cannot
// look up what a ref points at. Click, type and press are declared "write" and ask the user
// themselves (ctx.ask) when the element turns out to be risky.
function def<I extends z.ZodType>(t: ToolDef<I>): ToolDef {
  return t as unknown as ToolDef;
}

const page = (p: PageInfo, extra = "") => asData("browser", `${extra}Title: ${p.title}\nURL: ${p.url}`);
const label = (n: SnapshotNode) => `${n.role}${n.name ? ` "${n.name}"` : ""}`;

const DECLINED: ToolResult = { text: "Not done: the user declined. Do not try this action again unless the user asks for it." };

async function gate(ctx: ToolContext, risky: boolean, card: AskCard): Promise<boolean> {
  return !risky || (await ctx.ask({ kind: "browser.action", ...card }));
}

export function browserTools(b: BrowserAdapter): ToolDef[] {
  return [
    def({
      name: "browser_open",
      description: "Open a URL in this conversation's browser tab (opens the tab if needed). Then call browser_snapshot to read the page.",
      input: z.object({ url: z.string().min(1).max(4096) }),
      risk: "read",
      async run({ url }, ctx) {
        return { text: `Opened.\n${page(await b.open(ctx.conversationId, url))}` };
      },
    }),
    def({
      name: "browser_snapshot",
      description: "Read the open page as an accessibility outline. Each element has a ref (e1, e2, ...) for browser_click and browser_type. Refs change after every snapshot and navigation.",
      input: z.object({}),
      risk: "read",
      async run(_input, ctx) {
        const s = await b.snapshot(ctx.conversationId);
        return { text: asData("browser", outline(s)), data: s };
      },
    }),
    def({
      name: "browser_click",
      description: "Click an element by its ref from the last snapshot. Clicks on send, pay, buy, delete, submit and similar buttons ask the user first.",
      input: z.object({ ref }),
      risk: "write",
      async run({ ref }, ctx) {
        const n = (await b.describe(ctx.conversationId, ref)) ?? unknownRef(ref);
        const word = dangerWord(n.name);
        const ok = await gate(ctx, classify({ op: "click", label: n.name }) === "ask", {
          title: `Click ${label(n)}?`,
          detail: `The label has the word "${word}". Page: ${b.view(ctx.conversationId)?.url ?? ""}`,
          data: { op: "click", ref, role: n.role, name: n.name, url: b.view(ctx.conversationId)?.url },
        });
        if (!ok) return DECLINED;
        return { text: `Clicked ${ref}.\n${page(await b.click(ctx.conversationId, ref), `Element: ${label(n)}\n`)}` };
      },
    }),
    def({
      name: "browser_type",
      description: "Replace the text in a field by its ref from the last snapshot. Typing into a password field asks the user first.",
      input: z.object({ ref, text: z.string().max(10_000) }),
      risk: "write",
      async run({ ref, text }, ctx) {
        const n = (await b.describe(ctx.conversationId, ref)) ?? unknownRef(ref);
        const ok = await gate(ctx, classify({ op: "type", kind: n.kind }) === "ask", {
          title: `Type into the password field${n.name ? ` "${n.name}"` : ""}?`,
          detail: `The text is not shown here. Page: ${b.view(ctx.conversationId)?.url ?? ""}`,
          data: { op: "type", ref, role: n.role, name: n.name, kind: n.kind, url: b.view(ctx.conversationId)?.url },
        });
        if (!ok) return DECLINED;
        return { text: `Typed into ${ref}.\n${page(await b.type(ctx.conversationId, ref, text), `Element: ${label(n)}\n`)}` };
      },
    }),
    def({
      name: "browser_press",
      description: "Press a key on the focused element, e.g. Enter, Tab, Escape, ArrowDown. Enter on a send, pay, delete or submit button asks the user first.",
      input: z.object({ key: z.string().min(1).max(40) }),
      risk: "write",
      async run({ key }, ctx) {
        const f = isEnter(key) ? await b.focused(ctx.conversationId) : undefined;
        const ok = await gate(ctx, classify({ op: "press", key, label: f?.name }) === "ask", {
          title: `Press ${key} on "${f?.name ?? ""}"?`,
          detail: `The label has the word "${dangerWord(f?.name ?? "")}". Page: ${b.view(ctx.conversationId)?.url ?? ""}`,
          data: { op: "press", key, name: f?.name, url: b.view(ctx.conversationId)?.url },
        });
        if (!ok) return DECLINED;
        return { text: `Pressed ${key}.\n${page(await b.press(ctx.conversationId, key))}` };
      },
    }),
    def({
      name: "browser_scroll",
      description: "Scroll the page up or down (default 600 pixels). Snapshot again afterwards.",
      input: z.object({ direction: z.enum(["up", "down"]), pixels: z.number().int().min(50).max(5000).optional() }),
      risk: "read",
      async run({ direction, pixels }, ctx) {
        return { text: `Scrolled ${direction}.\n${page(await b.scroll(ctx.conversationId, direction, pixels))}` };
      },
    }),
    def({
      name: "browser_back",
      description: "Go back one page in this conversation's tab.",
      input: z.object({}),
      risk: "read",
      async run(_input, ctx) {
        return { text: `Went back.\n${page(await b.back(ctx.conversationId))}` };
      },
    }),
    def({
      name: "browser_screenshot",
      description: "Take a JPEG screenshot of the visible part of the page.",
      input: z.object({}),
      risk: "read",
      async run(_input, ctx) {
        const shot = await b.screenshot(ctx.conversationId);
        const v = b.view(ctx.conversationId);
        return { text: `Screenshot taken.\n${v ? page(v) : ""}`, image: { mime: shot.mime, base64: shot.base64 } };
      },
    }),
  ];
}
