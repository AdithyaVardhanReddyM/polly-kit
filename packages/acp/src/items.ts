// The conversation item model. The server keeps these per conversation (upsert by id),
// maps them to AG-UI events, and saves them as the transcript.

export type ConversationState = "idle" | "working" | "needs_you" | "stuck";

export interface Message {
  type: "message";
  id: string;
  role: "user" | "agent";
  text: string;
  streaming: boolean;
  at: number;
}

export type StepStatus = "pending" | "running" | "done" | "failed";
export type ToolKind = "read" | "edit" | "delete" | "move" | "search" | "execute" | "think" | "fetch" | "switch_mode" | "other";

export interface FileDiff { path: string; old: string | null; new: string; truncated: boolean }
export interface PlanEntry { content: string; status: "pending" | "in_progress" | "completed"; priority?: "high" | "medium" | "low" }

export interface Step {
  type: "step";
  id: string;
  kind: "thought" | "tool" | "plan" | "note";
  /** For tool steps: ACP tool kind, or an app tool name ("app_<name>"). */
  tool?: ToolKind | string;
  title: string;
  status: StepStatus;
  detail?: string;
  command?: string;
  output?: string;
  input?: unknown;
  diffs?: FileDiff[];
  locations?: { path: string; line?: number }[];
  entries?: PlanEntry[];
  truncated?: boolean;
  at: number;
}

export interface ApprovalOption { id: string; label: string; kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" | "other" }

export interface Approval {
  type: "approval";
  id: string; // "apr-<run tag><n>", unique across restarts
  conversationId: string;
  source: "harness" | "app"; // a harness permission ask, or an app tool gate
  title: string;
  detail?: string;
  /** Renderer id for app cards ("phone.call", "integrations.connect"), else plain. */
  card?: string;
  data?: unknown;
  options: ApprovalOption[];
  status: "waiting" | "allowed" | "denied" | "cancelled";
  at: number;
}

export interface ConfigChoice { value: string; name: string }
export interface ConfigOption { id: string; name: string; category: "model" | "thought_level" | "mode" | "other"; value: string; choices: ConfigChoice[] }

export type Item = Message | Step | Approval;

export interface Conversation {
  id: string;
  title: string;
  harness: string;
  state: ConversationState;
  error?: string;
  options: ConfigOption[];
  createdAt: number;
}

/** Events the session emits; the server folds them into the store and AG-UI. */
export type SessionEvent =
  | { type: "item"; item: Item; delta?: string }
  | { type: "state"; state: ConversationState; error?: string }
  | { type: "options"; options: ConfigOption[] }
  | { type: "turn.start" }
  | { type: "turn.end"; stopReason: string };
