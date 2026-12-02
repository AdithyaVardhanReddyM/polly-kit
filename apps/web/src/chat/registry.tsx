// The tool-call renderers CopilotKit draws steps with, keyed by tool name (see
// packages/agui/src/events.ts for the names). Capabilities add theirs through slots.ts; a
// capability's renderer wins over a built-in one with the same name. "*" draws the rest.

import type { ComponentType } from "react";
import type { ReactToolCallRenderer } from "@copilotkit/react-core/v2/headless";
import type { Step } from "@polly-kit/agui";
import { capApi } from "../app/api.ts";
import type { CapabilitySlot } from "../app/capability-ui.ts";
import { CommandBody, EditBody, LookBody, PlainBody, ThoughtBody } from "./bodies.tsx";

type StepBody = ComponentType<{ step: Partial<Step> }>;
type CapBody = ComponentType<{ step: Step; api: ReturnType<typeof capApi> }>;

export const BUILT_IN: Record<string, StepBody> = {
  acp_edit: EditBody,
  acp_delete: EditBody,
  acp_move: EditBody,
  acp_execute: CommandBody,
  acp_read: LookBody,
  acp_search: LookBody,
  acp_fetch: LookBody,
  acp_think: ThoughtBody,
};

export const FALLBACK = "*";

/** Built-in bodies, then each capability's, then the plain fallback last. */
export function buildRenderers(slots: readonly CapabilitySlot[]): ReactToolCallRenderer<Step>[] {
  const byName = new Map<string, StepBody>(Object.entries(BUILT_IN));
  for (const s of slots) {
    for (const [name, Body] of Object.entries(s.ui.renderers ?? {})) {
      const Cap = Body as CapBody;
      const api = capApi(s.id);
      byName.set(name, ({ step }) => <Cap step={step as Step} api={api} />);
    }
  }
  const entry = (name: string, Body: StepBody): ReactToolCallRenderer<Step> => ({ name, render: ({ args }) => <Body step={args} /> });
  return [...[...byName].map(([name, Body]) => entry(name, Body)), entry(FALLBACK, PlainBody)];
}

/** The renderer a tool name gets: its own, else the fallback. */
export function rendererFor(renderers: readonly ReactToolCallRenderer<Step>[], name: string): ReactToolCallRenderer<Step> | undefined {
  return renderers.find((r) => r.name === name) ?? renderers.find((r) => r.name === FALLBACK);
}
