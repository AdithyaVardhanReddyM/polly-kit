// Checks one harness without spending anything: initialize + session/new, no prompt, then stop.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as acp from "@agentclientprotocol/sdk";
import { harnessEnv, type HarnessEnvOptions } from "./env.ts";
import { findHarness } from "./harnesses.ts";
import type { ConfigOption } from "./items.ts";
import { AcpSession } from "./session.ts";

export interface ProbeResult {
  harness: string;
  ok: boolean;
  ms: number;
  error?: string;
  protocolVersion?: number;
  agentInfo?: acp.Implementation | null;
  authMethods?: { id: string; name: string; type?: string }[];
  canImage?: boolean;
  options?: ConfigOption[];
  stderrTail?: string[];
}

export interface ProbeOptions {
  timeoutMs?: number;
  /** Working folder for the session; default a fresh temp folder (removed after). */
  cwd?: string;
  env?: HarnessEnvOptions;
}

export async function probeHarness(id: string, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const h = findHarness(id);
  if (!h) return { harness: id, ok: false, ms: 0, error: `Unknown harness ${JSON.stringify(id)}.` };
  const temp = opts.cwd ? null : mkdtempSync(join(tmpdir(), "acp-probe-"));
  const session = new AcpSession({
    harness: h,
    cwd: opts.cwd ?? temp!,
    conversationId: "probe",
    env: harnessEnv(h, opts.env),
    onEvent: () => {},
    // A probe never prompts, so nothing should ask; answer cancelled if something does.
    approve: async () => null,
    tapDir: null,
    ...(opts.timeoutMs ? { startTimeoutMs: opts.timeoutMs } : {}),
  });
  const t0 = Date.now();
  try {
    await session.start();
    return {
      harness: id,
      ok: true,
      ms: Date.now() - t0,
      protocolVersion: session.protocolVersion ?? 0,
      agentInfo: session.agentInfo,
      authMethods: session.authMethods.map((m) => ({ id: m.id, name: m.name, ...("type" in m && m.type ? { type: m.type } : {}) })),
      canImage: session.canImage,
      options: session.options,
    };
  } catch (e) {
    return { harness: id, ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message : String(e), stderrTail: session.stderrTail };
  } finally {
    await session.stop();
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
