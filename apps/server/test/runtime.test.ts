// The whole server on the fake agent: a real ACP session per conversation, the app MCP server
// over stdio, the gate, capabilities on their stand-ins, settings and the events socket.

import { mkdtempSync, rmSync, statSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { REAL_KEYS } from "../../../vitest.setup.ts";
import { createApp } from "../src/app.ts";
import { loadManifest } from "../src/capabilities.ts";
import { createRuntime, type Runtime } from "../src/runtime.ts";
import { attachSockets } from "../src/sockets.ts";

process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";

const TOKEN = "test-token";
const auth = { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
let dir: string;
let runtime: Runtime;
let server: Server;
let base: string;
let detach: () => void;

const until = async (ok: () => boolean, ms = 20_000) => {
  const t = Date.now();
  while (!ok() && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 20));
  expect(ok()).toBe(true);
};
const call = async <T = unknown>(path: string, init: RequestInit = {}): Promise<T> => {
  const res = await fetch(`${base}${path}`, { ...init, headers: auth });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
};
const newChat = async () => (await call<{ id: string }>("/api/conversations", { method: "POST", body: "{}" })).id;
const say = (id: string, text: string) => call(`/api/conversations/${id}/messages`, { method: "POST", body: JSON.stringify({ text }) });
const items = (id: string) => runtime.hub.get(id)!.items;
const idle = (id: string) => () => !runtime.hub.busy(id);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pk-server-"));
  const env = { ...process.env, APP_DEFAULT_HARNESS: "fake", APP_STANDINS: "all" };
  runtime = await createRuntime({ token: TOKEN, dataDir: dir, env, config: { name: "Test App", capabilities: ["memory", "sandbox"], defaultHarness: "fake" }, session: { tapDir: null } });
  const app = createApp({ hub: runtime.hub, token: TOKEN, runtime });
  server = await new Promise<Server>((resolve) => {
    const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => resolve(s as Server)) as Server;
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  runtime.setBaseUrl(base);
  detach = attachSockets(server, { hub: runtime.hub, host: runtime.host, token: TOKEN });
}, 30_000);

afterAll(async () => {
  detach?.();
  await runtime?.close();
  await new Promise((r) => server?.close(r));
  rmSync(dir, { recursive: true, force: true });
});

describe("server on the fake agent", () => {
  it("lists the fake agent as the default and Kiro first", async () => {
    const hs = await call<{ id: string; isDefault: boolean; installed: boolean }[]>("/api/harnesses");
    expect(hs[0]!.id).toBe("kiro");
    expect(hs.find((h) => h.isDefault)?.id).toBe("fake");
  });

  it("streams a turn as AG-UI events from a real ACP session", async () => {
    const res = await fetch(`${base}/api/copilotkit/agent/acp/run`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ threadId: "t-agui", runId: "r1", messages: [{ id: "m1", role: "user", content: "tool" }], tools: [], context: [], state: {}, forwardedProps: {} }),
    });
    const types = (await res.text())
      .split("\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => (JSON.parse(l.slice(6)) as { type: string }).type);
    expect(types[0]).toBe("RUN_STARTED");
    expect(types.at(-1)).toBe("RUN_FINISHED");
    for (const t of ["TOOL_CALL_START", "TOOL_CALL_RESULT", "TEXT_MESSAGE_CONTENT"]) expect(types).toContain(t);
  }, 30_000);

  it("sends the capabilities' preamble with the first prompt", async () => {
    const id = await newChat();
    await say(id, "lines");
    await until(idle(id));
    const reply = items(id).find((i) => i.type === "message" && i.role === "agent");
    expect(reply?.type === "message" && Number(/had (\d+) lines/.exec(reply.text)?.[1])).toBeGreaterThan(3);
  }, 30_000);

  it("waits on a harness ask, then writes once allowed", async () => {
    const id = await newChat();
    await say(id, "write notes.md");
    await until(() => runtime.hub.approvals().some((a) => a.conversationId === id));
    expect(runtime.hub.get(id)!.conversation.state).toBe("needs_you");
    const [ask] = runtime.hub.approvals().filter((a) => a.conversationId === id);
    expect(ask!.source).toBe("harness");
    await call(`/api/approvals/${ask!.id}`, { method: "POST", body: JSON.stringify({ decision: "allow" }) });
    await until(idle(id));
    expect(items(id).find((i) => i.type === "approval")).toMatchObject({ status: "allowed" });
    expect(items(id).some((i) => i.type === "message" && i.text.includes("Wrote notes.md."))).toBe(true);
  }, 30_000);

  it("cancels a slow turn", async () => {
    const id = await newChat();
    await say(id, "slow");
    await until(() => runtime.hub.get(id)!.conversation.state === "working" && !!runtime.source.runnerFor(id)?.current?.alive);
    const t = Date.now();
    await call(`/api/conversations/${id}/cancel`, { method: "POST" });
    await until(idle(id), 5000);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(runtime.hub.get(id)!.conversation.state).toBe("idle");
  }, 30_000);

  it("calls notes_add through the real app MCP server: the harness's own ask is answered, the gate's card waits", async () => {
    const id = await newChat();
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/events?token=${TOKEN}`);
    const seen: { type: string; conversationId?: string }[] = [];
    ws.on("message", (d) => seen.push(JSON.parse(String(d))));
    await new Promise((r) => ws.once("open", r));

    await say(id, 'apptool notes_add {"text":"buy milk"}');
    await until(() => runtime.hub.approvals().some((a) => a.conversationId === id));
    const asks = runtime.hub.approvals().filter((a) => a.conversationId === id);
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ source: "app", card: "tool.notes_add", title: "Allow notes_add?" });
    await call(`/api/approvals/${asks[0]!.id}`, { method: "POST", body: JSON.stringify({ decision: "allow" }) });
    await until(idle(id));
    const all = items(id);
    expect(all.filter((i) => i.type === "approval").map((a) => a.type === "approval" && a.source)).toEqual(["app"]);
    expect(all.find((i) => i.type === "step" && i.kind === "tool")).toMatchObject({ tool: "app_notes_add", status: "done" });
    expect(all.some((i) => i.type === "message" && i.text.includes("Added the note"))).toBe(true);
    expect(seen.some((e) => e.type === "approval")).toBe(true);
    expect(seen.some((e) => e.type === "item" && e.conversationId === id)).toBe(true);
    ws.close();
  }, 30_000);

  it("refuses a page from another site, even with the token", async () => {
    const res = await fetch(`${base}/api/conversations`, { headers: { ...auth, Origin: "https://example.com" } });
    expect(res.status).toBe(403);
  });

  it("refuses the tool routes without the session tool token", async () => {
    const res = await fetch(`${base}/api/tools/notes_add`, { method: "POST", headers: auth, body: JSON.stringify({ input: { text: "x" } }) });
    expect(res.status).toBe(401);
  });

  it("mounts capability routes under /cap/<id>/ behind the token", async () => {
    expect((await fetch(`${base}/cap/memory/info`)).status).toBe(401);
    const info = await call<{ provider: string }>("/cap/memory/info");
    expect(info.provider).toBe("file"); // the memory stand-in is the file memory
    expect(await call<{ provider: string }>("/cap/sandbox/status")).toEqual({ provider: "standin" });
  });

  it("saves a key in a user-only file and never returns it", async () => {
    const view = await call<{ capabilities: { id: string; provider: string; providers: { keys: { name: string; hasKey: boolean; source: string }[] }[] }[] }>("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ keys: { MEM0_API_KEY: "m0-secret-value" } }),
    });
    expect(JSON.stringify(view)).not.toContain("m0-secret-value");
    const key = view.capabilities.find((c) => c.id === "memory")!.providers.flatMap((p) => p.keys).find((k) => k.name === "MEM0_API_KEY");
    expect(key).toEqual({ name: "MEM0_API_KEY", hasKey: true, source: "settings" });
    // Stand-ins stay forced in tests, whatever is saved.
    expect(view.capabilities.find((c) => c.id === "memory")!.provider).toBe("standin");
    if (process.platform !== "win32") expect(statSync(runtime.settings.path).mode & 0o777).toBe(0o600);
    const bad = await fetch(`${base}/api/settings`, { method: "PUT", headers: auth, body: JSON.stringify({ keys: { PATH: "x" } }) });
    expect(bad.status).toBe(400);
  });

  it("removes a deleted conversation's sandbox", async () => {
    const id = await newChat();
    const sandbox = runtime.host.loaded.get("sandbox")!.adapter as { run(c: string, cmd: string): Promise<unknown>; active(c: string): boolean };
    await sandbox.run(id, "pwd");
    expect(sandbox.active(id)).toBe(true);
    await fetch(`${base}/api/conversations/${id}`, { method: "DELETE", headers: auth });
    await until(() => !sandbox.active(id), 2000);
  });
});

describe("test guard", () => {
  it("covers every capability secret", async () => {
    for (const id of ["browser", "integrations", "memory", "phone", "sandbox", "voice"]) {
      const m = await loadManifest(id);
      if (!m) continue;
      for (const s of m.secrets) expect(REAL_KEYS).toContain(s);
    }
  });
});
