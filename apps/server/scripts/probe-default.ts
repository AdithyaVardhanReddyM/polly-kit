// Probe the default harness the way the server starts it: the app MCP server and capability
// MCP servers attached, the app's choices applied. initialize + session/new only: no prompt,
// no model spend.   pnpm --filter @polly-kit/server exec tsx scripts/probe-default.ts
process.env.COPILOTKIT_TELEMETRY_DISABLED ??= "true";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { AcpSession } from "@polly-kit/acp";
import { createApp } from "../src/app.ts";
import { createRuntime } from "../src/runtime.ts";

const dir = mkdtempSync(join(tmpdir(), "pk-probe-"));
const runtime = await createRuntime({ token: "probe", dataDir: dir });
const app = createApp({ hub: runtime.hub, token: "probe", runtime });
const server = await new Promise<Server>((r) => {
  const s = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, () => r(s as Server)) as Server;
});
runtime.setBaseUrl(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
let toolCalls = 0;
const before = runtime.tools.handle;
runtime.tools.handle = (req) => (new URL(req.url).pathname === "/api/tools" && toolCalls++, before(req));

const harness = runtime.harnesses().find((h) => h.isDefault)!;
const conversation = runtime.hub.create();
const setup = runtime.setup(conversation.id);
const session = new AcpSession({ ...setup, cwd: runtime.workdir, conversationId: conversation.id, onEvent: () => {}, approve: async () => null, tapDir: null });
const t0 = Date.now();
try {
  await session.start();
  await new Promise((r) => setTimeout(r, 12000)); // the harness lists the app's tools after session/new
  console.log(JSON.stringify({
    default: harness.id,
    sessionNew: "ok",
    ms: Date.now() - t0,
    mcpServers: setup.mcpServers?.map((m) => m.name),
    appToolListCalls: toolCalls,
    options: session.options.map((o) => `${o.id}=${o.value}`),
  }, null, 2));
} catch (e) {
  console.log(JSON.stringify({ default: harness.id, sessionNew: "failed", error: String(e), stderr: session.stderrTail }, null, 2));
} finally {
  await session.stop();
  await runtime.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
