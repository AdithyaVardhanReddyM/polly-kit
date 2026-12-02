// A run of the agent's steps between two messages. A finished run folds to one summary line
// ("Read 2 files, ran 1 command"); a run that is still going, or has a failed step, stays open.
// Inside, each step is one row (icon, kind, title) that opens to its body, drawn by CopilotKit's
// renderer for the step's tool name.

import { useRenderToolCall } from "@copilotkit/react-core/v2/headless";
import { type ChatBlock, type ChatStep, isLive, stepsLabel } from "@polly-kit/agui";
import type { ComponentType } from "react";
import { useState } from "react";
import { IconChevron, IconFile, IconGlobe, IconGrid, IconMove, IconNote, IconPencil, IconSearch, IconSpark, IconTerminal, IconTool, IconTrash } from "../ui/icons.tsx";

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

const KIND_ICON: Record<string, ComponentType<{ size?: number }>> = {
  Read: IconFile,
  Edit: IconPencil,
  Delete: IconTrash,
  Move: IconMove,
  Search: IconSearch,
  Run: IconTerminal,
  Fetch: IconGlobe,
  Think: IconSpark,
  Note: IconNote,
  App: IconGrid,
  Mode: IconTool,
  Tool: IconTool,
};

export function kindLabel(s: ChatStep["step"]): string {
  if (s.kind === "thought") return "Think";
  if (s.kind === "note") return "Note";
  if (s.tool?.startsWith("app_")) return "App";
  return KIND_LABEL[s.tool ?? "other"] ?? "Tool";
}

const VERBS: Record<string, [string, string, string]> = {
  // label: [verb, one, many]
  Read: ["Read", "file", "files"],
  Edit: ["Edited", "file", "files"],
  Delete: ["Deleted", "file", "files"],
  Move: ["Moved", "file", "files"],
  Search: ["Searched", "time", "times"],
  Run: ["Ran", "command", "commands"],
  Fetch: ["Fetched", "page", "pages"],
  App: ["Used", "app action", "app actions"],
  Tool: ["Used", "tool", "tools"],
};

/** "Read 2 files, ran 1 command and thought" for a finished run of steps. */
export function summaryOf(steps: readonly ChatStep[]): string {
  const counts = new Map<string, number>();
  for (const s of steps) {
    const k = kindLabel(s.step);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  // In the order each kind first happened (a Map keeps insertion order).
  const parts: string[] = [];
  for (const [k, n] of counts) {
    const v = VERBS[k];
    if (v) parts.push(`${v[0].toLowerCase()} ${n} ${n === 1 ? v[1] : v[2]}`);
    else if (k === "Think") parts.push("thought it through");
    else if (k === "Note") parts.push(n === 1 ? "left a note" : `left ${n} notes`);
  }
  if (parts.length === 0) return `${steps.length} ${steps.length === 1 ? "step" : "steps"}`;
  const text = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return text[0]!.toUpperCase() + text.slice(1);
}

/** Open at first: anything going or failed, and edits and runs (their body is the point). */
const openAtFirst = (s: ChatStep["step"]) => isLive(s) || s.status === "failed" || s.tool === "edit" || s.tool === "execute" || s.kind === "note";

export function StepsGroup({ block }: { block: Extract<ChatBlock, { kind: "steps" }> }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? (block.running || block.failed > 0 || block.steps.length <= 4);
  const label = block.running ? stepsLabel({ ...block, failed: 0 }) : summaryOf(block.steps);
  return (
    <section className="pk-steps" aria-label="Agent steps" data-running={block.running || undefined}>
      <button type="button" className="pk-steps-head" aria-expanded={shown} onClick={() => setOpen(!shown)}>
        <IconChevron size={14} className="pk-chev" data-open={shown || undefined} />
        <span className="pk-steps-label">{label}</span>
        {!block.running && <span className="pk-steps-count">{block.steps.length}</span>}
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
  const kind = kindLabel(s.step);
  const Icon = KIND_ICON[kind] ?? IconTool;
  return (
    <li className="pk-step" data-failed={failed || undefined} data-live={live || undefined}>
      <button type="button" className="pk-step-head" aria-expanded={shown} onClick={() => setOpen(!shown)}>
        <span className="pk-step-icon" aria-hidden>
          <Icon size={14} />
        </span>
        <span className="pk-step-kind">{kind}</span>
        <span className="pk-step-title">{s.step.title}</span>
        {live && <span className="pk-step-live">Working</span>}
        {failed && <span className="pk-failed">Failed</span>}
      </button>
      {shown && <div className="pk-step-body">{render({ toolCall: s.call, ...(s.result ? { toolMessage: s.result } : {}) })}</div>}
    </li>
  );
}
