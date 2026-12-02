// The whole server on the fake agent: a real ACP session per conversation, the app MCP server
// over stdio, the gate, capabilities on their stand-ins, settings and the events socket.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { defineTool } from "@polly-kit/app-tools";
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
  rmSync(`${dir}-workspace`, { recursive: true, force: true });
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

  it("ends a turn's waiting app tool ask when the turn ends without the user (harness crash)", async () => {
    const id = await newChat();
    await say(id, 'apptool notes_add {"text":"late"}');
    await until(() => runtime.hub.approvals().some((a) => a.conversationId === id && a.source === "app"));
    const ask = runtime.hub.approvals().find((a) => a.conversationId === id)!;
    runtime.source.runnerFor(id)!.current!.kill();
    await until(idle(id));
    expect(items(id).find((i) => i.id === ask.id)).toMatchObject({ status: "cancelled" });
    const late = await fetch(`${base}/api/approvals/${ask.id}`, { method: "POST", headers: auth, body: JSON.stringify({ decision: "allow" }) });
    expect(late.status).toBe(404);
    expect(items(id).some((i) => i.type === "message" && i.role === "agent" && i.text.includes("Added the note"))).toBe(false);
  }, 30_000);

  it("askWrites: saved, shown in GET /api/settings, and read by the gate on each call", async () => {
    runtime.registry.add(defineTool({ name: "notes_touch", description: "Marks the notes as seen.", input: runtime.registry.get("screen_state")!.input, risk: "write", run: async () => ({ text: "Touched the notes." }) }));
    const before = await call<{ askWrites: boolean; harness: string }>("/api/settings");
    expect(before.askWrites).toBe(false);

    const free = await newChat();
    await say(free, "apptool notes_touch");
    await until(idle(free));
    expect(items(free).some((i) => i.type === "approval")).toBe(false);
    expect(items(free).some((i) => i.type === "message" && i.text.includes("Touched the notes."))).toBe(true);

    const on = await call<{ askWrites: boolean }>("/api/settings", { method: "PUT", body: JSON.stringify({ askWrites: true }) });
    expect(on.askWrites).toBe(true);
    expect(JSON.parse(readFileSync(runtime.settings.path, "utf8")).askWrites).toBe(true);
    const asked = await newChat();
    await say(asked, "apptool notes_touch");
    await until(() => runtime.hub.approvals().some((a) => a.conversationId === asked));
    expect(runtime.hub.approvals().find((a) => a.conversationId === asked)).toMatchObject({ source: "app", title: "Allow notes_touch?" });
    await call(`/api/conversations/${asked}/cancel`, { method: "POST" });
    await until(idle(asked));

    // A change that does not name a field leaves it alone.
    await call("/api/settings", { method: "PUT", body: JSON.stringify({ harness: "fake" }) });
    expect((await call<{ askWrites: boolean }>("/api/settings", { method: "PUT", body: JSON.stringify({ keys: { ZEP_API_KEY: null } }) })).askWrites).toBe(true);
    expect(runtime.settings.harness).toBe("fake");
    const off = await call<{ askWrites: boolean }>("/api/settings", { method: "PUT", body: JSON.stringify({ askWrites: false }) });
    expect(off.askWrites).toBe(false);
    const bad = await fetch(`${base}/api/settings`, { method: "PUT", headers: auth, body: JSON.stringify({ askWrites: "yes" }) });
    expect(bad.status).toBe(400);
    runtime.registry.remove("notes_touch");
  }, 60_000);

  it("keeps every capability folder's keys out of the harness env, listed or not", async () => {
    const secrets = runtime.host.secrets();
    // Only memory and sandbox are listed here; the browser, phone and voice keys still count.
    for (const k of ["BROWSERBASE_API_KEY", "TWILIO_AUTH_TOKEN", "TWILIO_ACCOUNT_SID", "ELEVENLABS_API_KEY", "MEM0_API_KEY", "DAYTONA_API_KEY"]) expect(secrets).toContain(k);
    const id = await newChat();
    const env = runtime.setup(id).env!;
    for (const k of [...secrets, "APP_TOKEN"]) expect(env[k]).toBeUndefined();
  });

  it("puts the agent's folder next to the data folder, not inside it", () => {
    expect(runtime.workdir).toBe(`${dir}-workspace`);
    expect(existsSync(runtime.workdir)).toBe(true);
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

describe("saved conversations", () => {
  const bare = (data: string) => createRuntime({ token: TOKEN, dataDir: data, env: { ...process.env, APP_DEFAULT_HARNESS: "fake" }, config: { name: "Bare", capabilities: [], defaultHarness: "fake" }, session: { tapDir: null } });
  const agentSaid = (r: Runtime, id: string) => r.hub.get(id)!.items.filter((i) => i.type === "message" && i.role === "agent").map((i) => (i.type === "message" ? i.text : "")).join(" | ");
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pk-saved-"));
  });
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("saves a chat user-only, restores it idle after a restart and loads its session", async () => {
    const data = join(root, "a");
    const first = await bare(data);
    const c = first.hub.create();
    await first.hub.send(c.id, "reply hello there");
    await first.close();
    const file = first.store.file(c.id);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { conversation: { title: string }; messages: { role: string }[]; session?: { harness: string; sessionId: string } };
    expect(saved.conversation.title).toBe("reply hello there");
    expect(saved.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(saved.session).toMatchObject({ harness: "fake" });
    expect(saved.session!.sessionId.startsWith("fake-")).toBe(true);

    const second = await bare(data);
    try {
      expect(second.hub.list().map((x) => x.id)).toEqual([c.id]);
      expect(second.hub.get(c.id)!.conversation.state).toBe("idle");
      expect(agentSaid(second, c.id)).toContain("Echo: reply hello there");
      await second.hub.send(c.id, "reply again");
      // Loaded: the agent's replayed history is not shown twice, and no "starts fresh" note.
      expect(agentSaid(second, c.id)).toContain("Echo: reply again");
      expect(agentSaid(second, c.id)).not.toContain("replayed");
      expect(second.hub.get(c.id)!.items.some((i) => i.type === "step" && i.title === "The agent starts fresh")).toBe(false);
      expect(second.source.runnerFor(c.id)!.current!.resumed).toBe(true);
    } finally {
      await second.close();
    }
  }, 30_000);

  it("starts fresh with a visible note when the old session cannot be loaded", async () => {
    const data = join(root, "b");
    const first = await bare(data);
    const c = first.hub.create();
    await first.hub.send(c.id, "reply one");
    await first.close();
    const file = first.store.file(c.id);
    const saved = JSON.parse(readFileSync(file, "utf8")) as { session: { sessionId: string } };
    saved.session.sessionId = "gone-1";
    writeFileSync(file, JSON.stringify(saved));

    const second = await bare(data);
    try {
      await second.hub.send(c.id, "reply two");
      const notes = second.hub.get(c.id)!.items.filter((i) => i.type === "step" && i.kind === "note" && i.title === "The agent starts fresh");
      expect(notes).toHaveLength(1);
      expect(second.source.runnerFor(c.id)!.current!.resumed).toBe(false);
      await second.hub.send(c.id, "reply three");
      expect(second.hub.get(c.id)!.items.filter((i) => i.type === "step" && i.title === "The agent starts fresh")).toHaveLength(1);
    } finally {
      await second.close();
    }
  }, 30_000);

  it("brings a chat that was mid-turn back idle, without its waiting asks", async () => {
    const data = join(root, "c");
    mkdirSync(join(data, "conversations"), { recursive: true });
    const at = Date.now();
    const conversation = { id: "mid-turn", title: "Mid turn", harness: "fake", state: "needs_you", error: "x", options: [], createdAt: at };
    const items = [
      { type: "message", id: "m1", role: "user", text: "write a.md", streaming: false, at },
      { type: "message", id: "m2", role: "agent", text: "Writ", streaming: true, at },
      { type: "step", id: "tool-1", kind: "tool", tool: "edit", title: "Write a.md", status: "running", at },
      { type: "approval", id: "apr-x1", conversationId: "mid-turn", source: "harness", title: "Write a.md", options: [], status: "waiting", at },
      { type: "approval", id: "apr-x0", conversationId: "mid-turn", source: "harness", title: "Read b.md", options: [], status: "allowed", at },
    ];
    writeFileSync(join(data, "conversations", "mid-turn.json"), JSON.stringify({ version: 1, conversation, items, messages: [] }));
    writeFileSync(join(data, "conversations", "broken.json"), "{ not json");
    const r = await bare(data);
    try {
      expect(r.hub.list().map((x) => x.id)).toEqual(["mid-turn"]);
      const got = r.hub.get("mid-turn")!;
      expect(got.conversation.state).toBe("idle");
      expect(got.conversation.error).toBeUndefined();
      expect(r.hub.approvals()).toEqual([]);
      expect(got.items.map((i) => i.id)).toEqual(["m1", "m2", "tool-1", "apr-x0"]);
      expect(got.items.find((i) => i.id === "m2")).toMatchObject({ streaming: false });
      expect(got.items.find((i) => i.id === "tool-1")).toMatchObject({ status: "failed" });
    } finally {
      await r.close();
    }
  });

  it("deleting a chat deletes its file", async () => {
    const data = join(root, "d");
    const r = await bare(data);
    try {
      const c = r.hub.create();
      r.store.flush();
      expect(existsSync(r.store.file(c.id))).toBe(true);
      r.hub.delete(c.id);
      r.store.flush();
      expect(existsSync(r.store.file(c.id))).toBe(false);
    } finally {
      await r.close();
    }
    const again = await bare(data);
    expect(again.hub.list()).toEqual([]);
    await again.close();
  });
});

describe("data folder", () => {
  it("is made user-only", async () => {
    const root = mkdtempSync(join(tmpdir(), "pk-data-"));
    const data = join(root, "nested", "data");
    const r = await createRuntime({ token: TOKEN, dataDir: data, env: { ...process.env, APP_WORKDIR: "" }, config: { name: "Bare", capabilities: [], defaultHarness: "fake" }, session: { tapDir: null } });
    try {
      if (process.platform !== "win32") expect(statSync(data).mode & 0o777).toBe(0o700);
      expect(r.workdir).toBe(`${data}-workspace`);
    } finally {
      await r.close();
      rmSync(root, { recursive: true, force: true });
    }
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
