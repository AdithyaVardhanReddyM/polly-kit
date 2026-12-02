// A run of the agent's steps between two messages. A finished run folds to one line; a run
// that is still going, or has a failed step, stays open. Inside, each step is one row that
// opens to its body, drawn by CopilotKit's renderer for the step's tool name.

import { useRenderToolCall } from "@copilotkit/react-core/v2/headless";
import { type ChatBlock, type ChatStep, isLive, stepsLabel } from "@polly-kit/agui";
import { useState } from "react";

const KIND_LABEL: Record<string, string> = {
  read: "Read",
  edit: "Edit",
  delete: "Delete",
  move: "Move",
  search: "Search",
  execute: "Run",
  fetch: "Fetch",
  think: "Think",
  switch_mode: "Mode",
  other: "Tool",
};

export function kindLabel(s: ChatStep["step"]): string {
  if (s.kind === "thought") return "Think";
  if (s.kind === "note") return "Note";
  if (s.tool?.startsWith("app_")) return "App";
  return KIND_LABEL[s.tool ?? "other"] ?? "Tool";
}

/** Open at first: anything going or failed, and edits and runs (their body is the point). */
const openAtFirst = (s: ChatStep["step"]) => isLive(s) || s.status === "failed" || s.tool === "edit" || s.tool === "execute" || s.kind === "note";

export function StepsGroup({ block }: { block: Extract<ChatBlock, { kind: "steps" }> }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? (block.running || block.failed > 0 || block.steps.length <= 4);
  return (
    <section className="pk-steps" aria-label="Agent steps">
      <button type="button" className="pk-steps-head" aria-expanded={shown} onClick={() => setOpen(!shown)}>
        <span className="pk-chevron" data-open={shown || undefined} aria-hidden />
        <span>{stepsLabel({ ...block, failed: 0 })}</span>
        {block.failed > 0 && <span className="pk-failed">{block.failed} failed</span>}
      </button>
      {shown && (
        <ol className="pk-step-list">
          {block.steps.map((s) => (
            <StepRow key={s.step.id} step={s} />
          ))}
        </ol>
      )}
    </section>
  );
}

function StepRow({ step: s }: { step: ChatStep }) {
  const render = useRenderToolCall();
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? openAtFirst(s.step);
  const failed = s.step.status === "failed";
  const live = isLive(s.step);
  return (
    <li className="pk-step" data-failed={failed || undefined} data-live={live || undefined}>
      <button type="button" className="pk-step-head" aria-expanded={shown} onClick={() => setOpen(!shown)}>
        <span className="pk-step-kind">{kindLabel(s.step)}</span>
        <span className="pk-step-title">{s.step.title}</span>
        {failed && <span className="pk-failed">Failed</span>}
      </button>
      {shown && <div className="pk-step-body">{render({ toolCall: s.call, ...(s.result ? { toolMessage: s.result } : {}) })}</div>}
    </li>
  );
}
