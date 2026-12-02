// app-dev: a dev-only stdio MCP server for the coding agent. Started with
// `pnpm --dir tools/dev-mcp start`. Never part of a build or the app.
// Stdout is the MCP channel: log with ctx.log or stderr, never console.log.

import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { build } from "./build.ts";
import { installExitHook } from "./stack/spawn.ts";

console.log = console.error;
console.info = console.error;

const { ctx, tools } = build();
installExitHook();

let closing = false;
async function shutdown(code: number): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    await ctx.shutdown();
  } finally {
    process.exit(code);
  }
}
process.on("SIGINT", () => void shutdown(130));
process.on("SIGTERM", () => void shutdown(143));
process.on("SIGHUP", () => void shutdown(129));
// The client went away: stop everything app-dev started, then exit.
process.stdin.on("end", () => void shutdown(0));

serveStdio(() => {
  const server = new McpServer({ name: "app-dev", version: "0.1.0" }, { capabilities: { tools: {} } });
  tools.registerOn(server);
  return server;
});
process.stderr.write("app-dev: ready on stdio\n");
