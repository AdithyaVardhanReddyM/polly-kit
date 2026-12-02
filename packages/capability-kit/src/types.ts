import type { z } from "zod";

/** How much a tool call may do without asking the user. */
export type Risk = "read" | "write" | "ask";

/** What a tool run gets besides its input. Never trust ids from tool input. */
export interface ToolContext {
  conversationId: string;
  /** Ask the user. Resolves true only when they allow. Waits with no timeout. */
  ask(card: AskCard): Promise<boolean>;
  signal: AbortSignal;
}

/** What a per-call risk function gets besides the input. */
export interface RiskContext {
  conversationId: string;
}

export interface AskCard {
  title: string;
  detail?: string;
  /** Renderer id for a rich card in the chat, e.g. "phone.call". */
  kind?: string;
  data?: unknown;
}

/** An app action offered to the agent through the app MCP server. */
export interface ToolDef<I extends z.ZodType = z.ZodType> {
  name: string; // snake_case, unique across the app
  description: string;
  input: I;
  /** Fixed risk, or decided per call (integrations classify each action). */
  risk: Risk | ((input: z.infer<I>, ctx: RiskContext) => Risk);
  run(input: z.infer<I>, ctx: ToolContext): Promise<ToolResult>;
}

export type ToolResult = { text: string; data?: unknown; image?: { mime: string; base64: string } };

/**
 * A remote MCP server the harness should get in session/new (e.g. Glen). With `secretHeaders`,
 * the harness gets a local relay URL instead and the server adds those headers on the way out,
 * so the agent never holds the credential. `headers` go to the harness as they are: never put a
 * key there.
 */
export interface HarnessMcp {
  name: string;
  type: "http";
  url: string;
  headers?: Record<string, string>;
  secretHeaders?: Record<string, string>;
}

export interface ProviderSpec<A> {
  id: string; // "daytona"
  name: string; // "Daytona"
  /** Env names that must all be set for this provider to be chosen. */
  keys: string[];
  docs: string;
  /** Dynamic import, so the SDK only loads when used. */
  load(): Promise<(cfg: ProviderConfig) => A | Promise<A>>;
}

export interface ProviderConfig {
  keys: Record<string, string>;
  dataDir: string;
  installId: string;
}

export interface CapabilityManifest<A = unknown> {
  id: string; // "voice"
  name: string; // "Voice"
  /** Every secret env name this capability reads. Kept out of harness env. */
  secrets: string[];
  providers: ProviderSpec<A>[];
  standin(cfg: ProviderConfig): A | Promise<A>;
  tools?(adapter: A): ToolDef[];
  /** Text added to the first prompt of each session. */
  preamble?: string;
  /** Extra MCP servers for the harness session (only when this provider is on). */
  harnessMcp?(adapter: A): HarnessMcp[];
  /** Server routes, mounted under /cap/<id>/. `services` reach the app's conversations. */
  routes?(router: CapabilityRouter, adapter: A, services: CapabilityServices): void;
  close?(adapter: A): Promise<void>;
}

/**
 * A question waiting on the user, as data, so a capability can decide what it may do with it
 * without reading titles (which a page or a model can influence).
 */
export interface WaitingApproval {
  id: string;
  /** A harness permission ask, or the app's own (a tool gate or a capability card). */
  source: "harness" | "app";
  title: string;
  /** The card's renderer id: "phone.call", "browser.action", "integrations.run", "tool.<name>" for
   * the gate's plain card. Absent for a harness ask. */
  card?: string;
  /** What the card was asked with (e.g. integrations' `{ class }`). Server-side data, never shown to a model as is. */
  data?: unknown;
  /** Option ids besides "allow" and "deny". */
  options: string[];
}

/**
 * What the server offers a capability about its conversations. Every id that comes from a
 * page or a model is checked by the server: `answer` acts only on a waiting approval of
 * `conversationId`.
 */
export interface CapabilityServices {
  /** Sends `text` to the conversation's agent as a user message. Resolves once queued, not when the turn ends. */
  sendToAgent(conversationId: string, text: string): Promise<void>;
  /** A short plain-text status: state, current step, last reply (clipped), each waiting approval as `id: title (options: ...)`. */
  status(conversationId: string): Promise<string>;
  /** The conversation's waiting approvals, as data. */
  waiting(conversationId: string): Promise<WaitingApproval[]>;
  /** Answers a waiting approval of this conversation with "allow", "deny" or an option id. */
  answer(approvalId: string, decision: string, conversationId: string): Promise<void>;
  /** Cancels the conversation's running turn. */
  cancel(conversationId: string): Promise<void>;
  /** Called after a conversation is deleted. Returns an unsubscribe function. */
  onConversationRemoved(cb: (conversationId: string) => void): () => void;
}

/** What the web shell hands capability UI: fetch and WebSocket under `/cap/<id>`, with the app token. */
export interface CapApi {
  /** "/cap/<id>" */
  base: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
  /** Saves keys in the app's settings (null clears one). Present in Settings only. */
  saveKeys?(keys: Record<string, string | null>): Promise<void>;
}

/** Small router facade the server hands to capabilities (Hono underneath). */
export interface CapabilityRouter {
  get(path: string, h: (req: Request) => Response | Promise<Response>): void;
  post(path: string, h: (req: Request) => Response | Promise<Response>): void;
  /** WebSocket at /cap/<id><path>; token checked by the server first. */
  ws(path: string, h: (socket: CapabilitySocket, req: Request) => void): void;
}

export interface CapabilitySocket {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  onMessage(cb: (data: string | Uint8Array) => void): void;
  onClose(cb: () => void): void;
}

export interface AppConfig {
  name: string;
  /** One line under the name in the sidebar and on the empty chat. */
  tagline?: string;
  capabilities: string[];
  defaultHarness: string;
  /** Example prompts on an empty chat. The practice agent shows its own. */
  starters?: { label: string; prompt: string }[];
}
