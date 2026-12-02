import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AcpSession, type Approval, type Message } from "../src/index.ts";
import { fake, fakeRunner } from "./helpers.ts";

const open: { runner: { dispose(): Promise<void> } }[] = [];
function make(...args: Parameters<typeof fakeRunner>) {
  const r = fakeRunner(...args);
  open.push(r);
  return r;
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((r) => r.runner.dispose()));
});

describe("fake agent words", () => {
  it("reply streams one message, then idle", async () => {
    const t = make();
    await t.send("hello there");
    const msgs = t.all().filter((i): i is Message => i.type === "message");
    expect(msgs.map((m) => m.role)).toEqual(["user", "agent"]);
    expect(msgs[1]!.text.trim()).toBe("Echo: hello there");
    expect(msgs[1]!.streaming).toBe(false);
    expect(t.events.some((e) => e.type === "item" && e.delta === "Echo: ")).toBe(true);
    expect(t.stopReasons()).toEqual(["end_turn"]);
    expect(t.lastState()?.state).toBe("idle");
    expect(t.states()).toContain("working");
  });

  it("think makes one finished thought step", async () => {
    const t = make();
    await t.send("think");
    const [thought] = t.steps().filter((s) => s.kind === "thought");
    expect(thought).toMatchObject({ title: "Thinking", status: "done", detail: "Thinking it over." });
    expect(t.agentText()).toBe("Done thinking.");
  });

  it("plan replaces one step per turn", async () => {
    const t = make();
    await t.send("plan");
    const plans = t.steps().filter((s) => s.kind === "plan");
    expect(plans).toHaveLength(1);
    expect(plans[0]!.entries?.map((e) => e.status)).toEqual(["completed", "completed", "in_progress"]);
    expect(plans[0]!.status).toBe("running");
    expect(t.events.filter((e) => e.type === "item" && e.item.id === plans[0]!.id)).toHaveLength(2);
  });

  it("tool shapes a shell step: cached command, unfenced output", async () => {
    const t = make();
    await t.send("tool");
    const [tool] = t.steps().filter((s) => s.kind === "tool");
    expect(tool).toMatchObject({ tool: "execute", title: "List files", status: "done", command: "ls -1", output: "a.txt\nb.txt", detail: "$ ls -1\na.txt\nb.txt" });
    expect(tool!.id.startsWith("tool-")).toBe(true);
  });

  it("dangle: a tool step still open at turn end is failed", async () => {
    const t = make();
    await t.send("dangle");
    const [tool] = t.steps().filter((s) => s.kind === "tool");
    expect(tool!.status).toBe("failed");
    expect(t.lastState()?.state).toBe("idle");
  });

  it("empty leaves a 'No reply' note; refusal and max_tokens leave their notes", async () => {
    const t = make();
    await t.send("empty");
    expect(t.steps().map((s) => s.title)).toContain("No reply");
    await t.send("stop refusal");
    await t.send("stop max_tokens");
    await t.send("stop max_turn_requests");
    const notes = t.steps().filter((s) => s.kind === "note");
    expect(notes.map((n) => n.title)).toEqual(["No reply", "Declined to answer", "Reply cut short", "Stopped after many steps"]);
    expect(notes.every((n) => n.status === "failed")).toBe(true);
  });

  it("ext: extension requests are answered {}", async () => {
    const t = make();
    await t.send("ext");
    expect(t.agentText()).toBe("Ext answered {}");
  });

  it("fail: a failed step and state stuck", async () => {
    const t = make();
    await t.send("fail");
    const note = t.steps().find((s) => s.title === "Could not answer");
    expect(note?.detail).toMatch(/^Fake agent failed: /);
    expect(t.lastState()).toMatchObject({ state: "stuck" });
  });

  it("auth: says how to sign in", async () => {
    const t = make();
    await t.send("auth");
    expect(t.lastState()?.error).toBe("Fake agent is not signed in. Run `node` in a terminal, then send again.");
  });

  it("crash: stopped unexpectedly, then the next message gets a new session", async () => {
    const t = make();
    await t.send("hi");
    const first = t.runner.current;
    await t.send("crash");
    expect(t.lastState()?.error).toMatch(/^Fake agent stopped unexpectedly\./);
    expect(t.runner.current).toBeNull();
    await t.send("again");
    expect(t.runner.current).not.toBe(first);
    expect(t.agentText()).toContain("Echo: again");
    expect(t.lastState()?.state).toBe("idle");
  });

  it("slow then cancel: cancelled, session kept", async () => {
    const t = make();
    const turn = t.send("slow");
    await until(() => t.states().includes("working") && t.runner.current?.alive === true);
    await new Promise((r) => setTimeout(r, 200));
    const s = t.runner.current;
    await t.runner.cancel();
    await turn;
    expect(t.stopReasons()).toEqual(["cancelled"]);
    expect(t.lastState()?.state).toBe("idle");
    expect(t.runner.current).toBe(s);
    expect(t.steps().some((x) => x.title === "Could not answer")).toBe(false);
  });

  it("hang then cancel: killed after the grace, next message starts fresh", async () => {
    const t = make(undefined, { cancelGraceMs: 300 });
    const turn = t.send("hang");
    await until(() => t.agentText().includes("Not stopping."));
    await t.runner.cancel();
    await turn;
    expect(t.stopReasons()).toEqual(["cancelled"]);
    expect(t.lastState()?.state).toBe("idle");
    expect(t.runner.current).toBeNull();
    await t.send("back");
    expect(t.agentText()).toContain("Echo: back");
  });
});

describe("permission asks", () => {
  it("allow: approval allowed, diff on the step", async () => {
    const seen: Approval[] = [];
    const t = make(async (a) => {
      seen.push(a);
      return "allow";
    });
    await t.send("write notes.md");
    expect(seen[0]).toMatchObject({ source: "harness", conversationId: "c1", title: "Write notes.md", status: "waiting" });
    expect(seen[0]!.options.map((o) => o.kind)).toEqual(["allow_once", "allow_always", "reject_once"]);
    expect(seen[0]!.detail).toContain('"path": "notes.md"');
    expect(t.states()).toContain("needs_you");
    expect(t.items.get(seen[0]!.id)).toMatchObject({ status: "allowed" });
    const [tool] = t.steps().filter((s) => s.kind === "tool");
    expect(tool).toMatchObject({ status: "done", tool: "edit", diffs: [{ path: "notes.md", old: null, new: "hello\nworld\n", truncated: false }] });
    expect(t.agentText()).toBe("Wrote notes.md.");
  });

  it("deny: approval denied, step failed", async () => {
    const t = make(async () => "reject");
    await t.send("write notes.md");
    const approval = t.all().find((i) => i.type === "approval");
    expect(approval).toMatchObject({ status: "denied" });
    expect(t.steps().find((s) => s.kind === "tool")?.status).toBe("failed");
    expect(t.agentText()).toBe("Did not write notes.md.");
  });

  it("cancel while waiting: the ask answers cancelled, the turn ends cancelled", async () => {
    let aborted = false;
    const t = make(
      (_a, signal) =>
        new Promise(() => {
          signal.addEventListener("abort", () => (aborted = true));
        }),
    );
    const turn = t.send("write notes.md");
    await until(() => t.states().includes("needs_you"));
    await t.runner.cancel();
    await turn;
    expect(aborted).toBe(true);
    expect(t.all().find((i) => i.type === "approval")).toMatchObject({ status: "cancelled" });
    expect(t.stopReasons()).toEqual(["cancelled"]);
    expect(t.lastState()?.state).toBe("idle");
  });
});

describe("session setup", () => {
  it("reports options, applies choices (model first), sets an option", async () => {
    const t = make();
    await t.send("config", { choices: { thought_level: "high", model: "deep-2", mode: "plan" } });
    expect(t.agentText()).toBe("model=deep-2 effort=high mode=plan");
    const opts = t.events.filter((e) => e.type === "options").pop();
    expect(opts && opts.type === "options" && opts.options.map((o) => `${o.id}:${o.category}`)).toEqual(["model:model", "effort:thought_level", "__mode:mode"]);
    const after = await t.runner.setOption("model", "fast-1");
    expect(after.find((o) => o.id === "model")?.value).toBe("fast-1");
    await expect(t.runner.setOption("model", "nope")).rejects.toThrow("Model cannot be");
  });

  it("reuses the session while the stamp holds; a change starts a new one", async () => {
    const t = make();
    await t.send("one");
    const s1 = t.runner.current;
    await t.send("two");
    expect(t.runner.current).toBe(s1);
    await t.send("three", { choices: { model: "deep-2" } });
    expect(t.runner.current).not.toBe(s1);
  });

  it("sends the preamble on the first prompt only", async () => {
    const t = make();
    await t.send("lines", { preamble: "You are a test.\nBe short." });
    await t.send("lines", { preamble: "You are a test.\nBe short." });
    expect(t.agentText()).toBe("Prompt had 4 lines. | Prompt had 1 lines.");
  });

  it("one turn at a time per conversation", async () => {
    const t = make();
    await Promise.all([t.send("a"), t.send("b"), t.send("c")]);
    const order = t.events.flatMap((e) => (e.type === "turn.start" || e.type === "turn.end" ? [e.type] : []));
    expect(order).toEqual(["turn.start", "turn.end", "turn.start", "turn.end", "turn.start", "turn.end"]);
    expect(t.agentText()).toBe("Echo: a | Echo: b | Echo: c");
  });

  it("a missing binary says how to fix it", async () => {
    const t = make(undefined, { command: ["no-such-harness-binary-xyz", "acp"] });
    await t.send("hi");
    expect(t.lastState()?.error).toBe("Could not run `no-such-harness-binary-xyz acp`. Is Fake agent installed?");
  });

  it("start times out", async () => {
    const t = make(undefined, { command: [process.execPath, "-e", "setInterval(() => {}, 1000)"], startTimeoutMs: 400, stopGraceMs: 200 });
    await t.send("hi");
    expect(t.lastState()?.error).toBe("Fake agent took too long to start.");
  });

  it("cancel during a slow start kills the harness: idle, not stuck", async () => {
    const t = make(undefined, { command: [process.execPath, "-e", "setInterval(() => {}, 1000)"], startTimeoutMs: 20_000, stopGraceMs: 200 });
    const turn = t.send("hi");
    await until(() => t.runner.current !== null);
    await new Promise((r) => setTimeout(r, 200));
    const started = Date.now();
    await t.runner.cancel();
    await turn;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(t.lastState()?.state).toBe("idle");
    expect(t.steps().some((x) => x.title === "Could not answer")).toBe(false);
    expect(t.runner.current).toBeNull();
  });

  it("drains stderr and keeps the tail", async () => {
    const s = new AcpSession({ harness: fake, cwd: tmpdir(), conversationId: "c", onEvent: () => {}, approve: async () => null, tapDir: null });
    await s.start();
    await until(() => s.stderrTail.length > 0);
    expect(s.stderrTail).toContain("fake-agent ready");
    await s.stop();
    expect(s.alive).toBe(false);
  });

  it("tap logs the wire as JSONL with env and headers redacted", async () => {
    const dir = mkdtempSync(join(tmpdir(), "acp-tap-"));
    const t = make(undefined, { tapDir: dir });
    await t.send("hi", {
      mcpServers: [
        { name: "app", command: "node", args: [], env: [{ name: "APP_TOOL_TOKEN", value: "tok-secret-1" }] },
        { type: "http", name: "remote", url: "http://127.0.0.1:9/mcp", headers: [{ name: "Authorization", value: "Bearer tok-secret-2" }] },
      ],
    });
    expect(t.agentText()).toBe("Echo: hi");
    await t.runner.dispose();
    await until(() => readdirSync(dir).length > 0 && readFileSync(join(dir, readdirSync(dir)[0]!), "utf8").includes('"exit"'));
    const text = readFileSync(join(dir, readdirSync(dir)[0]!), "utf8");
    expect(text).not.toContain("tok-secret");
    const lines = text.trim().split("\n").map((l) => JSON.parse(l) as { dir: string; msg: { method?: string } });
    expect(lines[0]!.dir).toBe("start");
    expect(lines.at(-1)!.dir).toBe("exit");
    expect(lines.some((l) => l.dir === "in" && l.msg.method === "session/new")).toBe(true);
    expect(lines.some((l) => l.dir === "out" && l.msg.method === "session/update")).toBe(true);
  });
});

async function until(ok: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 25));
  }
}
