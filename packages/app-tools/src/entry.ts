import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

export interface AppToolSession {
  /** Server base URL, e.g. http://127.0.0.1:4317 */
  url: string;
  /** Per-session tool token (not APP_TOKEN). */
  token: string;
  conversationId: string;
}

/** ACP `session/new` stdio MCP server entry. */
export interface StdioMcpEntry {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const MCP_SERVER_PATH = path.join(here, "mcp-server.ts");

/** The tsx ESM loader as a file URL, so the entry runs from any cwd without a build. */
function tsxLoader(): string {
  const require = createRequire(import.meta.url);
  const pkg = require.resolve("tsx/package.json");
  return pathToFileURL(path.join(path.dirname(pkg), "dist", "loader.mjs")).href;
}

export function appMcpServerEntry(session: AppToolSession): StdioMcpEntry {
  return {
    name: "app",
    command: process.execPath,
    args: ["--import", tsxLoader(), MCP_SERVER_PATH],
    env: [
      { name: "APP_TOOL_URL", value: session.url },
      { name: "APP_TOOL_TOKEN", value: session.token },
      { name: "APP_CONVERSATION_ID", value: session.conversationId },
    ],
  };
}
