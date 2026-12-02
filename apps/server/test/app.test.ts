import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createDevSource, pickOption } from "../src/dev-events.ts";
import { Hub } from "../src/hub.ts";

process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";

const TOKEN = "test-token";
const auth = { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
const setup = () => {
  const hub = new Hub(createDevSource({ delayMs: 0 }));
  return { hub, app: createApp({ hub, token: TOKEN }) };
};
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  expect(ok()).toBe(true);
};

describe("server", () => {
  it("answers health without a token and refuses the API without one", async () => {
    const { app } = setup();
    expect(await (await app.request("/api/health")).json()).toEqual({ ok: true });
    expect((await app.request("/api/conversations")).status).toBe(401);
    expect((await app.request("/api/conversations", { headers: { Authorization: "Bearer nope" } })).status).toBe(401);
    expect((await app.request(`/api/conversations?token=${TOKEN}`)).status).toBe(200);
  });

  it("runs a turn, waits on an approval, and stores the items", async () => {
    const { app, hub } = setup();
    const c = (await (await app.request("/api/conversations", { method: "POST", headers: auth, body: "{}" })).json()) as { id: string };
    expect((await app.request(`/api/conversations/${c.id}/messages`, { method: "POST", headers: auth, body: JSON.stringify({ text: "please write the fix" }) })).status).toBe(202);
    await until(() => hub.approvals().length === 1);
    expect(hub.get(c.id)?.conversation.state).toBe("needs_you");
    const [approval] = (await (await app.request("/api/approvals", { headers: auth })).json()) as { id: string }[];
    expect((await app.request(`/api/approvals/${approval!.id}`, { method: "POST", headers: auth, body: JSON.stringify({ decision: "allow" }) })).status).toBe(200);
    await until(() => !hub.busy(c.id));
    const got = (await (await app.request(`/api/conversations/${c.id}`, { headers: auth })).json()) as { conversation: { title: string; state: string }; items: { type: string; status?: string }[]; messages: unknown[] };
    expect(got.conversation).toMatchObject({ title: "please write the fix", state: "idle" });
    expect(got.items.find((i) => i.type === "approval")?.status).toBe("allowed");
    expect(got.messages.length).toBeGreaterThan(5);
  });

  it("maps allow and deny to the harness's option kinds in order", () => {
    const options = [
      { id: "a", label: "Always", kind: "allow_always" as const },
      { id: "o", label: "Once", kind: "allow_once" as const },
      { id: "r", label: "No", kind: "reject_always" as const },
    ];
    expect(pickOption(options, "allow")?.id).toBe("o");
    expect(pickOption(options, "deny")?.id).toBe("r");
    expect(pickOption(options, "a")?.id).toBe("a");
    expect(pickOption(options, "maybe")).toBeUndefined();
  });

  it("cancels a waiting turn: the approval is cancelled and open steps fail", async () => {
    const { hub } = setup();
    const c = hub.create();
    const turn = hub.send(c.id, "ask first");
    await until(() => hub.approvals().length === 1);
    hub.cancel(c.id);
    await turn;
    const items = hub.get(c.id)!.items;
    expect(items.find((i) => i.type === "approval")).toMatchObject({ status: "cancelled" });
    expect(items.filter((i) => i.type === "step" && i.kind === "tool" && (i.status === "running" || i.status === "pending"))).toEqual([]);
  });

  it("deleting a running conversation ends its run as cancelled for its subscribers", async () => {
    const { hub } = setup();
    const c = hub.create();
    const seen: { type: string; stopReason?: string }[] = [];
    hub.subscribe(c.id, (e) => seen.push(e));
    const turn = hub.send(c.id, "ask first");
    await until(() => hub.approvals().length === 1);
    expect(hub.delete(c.id)).toBe(true);
    expect(seen.filter((e) => e.type === "turn.end")).toEqual([{ type: "turn.end", stopReason: "cancelled" }]);
    await turn;
    expect(seen.filter((e) => e.type === "turn.end")).toHaveLength(1);
    expect(hub.has(c.id)).toBe(false);
  });

  it("streams a turn as AG-UI events through the self-hosted CopilotKit runtime", async () => {
    const { app } = setup();
    const res = await app.request("/api/copilotkit/agent/acp/run", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ threadId: "t1", runId: "r1", messages: [{ id: "m1", role: "user", content: "fix it" }], tools: [], context: [], state: {}, forwardedProps: {} }),
    });
    expect(res.status).toBe(200);
    const types = (await res.text())
      .split("\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => (JSON.parse(l.slice(6)) as { type: string }).type);
    expect(types[0]).toBe("RUN_STARTED");
    expect(types.at(-1)).toBe("RUN_FINISHED");
    for (const t of ["REASONING_MESSAGE_CONTENT", "ACTIVITY_SNAPSHOT", "TOOL_CALL_ARGS", "TOOL_CALL_RESULT", "TEXT_MESSAGE_CONTENT"]) expect(types).toContain(t);
  }, 30_000);
});

describe("dependencies", () => {
  it("installs one @ag-ui/client (CopilotKit and the app share its types and runtime)", () => {
    const lock = readFileSync(new URL("../../../pnpm-lock.yaml", import.meta.url), "utf8");
    const variants = new Set(lock.match(/@ag-ui\/client@[\d.]+(\([^)]*\))?/g)?.map((v) => v.replace(/\)+$/, ")")));
    expect([...variants].filter((v) => v.includes("("))).toHaveLength(1);
  });
});
