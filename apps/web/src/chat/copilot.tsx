// CopilotKit, headless: its core talks AG-UI to the runtime in our own server
// (/api/copilotkit) and holds the renderers by tool name. Our components draw everything; no
// CopilotKit UI or stylesheet is loaded (the `v2` entry imports its CSS, so it is not used).

import { CopilotKitContext, type CopilotKitContextValue, CopilotKitCoreReact, EMPTY_SET } from "@copilotkit/react-core/v2/context";
import { type ReactNode, useMemo } from "react";
import { authHeaders } from "../app/api.ts";
import { slots } from "../app/slots.ts";
import { buildRenderers } from "./registry.tsx";

/** The runtime agent every conversation runs on; the thread id is the conversation id. */
export const RUNTIME_AGENT = "acp";
export const RUNTIME_URL = "/api/copilotkit";

let core: CopilotKitCoreReact | null = null;

export function copilotCore(): CopilotKitCoreReact {
  core ??= new CopilotKitCoreReact({
    runtimeUrl: RUNTIME_URL,
    runtimeTransport: "rest",
    headers: authHeaders(),
    renderToolCalls: buildRenderers(slots),
    defaultWebMCPTools: false,
  });
  return core;
}

export function ChatKit({ children }: { children: ReactNode }) {
  const value = useMemo<CopilotKitContextValue>(() => ({ copilotkit: copilotCore(), executingToolCallIds: EMPTY_SET, showIntelligenceIndicator: false }), []);
  return <CopilotKitContext.Provider value={value}>{children}</CopilotKitContext.Provider>;
}
