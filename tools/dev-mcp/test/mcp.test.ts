import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeRepo } from "./helpers.ts";

const TOOLS = ["acp_log", "agent_cancel", "agent_events", "agent_send", "approval_answer", "approvals_list", "do", "harness_check", "logs", "page_close", "page_open", "scenario_list", "scenario_run", "screenshot", "stack_down", "stack_status", "stack_up", "state"];

let client: Client;

beforeAll(async () => {
  const { env } = fakeRepo();
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", import.meta.resolve("tsx"), join(import.meta.dirname, "..", "src", "main.ts")],
      env: { ...(env as Record<string, string>), APP_DEV_STANDINS_ONLY: "1" },
      stderr: "ignore",
    }),
  );
}, 30_000);

afterAll(() => client?.close());

describe("app-dev over stdio", () => {
  it("lists every tool", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
  });

  it("answers a call with short JSON, and a refusal as words", async () => {
    const status = await client.callTool({ name: "stack_status", arguments: {} });
    expect(status.isError).toBeFalsy();
    expect(JSON.parse((status.content[0] as { text: string }).text).parts).toEqual([
      { name: "server", state: "stopped" },
      { name: "web", state: "stopped" },
    ]);
    const refused = await client.callTool({ name: "stack_up", arguments: { standins: { off: ["memory"] } } });
    expect(refused.isError).toBe(true);
    expect(JSON.parse((refused.content[0] as { text: string }).text)).toMatchObject({ ok: false, error: expect.stringMatching(/APP_ALLOW_REAL=1/) });
  });
});
