// The one interface the app uses for the browser. Every call names the conversation:
// each conversation has its own page (and on Browserbase its own cloud session).

/** What kind of input a node is. `password` makes typing into it need approval. */
export type FieldKind = "text" | "password" | "email" | "search" | "number" | "tel" | "url" | "checkbox" | "radio" | "select" | "textarea";

export interface SnapshotNode {
  /** `e1` .. `eN`, valid until the next snapshot or navigation. */
  ref: string;
  role: string; // aria role: button, link, textbox, heading, listitem, text, ...
  name: string; // accessible name or text
  kind?: FieldKind;
  value?: string;
  url?: string; // links
  depth: number;
  /** From `describe` only: the element sits inside a form. */
  inForm?: boolean;
  /** From `describe` only: the field's name, id, autocomplete and placeholder, for the gate. */
  hints?: string;
}

/** The focused element, for deciding whether Enter submits something risky. */
export interface Focused {
  name: string;
  kind?: FieldKind;
  /**
   * Enter here may submit or send: a text field or textarea inside a form, or a textarea or
   * editable area outside one (chat boxes send on Enter).
   */
  submits?: boolean;
  /** Label of the button Enter would press; "" when the form has none or it has no label, absent when unknown. */
  submitLabel?: string;
}

export interface Snapshot {
  url: string;
  title: string;
  nodes: SnapshotNode[];
  /** True when the page had more than MAX_NODES nodes. */
  truncated: boolean;
}

export interface PageInfo {
  url: string;
  title: string;
}

export interface Screenshot {
  mime: "image/jpeg";
  base64: string;
}

export type ScrollDirection = "up" | "down";

export interface BrowserAdapter {
  /** "standin", "browserbase" or "local". */
  readonly provider: string;
  open(conversationId: string, url: string): Promise<PageInfo>;
  snapshot(conversationId: string): Promise<Snapshot>;
  /** Live description of a ref from the last snapshot (label and field kind), for the gate. */
  describe(conversationId: string, ref: string): Promise<SnapshotNode | undefined>;
  /** The focused element, for deciding whether Enter submits something risky. */
  focused(conversationId: string): Promise<Focused | undefined>;
  click(conversationId: string, ref: string): Promise<PageInfo>;
  type(conversationId: string, ref: string, text: string): Promise<PageInfo>;
  press(conversationId: string, key: string): Promise<PageInfo>;
  scroll(conversationId: string, direction: ScrollDirection, pixels?: number): Promise<PageInfo>;
  back(conversationId: string): Promise<PageInfo>;
  screenshot(conversationId: string): Promise<Screenshot>;
  /** Last known URL, title and screenshot (no browser call), for the side panel. */
  view(conversationId: string): { url: string; title: string; shot?: Screenshot; at: number } | undefined;
  close(conversationId: string): Promise<void>;
  closeAll(): Promise<void>;
}

export const MAX_NODES = 250;
export const SCREENSHOT_QUALITY = 80;

/** One line per node, indented by depth: `- button "Submit" [ref=e5]`. */
export function outline(s: Snapshot): string {
  const lines = s.nodes.map((n) => {
    const parts = [`${"  ".repeat(n.depth)}- ${n.role}`];
    if (n.name) parts.push(JSON.stringify(n.name));
    if (n.kind) parts.push(`(${n.kind})`);
    if (n.value !== undefined && n.kind !== "password") parts.push(`value=${JSON.stringify(n.value)}`);
    if (n.url) parts.push(`url=${n.url}`);
    parts.push(`[ref=${n.ref}]`);
    return parts.join(" ");
  });
  if (s.truncated) lines.push(`[snapshot stopped at ${MAX_NODES} nodes; scroll and snapshot again for more]`);
  return `Page: ${s.title}\nURL: ${s.url}\n${lines.join("\n")}`;
}

export class BrowserError extends Error {}

export function noPage(): never {
  throw new BrowserError("No page is open in this conversation. Call browser_open first.");
}

export function unknownRef(ref: string): never {
  throw new BrowserError(`No element ${ref} in the last snapshot. Call browser_snapshot and use a ref from it.`);
}
