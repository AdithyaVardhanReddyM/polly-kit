// The server process: 127.0.0.1 only, a per-launch token, one ready line on stdout.
//   APP_PORT      port to listen on (0 or unset: a free port)
//   APP_TOKEN     the token pages and shells send; a random one is made when unset
//   APP_DATA_DIR  where settings and capability data live (default: the OS app-data folder)
//   APP_WORKDIR   the agent's working folder (default: <data>-workspace, next to the data folder)
//   APP_WEB_DIR   the built web app served at / (default: apps/web/dist, when built)
// The repo's .env is read first (a variable set in the shell wins).

import { loadDotEnv } from "./dotenv.ts";

loadDotEnv();

// CopilotKit's runtime reports usage unless told not to. This app keeps everything local.
process.env.COPILOTKIT_TELEMETRY_DISABLED ??= "true";
process.env.DO_NOT_TRACK ??= "1";

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createRuntime } from "./runtime.ts";
import { attachSockets } from "./sockets.ts";

const { createApp } = await import("./app.ts");

const token = process.env.APP_TOKEN || randomBytes(24).toString("base64url");
const port = Number(process.env.APP_PORT ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`APP_PORT must be a port number, not "${process.env.APP_PORT}".`);

const runtime = await createRuntime({ token });
const webDir = process.env.APP_WEB_DIR || fileURLToPath(new URL("../../web/dist/", import.meta.url));
const app = createApp({ hub: runtime.hub, token, runtime, webDir });
const servesWeb = existsSync(join(webDir, "index.html"));

const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, (info) => {
  runtime.setBaseUrl(`http://127.0.0.1:${info.port}`);
  console.log(`APP_SERVER_READY port=${info.port}`);
  const harness = runtime.harnesses().find((h) => h.isDefault);
  console.log(`Agent: ${harness?.name ?? "none"}. Capabilities: ${[...runtime.host.loaded.values()].map((c) => `${c.id} (${c.provider})`).join(", ") || "none"}.`);
  for (const p of runtime.host.problems.values()) console.log(p);
  if (!process.env.APP_TOKEN) {
    console.log(`Token for this launch: ${token}`);
    if (servesWeb) console.log(`Open http://127.0.0.1:${info.port}/?token=${token}`);
  }
}) as Server;
const detach = attachSockets(server, { hub: runtime.hub, host: runtime.host, token });

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  detach();
  void runtime.close().finally(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 8000).unref();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

