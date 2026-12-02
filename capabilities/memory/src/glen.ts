// Glen: a team memory for coding agents, shipped as a remote MCP server (no SDK, no REST API).
// Docs: https://tryglen.com/docs/mcp (checked 2026-12-02).
//
// The harness session gets Glen's server in `session/new`; the agent then has Glen's own tools
// (glen_search, glen_forget, ...). The app's own memory UI and tools keep using file memory.
// Auth with a personal API key: `x-api-key` plus `x-glen-org-id` on every request, added by the
// server's MCP relay; the harness only sees a local URL and its session's tool token.

import type { HarnessMcp, ProviderConfig } from "@polly-kit/capability-kit";
import { FileMemory } from "./file-memory.ts";
import { memoryFolder } from "./standin.ts";

export const GLEN_MCP_URL = "https://mcp.tryglen.com/mcp"; // exact: OAuth tokens use it as audience

export class GlenMemory extends FileMemory {
  override readonly kind = "glen";

  constructor(root: string, private readonly apiKey: string, private readonly orgId: string) {
    super(root);
  }

  harnessMcp(): HarnessMcp[] {
    // Secret headers: the harness gets a local relay URL, and the server adds the key on the way
    // out (apps/server/src/mcp-relay.ts), so the agent never holds it.
    return [{ name: "glen", type: "http", url: GLEN_MCP_URL, secretHeaders: { "x-api-key": this.apiKey, "x-glen-org-id": this.orgId } }];
  }
}

export default function createGlen(cfg: ProviderConfig): GlenMemory {
  const key = cfg.keys.GLEN_API_KEY;
  const org = cfg.keys.GLEN_ORG_ID;
  if (!key || !org) throw new Error("GLEN_API_KEY and GLEN_ORG_ID must both be set.");
  return new GlenMemory(memoryFolder(cfg), key, org);
}
