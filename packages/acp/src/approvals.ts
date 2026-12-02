// Permission asks: from an ACP `session/request_permission` to an Approval, and back from the
// user's decision to the option the harness gets. Nothing here allows anything by itself.

import type * as acp from "@agentclientprotocol/sdk";
import type { Approval, ApprovalOption } from "./items.ts";
import { clip } from "./turn.ts";

let approvalSeq = 0;
/** Differs per process, so an id never repeats one in a chat restored from before a restart. */
export const RUN_TAG = Math.random().toString(36).slice(2, 6);
export function nextApprovalId(): string {
  approvalSeq += 1;
  return `apr-${RUN_TAG}${approvalSeq}`;
}

const OPTION_KINDS = new Set<ApprovalOption["kind"]>(["allow_once", "allow_always", "reject_once", "reject_always"]);

/** The tool's own name when the harness puts it in `_meta` (Claude Code: `claudeCode.toolName`). */
export function toolNameOf(call: acp.ToolCallUpdate): string {
  const meta = call._meta;
  if (!meta || typeof meta !== "object") return "";
  for (const holder of [meta.claudeCode, meta]) {
    const name = holder && typeof holder === "object" ? (holder as Record<string, unknown>).toolName : undefined;
    if (typeof name === "string") return name;
  }
  return "";
}

export function approvalFromRequest(req: acp.RequestPermissionRequest, conversationId: string): Approval {
  let detail = "";
  if (req.toolCall.rawInput !== undefined && req.toolCall.rawInput !== null) {
    try {
      detail = JSON.stringify(req.toolCall.rawInput, null, 2) ?? "";
    } catch {
      detail = String(req.toolCall.rawInput);
    }
  }
  const toolName = toolNameOf(req.toolCall);
  return {
    type: "approval",
    id: nextApprovalId(),
    conversationId,
    source: "harness",
    title: req.toolCall.title || "The agent asks for permission",
    ...(detail ? { detail: clip(detail) } : {}),
    data: { toolCallId: req.toolCall.toolCallId, kind: req.toolCall.kind ?? null, ...(toolName ? { toolName } : {}) },
    options: req.options.map((o) => ({ id: o.optionId, label: o.name, kind: OPTION_KINDS.has(o.kind as ApprovalOption["kind"]) ? (o.kind as ApprovalOption["kind"]) : "other" })),
    status: "waiting",
    at: Date.now(),
  };
}

/** The option a decision picks: an option id as it is; "allow" -> allow_once, then allow_always;
 * "deny" -> reject_once, then reject_always. null when nothing matches (answered as cancelled). */
export function pickOption(options: ApprovalOption[], decision: string): string | null {
  const byId = options.find((o) => o.id === decision);
  if (byId) return byId.id;
  const order = decision === "allow" ? ["allow_once", "allow_always"] : decision === "deny" ? ["reject_once", "reject_always"] : [];
  for (const kind of order) {
    const o = options.find((x) => x.kind === kind);
    if (o) return o.id;
  }
  return null;
}

/** The approval's status after the harness got `chosen` (null = cancelled). */
export function statusFor(options: ApprovalOption[], chosen: string | null): Approval["status"] {
  if (chosen === null) return "cancelled";
  const kind = options.find((o) => o.id === chosen)?.kind;
  return kind === "reject_once" || kind === "reject_always" ? "denied" : "allowed";
}

export class ApprovalError extends Error {
  constructor(
    message: string,
    readonly status: 404,
  ) {
    super(message);
  }
}

interface Parked {
  approval: Approval;
  resolve(optionId: string | null): void;
}

/** Waiting asks for the whole app: the session's `approve` callback parks one here and the
 * approvals route answers it. A parked ask waits with no timeout. */
export class ApprovalBook {
  private readonly parked = new Map<string, Parked>();

  ask(approval: Approval, signal?: AbortSignal): Promise<string | null> {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve(null);
      const done = (id: string | null): void => {
        if (!this.parked.delete(approval.id)) return;
        resolve(id);
      };
      this.parked.set(approval.id, { approval, resolve: done });
      signal?.addEventListener("abort", () => done(null), { once: true });
    });
  }

  waiting(conversationId?: string): Approval[] {
    return [...this.parked.values()].map((p) => p.approval).filter((a) => !conversationId || a.conversationId === conversationId);
  }

  /** Answers one ask with "allow" / "deny" / an option id; a decision no option matches answers
   * cancelled (requirement 4.3). Returns the option sent. Throws ApprovalError 404 for an unknown id. */
  decide(id: string, decision: string): string | null {
    const p = this.parked.get(id);
    if (!p) throw new ApprovalError(`No waiting approval ${id}.`, 404);
    const chosen = pickOption(p.approval.options, decision);
    p.resolve(chosen);
    return chosen;
  }

  /** Answers every waiting ask (of one conversation) as cancelled. */
  cancelAll(conversationId?: string): void {
    for (const p of [...this.parked.values()]) if (!conversationId || p.approval.conversationId === conversationId) p.resolve(null);
  }
}
