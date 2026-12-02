// What a capability's `ui/index.ts` exports (docs/contracts.md, "Capability UI export").

import type { ComponentType } from "react";
import type { Approval, Step } from "@polly-kit/agui";

export interface CapApi {
  /** "/cap/<id>" */
  base: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}

export interface CapabilityUi {
  panel?: ComponentType<{ conversationId: string; api: CapApi }>;
  /** Keyed by tool name, e.g. "app_place_call". */
  renderers?: Record<string, ComponentType<{ step: Step }>>;
  /** Keyed by Approval.card, e.g. "phone.call". */
  cards?: Record<string, ComponentType<{ approval: Approval; answer(d: "allow" | "deny"): void }>>;
  settings?: ComponentType<{ api: CapApi }>;
}

export interface CapabilitySlot {
  id: string;
  name: string;
  ui: CapabilityUi;
}
