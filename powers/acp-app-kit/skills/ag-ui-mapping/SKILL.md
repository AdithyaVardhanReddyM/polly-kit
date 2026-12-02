---
name: "ag-ui-mapping"
description: "Map ACP session updates (replies, thoughts, tool calls, plans, permission asks) to AG-UI messages so any AG-UI front end can draw an agent's turn. Use when building the chat or activity UI of a harness app, or wiring ACP output to CopilotKit or another AG-UI client."
license: "MIT"
metadata:
  author: "AdithyaVardhanReddyM"
  version: "1.0.0"
---

# ACP to AG-UI

## Overview

ACP is how your backend talks to the agent. AG-UI is how your page draws it. Keep one pure
function (no DOM, no stores) that turns your saved turn items into AG-UI messages, and test
it. Polly does this in one file and renders with CopilotKit headless.

Packages: `@ag-ui/core` and `@ag-ui/client` 1.0.5 (checked 2026-12-01).

## The mapping

| From ACP | Your item | AG-UI message |
| --- | --- | --- |
| user prompt | message (user) | `{ role: "user", content }` |
| `AgentMessageChunk`s | message (assistant), streaming | `{ role: "assistant", content }` |
| `AgentThoughtChunk`s | thought step | `{ role: "reasoning", content }` |
| `ToolCallStart` / `Progress` | tool step | assistant message with one `toolCalls` entry named `acp_<kind>`, arguments = the whole step as JSON |
| tool step finished | same step, done or failed | `{ role: "tool", toolCallId, content, error? }` |
| `AgentPlanUpdate` | plan | `{ role: "activity", activityType: "PLAN", content: { entries } }` |
| a card your tools post | card step | tool call named `<app>_ui_<type>` (table, chart, choice, form) |

Why the whole step as arguments: renderers registered by tool name get everything (title,
command, diffs, output, status) in one place, and you can read it back with `JSON.parse`.

## Example (TypeScript)

```ts
import type { Message, ToolCall } from "@ag-ui/core";

type Step = { id: string; kind: "tool" | "thought" | "plan"; tool?: string; title: string;
  status: "pending" | "running" | "done" | "failed"; output?: string; detail: string };
type Item = { kind: "message"; id: string; role: "user" | "assistant"; text: string } | { kind: "step"; step: Step };

export function toAgUi(items: readonly Item[]): Message[] {
  const out: Message[] = [];
  for (const it of items) {
    if (it.kind === "message") { out.push({ id: it.id, role: it.role, content: it.text }); continue; }
    const s = it.step;
    if (s.kind === "thought") { out.push({ id: s.id, role: "reasoning", content: s.detail }); continue; }
    if (s.kind === "plan") { out.push({ id: s.id, role: "activity", activityType: "PLAN", content: { detail: s.detail } }); continue; }
    const call: ToolCall = { id: s.id, type: "function", function: { name: `acp_${s.tool ?? "other"}`, arguments: JSON.stringify(s) } };
    out.push({ id: `call-${s.id}`, role: "assistant", toolCalls: [call] });
    if (s.status === "done" || s.status === "failed") {
      out.push({ id: `result-${s.id}`, role: "tool", toolCallId: s.id, content: s.output ?? s.detail,
        ...(s.status === "failed" ? { error: s.detail || "Failed" } : {}) });
    }
  }
  return out;
}
```

## What AG-UI messages do not carry

Keep these beside the messages, keyed by message id: timestamps, "still streaming",
images in a reply, files attached to a user message, where a message came from (typed,
voice, another agent).

## Do

| Do | Why |
| --- | --- |
| Keep the mapping pure and unit-tested | It is the one place UI bugs hide |
| Name tool calls by step kind (`acp_edit`, `acp_execute`) | One renderer per kind |
| Fold runs of steps between messages; show failed ones always | Clean chat, no hidden failures |
| Show the latest plan apart from the chat | Plans are replaced, not appended |
| Mirror turns the user did not start (schedules, other agents) | One source of truth |

## Don't

| Don't | Why |
| --- | --- |
| Stream raw ACP JSON to the page | Couples your UI to one protocol version |
| Show a step as running after the turn ended | It spins forever |
| Put agent HTML into the page DOM | Render it in a sandboxed iframe |
