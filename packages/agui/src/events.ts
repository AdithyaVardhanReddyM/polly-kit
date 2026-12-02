// Names shared by the server (which emits them) and the web (which reads them).

import type { ToolCall } from "@ag-ui/core";
import type { Step } from "./items.ts";

/** CUSTOM event names. */
export const APPROVAL_REQUESTED = "approval.requested";
export const APPROVAL_RESOLVED = "approval.resolved";
export const AGENT_OPTIONS = "agent.options";

/** ACTIVITY_SNAPSHOT type of the plan. */
export const PLAN_ACTIVITY = "PLAN";

/**
 * The tool name a step's call carries: an app tool keeps its own name ("app_notes_add"),
 * a thought is `acp_think`, a note `acp_note`, any other step `acp_<kind>`.
 */
export function toolName(step: Pick<Step, "kind" | "tool">): string {
  if (step.kind === "thought") return "acp_think";
  if (step.kind === "note") return "acp_note";
  const tool = step.tool || "other";
  return tool.startsWith("app_") ? tool : `acp_${tool}`;
}

/** Id of the assistant message that holds a step's tool call. */
export const callMessageId = (stepId: string): string => `call-${stepId}`;
/** Id of the tool message with a step's result. */
export const resultMessageId = (stepId: string): string => `result-${stepId}`;

/** The step a tool call carries (its arguments are the whole step), or null while unreadable. */
export function stepOf(call: ToolCall): Step | null {
  try {
    const s = JSON.parse(call.function.arguments) as Step;
    return s && typeof s === "object" && typeof s.id === "string" ? s : null;
  } catch {
    return null;
  }
}

export const isOver = (s: Pick<Step, "status">): boolean => s.status === "done" || s.status === "failed";
export const isLive = (s: Pick<Step, "status">): boolean => s.status === "running" || s.status === "pending";
