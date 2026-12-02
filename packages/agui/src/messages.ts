// A conversation's items as AG-UI messages: the snapshot a client loads when it opens a
// conversation or reconnects. Same ids and shapes as the streamed events produce.

import type { Message as AgUiMessage } from "@ag-ui/core";
import { callMessageId, isOver, PLAN_ACTIVITY, resultMessageId, toolName } from "./events.ts";
import type { Item } from "./items.ts";
import { resultText } from "./toAgUi.ts";

/** Items oldest first -> AG-UI messages. Approvals are not messages; they come from /api/approvals. */
export function itemsToMessages(items: readonly Item[]): AgUiMessage[] {
  const out: AgUiMessage[] = [];
  for (const item of items) {
    if (item.type === "approval") continue;
    if (item.type === "message") {
      out.push(item.role === "user" ? { id: item.id, role: "user", content: item.text } : { id: item.id, role: "assistant", content: item.text });
      continue;
    }
    if (item.kind === "thought") {
      out.push({ id: item.id, role: "reasoning", content: item.detail ?? "" });
      continue;
    }
    if (item.kind === "plan") {
      out.push({ id: item.id, role: "activity", activityType: PLAN_ACTIVITY, content: { entries: item.entries ?? [], status: item.status } });
      continue;
    }
    out.push({
      id: callMessageId(item.id),
      role: "assistant",
      toolCalls: [{ id: item.id, type: "function", function: { name: toolName(item), arguments: JSON.stringify(item) } }],
    });
    if (isOver(item)) {
      out.push({
        id: resultMessageId(item.id),
        role: "tool",
        toolCallId: item.id,
        content: resultText(item),
        ...(item.status === "failed" ? { error: item.detail || "Failed" } : {}),
      });
    }
  }
  return out;
}
