// The MCP relay: a remote MCP server whose key the server keeps (Glen). The harness gets a local
// URL and its session's tool token; the key is added on the way out and never reaches the agent.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { harnessServers } from "../src/capabilities.ts";
import { parseRelayPath, relay, relayPath } from "../src/mcp-relay.ts";
import { createRuntime, type Runtime } from "../src/runtime.ts";

process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";

const SECRET = "glen-secret-123";
const BASE = "http://127.0.0.1:8799";

type Seen = { url: string; init: RequestInit & { headers: Headers } };
const stubFetch = (seen: Seen[], answer: () => Response = () => new Response('{"jsonrpc":"2.0","id":1,"result":{}}', { headers: { "content-type": "application/json", "mcp-session-id": "s-1", "set-cookie": "x=1" } })) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init as Seen["init"] });
    return answer();
  }) as typeof fetch;

describe("relay paths", () => {
  it("round-trips capability and server names, and nothing deeper", () => {
    expect(parseRelayPath(relayPath("memory", "glen"))).toEqual({ capability: "memory", name: "glen" });
    expect(parseRelayPath("/api/mcp-relay/memory/glen/extra")).toBeNull();
    expect(parseRelayPath("/api/tools/x")).toBeNull();
  });
});

describe("harness entries", () => {
  it("gives the harness a local URL and the tool token for a server with secret headers", () => {
    const [plain, relayed] = harnessServers(
      "memory",
      [
        { name: "docs", type: "http", url: "https://example.com/mcp", headers: { "x-team": "a" } },
        { name: "glen", type: "http", url: "https://mcp.tryglen.com/mcp", secretHeaders: { "x-api-key": SECRET } },
      ],
      { baseUrl: BASE, token: "tool-token" },
    );
    expect(plain).toEqual({ type: "http", name: "docs", url: "https://example.com/mcp", headers: [{ name: "x-team", value: "a" }] });
    expect(relayed).toEqual({ type: "http", name: "glen", url: `${BASE}/api/mcp-relay/memory/glen`, headers: [{ name: "Authorization", value: "Bearer tool-token" }] });
    expect(JSON.stringify(relayed)).not.toContain(SECRET);
  });
});

describe("relay()", () => {
  const target = { url: "https://mcp.tryglen.com/mcp", headers: { "x-api-key": SECRET } };

  it("forwards MCP headers and the body, adds the secret, and drops the caller's token and cookies", async () => {
    const seen: Seen[] = [];
    const req = new Request(`${BASE}/api/mcp-relay/memory/glen`, {
      method: "POST",
      headers: { authorization: "Bearer tool-token", cookie: "a=b", "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-session-id": "s-1", "x-api-key": "from-the-agent" },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    });
    const res = await relay(req, target, stubFetch(seen));
    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toBe("s-1");
    expect(res.headers.get("set-cookie")).toBeNull();
    const sent = seen[0]!;
    expect(sent.url).toBe(target.url);
    expect(sent.init.redirect).toBe("error");
    expect(sent.init.headers.get("x-api-key")).toBe(SECRET); // the agent can't override it
    expect(sent.init.headers.get("authorization")).toBeNull();
    expect(sent.init.headers.get("cookie")).toBeNull();
    expect(sent.init.headers.get("mcp-session-id")).toBe("s-1");
    expect(new TextDecoder().decode(sent.init.body as ArrayBuffer)).toContain("tools/list");
  });

  it("refuses other methods, plain http targets, and hides upstream errors", async () => {
    expect((await relay(new Request(`${BASE}/x`, { method: "PUT" }), target, stubFetch([]))).status).toBe(405);
    expect((await relay(new Request(`${BASE}/x`), { url: "http://mcp.tryglen.com/mcp", headers: {} }, stubFetch([]))).status).toBe(502);
    const broken = (async () => {
      throw new Error(`failed with ${SECRET}`);
    }) as typeof fetch;
    const res = await relay(new Request(`${BASE}/x`), target, broken);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain(SECRET);
  });
});

describe("Glen through the runtime", () => {
  let dir: string;
  let runtime: Runtime;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "pk-relay-"));
    const env = { ...process.env, APP_DEFAULT_HARNESS: "fake", APP_STANDINS: "", GLEN_API_KEY: SECRET, GLEN_ORG_ID: "org-1" };
    runtime = await createRuntime({ token: "app-token", dataDir: join(dir, "data"), env, config: { name: "Relay", capabilities: ["memory"], defaultHarness: "fake" }, session: { tapDir: null } });
    runtime.setBaseUrl(BASE);
    await runtime.updateSettings({ providers: { memory: "glen" } }); // file memory comes first otherwise
  });
  afterAll(async () => {
    await runtime.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("never puts the Glen key in the harness's env or session/new, and relays with it", async () => {
    expect(runtime.host.loaded.get("memory")?.provider).toBe("glen");
    const c = runtime.hub.create();
    const setup = runtime.setup(c.id);
    expect(JSON.stringify(setup)).not.toContain(SECRET);
    expect(setup.env?.GLEN_API_KEY).toBeUndefined();
    const glen = setup.mcpServers!.find((m) => m.name === "glen") as { url: string; headers: { name: string; value: string }[] };
    expect(glen.url).toBe(`${BASE}/api/mcp-relay/memory/glen`);
    const token = glen.headers.find((h) => h.name === "Authorization")!.value;

    const seen: Seen[] = [];
    const ok = await runtime.relayRequest(new Request(glen.url, { method: "POST", headers: { authorization: token, "content-type": "application/json" }, body: "{}" }), stubFetch(seen));
    expect(ok.status).toBe(200);
    expect(seen[0]!.init.headers.get("x-api-key")).toBe(SECRET);
    expect(seen[0]!.init.headers.get("x-glen-org-id")).toBe("org-1");

    const wrong = await runtime.relayRequest(new Request(glen.url, { method: "POST", headers: { authorization: "Bearer app-token" }, body: "{}" }), stubFetch([]));
    expect(wrong.status).toBe(401); // the app token is not a tool token
    const missing = await runtime.relayRequest(new Request(`${BASE}/api/mcp-relay/memory/nope`, { method: "POST", headers: { authorization: token }, body: "{}" }), stubFetch([]));
    expect(missing.status).toBe(404);
  });

  it("is routed ahead of the app token: the tool token gets in, the app token and other sites don't", async () => {
    const app = createApp({ hub: runtime.hub, token: "app-token", runtime });
    const c = runtime.hub.create();
    const glen = runtime.setup(c.id).mcpServers!.find((m) => m.name === "glen") as { headers: { name: string; value: string }[] };
    const token = glen.headers[0]!.value;
    const path = "/api/mcp-relay/memory/nope"; // a valid token on an unknown server: 404, no network
    expect((await app.request(path, { method: "POST", headers: { authorization: token }, body: "{}" })).status).toBe(404);
    expect((await app.request(path, { method: "POST", headers: { authorization: "Bearer app-token" }, body: "{}" })).status).toBe(401);
    expect((await app.request(path, { method: "POST", headers: { authorization: token, origin: "https://evil.example" }, body: "{}" })).status).toBe(403);
  });
});
