// The server process: 127.0.0.1 only, a per-launch token, one ready line on stdout.
//   APP_PORT   port to listen on (0 or unset: a free port)
//   APP_TOKEN  the token pages and shells send; a random one is made when unset

// CopilotKit's runtime reports usage unless told not to. This app keeps everything local.
process.env.COPILOTKIT_TELEMETRY_DISABLED ??= "true";
process.env.DO_NOT_TRACK ??= "1";

import { randomBytes } from "node:crypto";
import { serve } from "@hono/node-server";
import { createDevSource } from "./dev-events.ts";
import { Hub } from "./hub.ts";

const { createApp } = await import("./app.ts");

const token = process.env.APP_TOKEN || randomBytes(24).toString("base64url");
const port = Number(process.env.APP_PORT ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`APP_PORT must be a port number, not "${process.env.APP_PORT}".`);

// shortcut: the scripted source stands in for the ACP session until packages/acp lands; then
// the hub gets an AcpSession-backed source and this stays for dev and tests.
const hub = new Hub(createDevSource());
const app = createApp({ hub, token });

const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port }, (info) => {
  console.log(`APP_SERVER_READY port=${info.port}`);
  if (!process.env.APP_TOKEN) console.log(`Token for this launch: ${token}`);
});

const stop = () => server.close(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
