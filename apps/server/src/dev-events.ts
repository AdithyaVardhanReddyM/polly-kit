// A scripted event source for dev and tests: plays a believable turn without any agent. The
// words in the message pick the script:
//   "write" or "ask"  the edit waits for your approval first
//   "fail"            the test run fails
//   "slow"            every pause is five times longer (try Stop)
// Anything else plays the default turn: think, plan, read, run, edit, reply.

import type { Approval, ApprovalOption, FileDiff, SessionEvent, Step } from "@polly-kit/agui";
import type { EventSource } from "./hub.ts";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Cancelled());
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), reject(new Cancelled())), { once: true });
  });

class Cancelled extends Error {}

const OPTIONS: ApprovalOption[] = [
  { id: "allow-once", label: "Allow once", kind: "allow_once" },
  { id: "allow-always", label: "Always allow", kind: "allow_always" },
  { id: "reject-once", label: "Deny", kind: "reject_once" },
];

/** "allow" / "deny" pick the first allow_* / reject_* option; anything else is an option id. */
export function pickOption(options: readonly ApprovalOption[], decision: string): ApprovalOption | undefined {
  const order = decision === "allow" ? ["allow_once", "allow_always"] : decision === "deny" ? ["reject_once", "reject_always"] : null;
  if (!order) return options.find((o) => o.id === decision);
  for (const kind of order) {
    const o = options.find((x) => x.kind === kind);
    if (o) return o;
  }
  return undefined;
}

const DIFF: FileDiff = {
  path: "src/math.ts",
  old: "export function add(a: number, b: number) {\n  return a - b;\n}\n\nexport function sub(a: number, b: number) {\n  return a - b;\n}\n",
  new: "export function add(a: number, b: number) {\n  return a + b;\n}\n\nexport function sub(a: number, b: number) {\n  return a - b;\n}\n",
  truncated: false,
};

const TEST_OUTPUT = [
  "> vitest --run",
  "",
  " ✓ src/strings.test.ts (4 tests) 3ms",
  " ✓ src/dates.test.ts (6 tests) 5ms",
  " ✓ src/math.test.ts (3 tests) 2ms",
  "",
  " Test Files  3 passed (3)",
  "      Tests  13 passed (13)",
  "   Duration  412ms",
].join("\n");

const FAIL_OUTPUT = [
  "> vitest --run",
  "",
  " ✗ src/math.test.ts > add > adds two numbers",
  "   AssertionError: expected -1 to be 3",
  "",
  " Test Files  1 failed | 2 passed (3)",
  "      Tests  1 failed | 12 passed (13)",
].join("\n");

export interface DevSourceOptions {
  /** Base pause between events in ms. 0 in tests. */
  delayMs?: number;
}

export function createDevSource(opts: DevSourceOptions = {}): EventSource {
  const base = opts.delayMs ?? 220;
  const turns = new Map<string, AbortController>();
  const waiting = new Map<string, { approval: Approval; done: (o: ApprovalOption | undefined) => void; emit: (e: SessionEvent) => void }>();
  let n = 0;

  async function play(conversationId: string, text: string, emit: (e: SessionEvent) => void, signal: AbortSignal, open: Map<string, Step>): Promise<void> {
    const lower = text.toLowerCase();
    const scale = lower.includes("slow") ? 5 : 1;
    const pause = (k = 1) => sleep(base * k * scale, signal);
    const id = (p: string) => `${p}-${++n}`;
    const at = () => Date.now();
    const step = (s: Omit<Step, "type" | "at">): Step => ({ type: "step", at: at(), ...s });
    const put = (s: Step) => {
      if (s.kind === "tool") {
        if (s.status === "done" || s.status === "failed") open.delete(s.id);
        else open.set(s.id, s);
      }
      emit({ type: "item", item: s });
    };

    const stream = async (kind: "thought" | "message", parts: string[]) => {
      const itemId = id(kind === "thought" ? "think" : "msg");
      let sofar = "";
      for (const [i, part] of parts.entries()) {
        sofar += part;
        const last = i === parts.length - 1;
        if (kind === "thought") put(step({ id: itemId, kind: "thought", title: "Thinking", status: last ? "done" : "running", detail: sofar }));
        else emit({ type: "item", item: { type: "message", id: itemId, role: "agent", text: sofar, streaming: !last, at: at() }, delta: part });
        await pause(0.4);
      }
    };

    emit({
      type: "options",
      options: [
        { id: "model", name: "Model", category: "model", value: "fast-1", choices: [{ value: "fast-1", name: "Fast" }, { value: "deep-2", name: "Deep" }] },
        { id: "effort", name: "Effort", category: "thought_level", value: "medium", choices: ["low", "medium", "high"].map((v) => ({ value: v, name: v })) },
      ],
    });
    await stream("thought", ["The add test fails. ", "I'll read the test, ", "find the bug in math.ts, ", "fix it and run the suite."]);

    const planId = id("plan");
    const entries = ["Read the failing test", "Fix add() in src/math.ts", "Run the test suite"];
    const plan = (done: number) =>
      put(
        step({
          id: planId,
          kind: "plan",
          title: "Plan",
          status: done >= entries.length ? "done" : "running",
          entries: entries.map((content, i) => ({ content, status: i < done ? "completed" : i === done ? "in_progress" : "pending" })),
        }),
      );
    plan(0);
    await pause();

    const read = id("read");
    put(step({ id: read, kind: "tool", tool: "read", title: "Read src/math.test.ts", status: "running", locations: [{ path: "src/math.test.ts", line: 4 }] }));
    await pause();
    put(
      step({
        id: read,
        kind: "tool",
        tool: "read",
        title: "Read src/math.test.ts",
        status: "done",
        locations: [{ path: "src/math.test.ts", line: 4 }],
        output: 'it("adds two numbers", () => {\n  expect(add(1, 2)).toBe(3);\n});',
      }),
    );
    const search = id("search");
    put(step({ id: search, kind: "tool", tool: "search", title: "Search for add(", status: "done", locations: [{ path: "src/math.ts", line: 1 }, { path: "src/index.ts", line: 12 }] }));
    plan(1);
    await pause();

    const edit = id("edit");
    const editStep = (status: Step["status"], detail?: string) =>
      step({ id: edit, kind: "tool", tool: "edit", title: "Edit src/math.ts", status, diffs: [DIFF], locations: [{ path: "src/math.ts", line: 2 }], ...(detail ? { detail } : {}) });
    put(editStep("pending"));

    if (lower.includes("write") || lower.includes("ask")) {
      const approval: Approval = {
        type: "approval",
        id: `apr-${++n}`,
        conversationId,
        source: "harness",
        title: "Edit src/math.ts",
        detail: JSON.stringify({ path: "src/math.ts", oldText: "return a - b;", newText: "return a + b;" }, null, 2),
        options: OPTIONS,
        status: "waiting",
        at: at(),
      };
      emit({ type: "item", item: approval });
      const picked = await new Promise<ApprovalOption | undefined>((resolve, reject) => {
        waiting.set(approval.id, { approval, done: resolve, emit });
        signal.addEventListener("abort", () => reject(new Cancelled()), { once: true });
      });
      const allowed = !!picked && picked.kind.startsWith("allow");
      emit({ type: "item", item: { ...approval, status: picked ? (allowed ? "allowed" : "denied") : "cancelled" } });
      if (!allowed) {
        put(editStep("failed", "You denied this edit."));
        await stream("message", ["Okay, I left src/math.ts as it was. ", "The fix is to return `a + b` in `add()`."]);
        return;
      }
    }
    put(editStep("running"));
    await pause();
    put(editStep("done"));
    plan(2);

    const fails = lower.includes("fail");
    const run = id("run");
    put(step({ id: run, kind: "tool", tool: "execute", title: "Run pnpm test", status: "running", command: "pnpm test" }));
    await pause(3);
    put(step({ id: run, kind: "tool", tool: "execute", title: "Run pnpm test", status: fails ? "failed" : "done", command: "pnpm test", output: fails ? FAIL_OUTPUT : TEST_OUTPUT, ...(fails ? { detail: "Exited with code 1" } : {}) }));
    if (!fails) plan(3);

    await stream(
      "message",
      fails
        ? ["The suite still fails: ", "`add(1, 2)` returns -1. ", "Something else subtracts; I'd look at `src/index.ts` next."]
        : ["Fixed. ", "`add()` in `src/math.ts` subtracted instead of adding. ", "It now returns `a + b`, and all 13 tests pass.\n\n", "```ts\nexport function add(a: number, b: number) {\n  return a + b;\n}\n```"],
    );
  }

  return {
    async prompt(conversationId, text, emit) {
      const ctl = new AbortController();
      const open = new Map<string, Step>();
      turns.set(conversationId, ctl);
      try {
        await play(conversationId, text, emit, ctl.signal, open);
        emit({ type: "turn.end", stopReason: "end_turn" });
      } catch (err) {
        if (!(err instanceof Cancelled)) throw err;
        for (const [k, w] of waiting) {
          if (w.approval.conversationId !== conversationId) continue;
          waiting.delete(k);
          emit({ type: "item", item: { ...w.approval, status: "cancelled" } });
        }
        for (const s of open.values()) emit({ type: "item", item: { ...s, status: "failed", detail: "Stopped." } });
        emit({ type: "turn.end", stopReason: "cancelled" });
      } finally {
        turns.delete(conversationId);
      }
    },
    cancel(conversationId) {
      turns.get(conversationId)?.abort();
    },
    answer(approvalId, decision) {
      const w = waiting.get(approvalId);
      if (!w) return false;
      waiting.delete(approvalId);
      w.done(pickOption(w.approval.options, decision));
      return true;
    },
  };
}
