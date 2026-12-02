// One turn's worth of ACP `session/update`s turned into conversation items (Message, Step).
// Pure apart from the `emit` callback, so it is easy to test on recorded updates.

import type * as acp from "@agentclientprotocol/sdk";
import type { FileDiff, Message, PlanEntry, SessionEvent, Step, StepStatus } from "./items.ts";

export const DETAIL_LIMIT = 4_000;
export const DIFF_LIMIT = 24_000;
export const OUTPUT_LIMIT = 24_000;
export const INPUT_LIMIT = 8_000;

let seq = 0;
/** A short id, unique in this process and unlikely to repeat across restarts. */
export function newId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

const STATUS: Record<string, StepStatus> = { pending: "pending", in_progress: "running", completed: "done", failed: "failed" };

/** What a step is called when the harness gives it no title of its own. */
export const KIND_TITLE: Record<string, string> = {
  read: "Read a file",
  edit: "Edited a file",
  delete: "Deleted a file",
  move: "Moved a file",
  search: "Searched",
  execute: "Ran a command",
  think: "Thought it through",
  fetch: "Looked something up",
  switch_mode: "Switched mode",
};

/** Visible notes for turns that end without an error but without a proper answer. */
export const STOP_NOTES: Record<string, string> = {
  refusal: "Declined to answer",
  max_tokens: "Reply cut short",
  max_turn_requests: "Stopped after many steps",
};
export const NO_REPLY = "No reply";

/** The words of an ACP content block: text, a linked resource as a Markdown link, an embedded text resource. */
export function textOf(block: acp.ContentBlock | undefined | null): string {
  if (!block) return "";
  switch (block.type) {
    case "text":
      return block.text;
    case "resource_link":
      return `[${block.title || block.name || block.uri}](${block.uri})`;
    case "resource":
      return "text" in block.resource ? block.resource.text : "";
    default:
      return "";
  }
}

/** A tool's output without the one outer Markdown code fence some adapters add. */
export function unfence(text: string): string {
  const lines = text.trim().split("\n");
  if (lines.length >= 2 && lines[0]!.startsWith("```") && lines[lines.length - 1]!.trim() === "```") return lines.slice(1, -1).join("\n");
  return text;
}

const RAW_KEYS = ["output", "stdout", "aggregated_output", "formatted_output", "result", "content", "error", "stderr"];
/** A tool's raw output when it sent no content: a string, or the usual fields of an object. */
export function rawText(raw: unknown): string {
  if (raw == null) return "";
  if (typeof raw === "string") return raw;
  if (Array.isArray(raw)) return raw.map(rawText).filter(Boolean).join("\n");
  if (typeof raw === "object") {
    for (const k of RAW_KEYS) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === "string" && v.trim()) return v;
    }
  }
  return "";
}

/** The command a shell step ran, from its raw input. */
export function commandOf(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const r = raw as Record<string, unknown>;
  let c = r.command ?? r.cmd;
  if (Array.isArray(c)) c = c.map(String).join(" ");
  return typeof c === "string" ? c.trim() : "";
}

export function clip(text: string, limit = DETAIL_LIMIT): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}\n…`;
}

function cut(text: string, limit: number): [string, boolean] {
  return text.length <= limit ? [text, false] : [text.slice(0, limit), true];
}

/** A tool's raw input as plain JSON, or undefined when missing or too big to keep. */
export function inputOf(raw: unknown): unknown {
  if (raw === undefined || raw === null) return undefined;
  try {
    const text = JSON.stringify(raw);
    if (text === undefined || text.length > INPUT_LIMIT) return undefined;
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function lineCount(text: string | null | undefined): number {
  return text ? text.split("\n").length : 0;
}

type ToolUpdate = (acp.ToolCall | acp.ToolCallUpdate) & { sessionUpdate: "tool_call" | "tool_call_update" };

export class Turn {
  /** Messages and steps this turn, so a turn that ends with nothing to show can say so. */
  output = 0;
  private message: Message | null = null;
  private thought: Step | null = null;
  private readonly tools = new Map<string, Step>();
  private readonly commands = new Map<string, string>();
  private readonly planId = newId("plan");

  constructor(private readonly emit: (e: SessionEvent) => void) {}

  private item(item: Message | Step, delta?: string): void {
    this.emit(delta === undefined ? { type: "item", item: structuredClone(item) } : { type: "item", item: structuredClone(item), delta });
  }

  /** Handles the update kinds that make items; returns false for any other kind. */
  update(u: acp.SessionUpdate): boolean {
    switch (u.sessionUpdate) {
      case "agent_message_chunk": {
        const piece = textOf(u.content);
        if (!piece) return true;
        this.closeThought();
        if (!this.message) this.message = { type: "message", id: newId("msg"), role: "agent", text: "", streaming: true, at: Date.now() };
        this.message.text += piece;
        this.output += 1;
        this.item(this.message, piece);
        return true;
      }
      case "agent_thought_chunk": {
        const piece = textOf(u.content);
        if (!piece) return true;
        this.closeMessage();
        if (!this.thought) this.thought = { type: "step", id: newId("thought"), kind: "thought", title: "Thinking", status: "running", detail: "", at: Date.now() };
        this.thought.detail = clip((this.thought.detail ?? "") + piece);
        this.item(this.thought, piece);
        return true;
      }
      case "tool_call":
      case "tool_call_update":
        this.closeMessage();
        this.closeThought();
        this.item(this.tool(u));
        return true;
      case "plan": {
        const marks: Record<string, string> = { completed: "[x]", in_progress: "[~]", pending: "[ ]" };
        const entries: PlanEntry[] = u.entries.map((e) => ({ content: e.content, status: e.status ?? "pending", priority: e.priority ?? "medium" }));
        const done = entries.length > 0 && entries.every((e) => e.status === "completed");
        // One plan step per turn, replaced by each update.
        this.item({
          type: "step",
          id: this.planId,
          kind: "plan",
          title: "Plan",
          status: done ? "done" : "running",
          detail: entries.map((e) => `${marks[e.status] ?? "[ ]"} ${e.content}`).join("\n"),
          entries,
          at: Date.now(),
        });
        return true;
      }
      default:
        return false;
    }
  }

  private tool(u: ToolUpdate): Step {
    let step = this.tools.get(u.toolCallId);
    const kind = u.kind ?? step?.tool ?? "";
    // The title the harness gives, else the tool's own name (OpenCode), else its kind.
    const named = u.title || u.name || "";
    if (!step) {
      step = { type: "step", id: `tool-${u.toolCallId}`, kind: "tool", tool: kind || "other", title: named || KIND_TITLE[kind] || "Working", status: "pending", at: Date.now() };
      this.tools.set(u.toolCallId, step);
    }
    if (named) step.title = named;
    else if ((step.title === "Working" || Object.values(KIND_TITLE).includes(step.title)) && KIND_TITLE[kind]) step.title = KIND_TITLE[kind];
    if (kind) step.tool = kind;
    if (u.status) step.status = STATUS[u.status] ?? step.status;
    else if (u.sessionUpdate === "tool_call") step.status = "pending";

    const texts: string[] = [];
    const diffs: FileDiff[] = [];
    for (const c of u.content ?? []) {
      if (c.type === "diff") {
        const added = lineCount(c.newText);
        texts.push(c.oldText ? `${c.path}: +${added} −${lineCount(c.oldText)} lines` : `${c.path}: new, ${added} lines`);
        const [nw, cutNew] = cut(c.newText ?? "", DIFF_LIMIT);
        const [old, cutOld] = c.oldText == null ? [null, false] : cut(c.oldText, DIFF_LIMIT);
        diffs.push({ path: c.path, old, new: nw, truncated: cutNew || cutOld });
      } else if (c.type === "content") {
        texts.push(unfence(textOf(c.content)));
      }
    }
    if (diffs.length) step.diffs = diffs;
    if (u.locations?.length) step.locations = u.locations.map((l) => (l.line == null ? { path: l.path } : { path: l.path, line: l.line }));
    const shown = texts.filter(Boolean);
    if (!shown.length) {
      const out = rawText(u.rawOutput);
      if (out) shown.push(out);
    }
    if (u.rawInput !== undefined && u.rawInput !== null) {
      const input = inputOf(u.rawInput);
      if (input === undefined) delete step.input;
      else step.input = input;
    }
    // A shell step leads with its command; the raw input comes with the start event only.
    const cmd = kind === "execute" ? commandOf(u.rawInput) : "";
    if (cmd) this.commands.set(u.toolCallId, cmd);
    const command = this.commands.get(u.toolCallId) ?? "";
    if (command) step.command = command;
    if (shown.length) {
      step.detail = clip((command ? [`$ ${command}`, ...shown] : shown).join("\n"));
      if (kind === "execute" || command) {
        const [output, truncated] = cut(shown.join("\n"), OUTPUT_LIMIT);
        step.output = output;
        if (truncated) step.truncated = true;
      }
    } else if (command && !step.detail) {
      step.detail = `$ ${command}`;
    }
    this.output += 1;
    return step;
  }

  /** Closes the streaming message and thought (before a permission ask, a tool step, the turn end). */
  closeOpen(): void {
    this.closeMessage();
    this.closeThought();
  }

  private closeMessage(): void {
    if (!this.message) return;
    this.message.streaming = false;
    this.item(this.message);
    this.message = null;
  }

  private closeThought(): void {
    if (!this.thought) return;
    this.thought.status = "done";
    this.item(this.thought);
    this.thought = null;
  }

  /** Ends the turn: closes what still streams, fails open tool steps, leaves a note for odd stop reasons. */
  finish(stopReason: string | null): void {
    this.closeOpen();
    for (const step of this.tools.values()) {
      if (step.status === "pending" || step.status === "running") {
        step.status = "failed";
        this.item(step);
      }
    }
    this.tools.clear();
    this.commands.clear();
    const note = stopReason === null ? null : (STOP_NOTES[stopReason] ?? (stopReason === "end_turn" && this.output === 0 ? NO_REPLY : null));
    if (note) this.emit({ type: "item", item: noteStep(note) });
  }
}

export function noteStep(title: string, detail?: string): Step {
  return { type: "step", id: newId("note"), kind: "note", title, status: "failed", ...(detail ? { detail } : {}), at: Date.now() };
}
