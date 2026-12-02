import { existsSync, readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { build } from "../src/build.ts";
import { fakeRepo } from "./helpers.ts";

const { env } = fakeRepo();
const app = build({ env });
afterAll(() => app.ctx.shutdown());

describe("scenario runner on the stand-in server", () => {
  it("runs the shipped agent scenarios, skips panels the app lacks, writes report.json and junit.xml", async () => {
    const out = await app.tools.call("scenario_run", {});
    const r = out.json as { ok: boolean; report: string; junit: string; scenarios: Array<{ id: string; ok: boolean; failed?: string }>; skipped: Array<{ id: string; why: string }> };
    expect(r.scenarios.filter((s) => !s.ok).map((s) => `${s.id}: ${s.failed}`)).toEqual([]);
    expect(r.scenarios.map((s) => s.id).sort()).toEqual(["app-tool-notes", "approval-allow", "cancel-slow", "first-run-chat", "tour-allow", "tour-reject"]);
    expect(r.skipped.find((s) => s.id === "panel-memory")?.why).toMatch(/not added to the app/);
    expect(r.skipped.find((s) => s.id === "panel-voice")?.why).toMatch(/not in capabilities/);
    expect(out.ok).toBe(true);
    expect(JSON.parse(readFileSync(r.report, "utf8")).ok).toBe(true);
    const junit = readFileSync(r.junit, "utf8");
    expect(junit).toMatch(/<testsuite name="app-dev scenarios" tests="12" failures="0" skipped="6"/);
    // The run started the stack, so it stopped it again.
    expect(app.stack.running()).toEqual([]);
  });

  it("names a failing step in words", async () => {
    await app.tools.call("stack_up", { parts: ["server"] });
    const sent = await app.tools.call("agent_send", { text: "hello" });
    expect(sent.json).toMatchObject({ ended: true, reply: "Echo: hello", state: "idle" });
    const status = await app.tools.call("stack_status");
    expect(status.json).toMatchObject({ standins: { on: ["memory", "harness"], off: [] } });
    // The token never shows in a result, but the logs saw the server start.
    expect(JSON.stringify(status.json)).not.toMatch(/APP_TOKEN=\w/);
    const logs = await app.tools.call("logs", { source: "server" });
    expect((logs.json as { lines: Array<{ text: string }> }).lines.map((l) => l.text).join("\n")).toMatch(/stand-ins: all harness: fake/);
    const bad = await app.tools.call("approval_answer", { id: "apr-999", decision: "allow" });
    expect(bad).toMatchObject({ ok: false });
    expect(bad.error).toMatch(/No waiting ask apr-999/);
    const down = await app.tools.call("stack_down");
    expect(down.json).toMatchObject({ stopped: ["server"] });
    expect(existsSync(app.ctx.run().acp)).toBe(true);
  });
});
