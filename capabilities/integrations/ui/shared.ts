import type { CSSProperties } from "react";

// Local copy of `CapApi` from docs/contracts.md (capability-kit exports no UI types).
export interface CapApi {
  base: string; // "/cap/integrations"
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}

/** The part of `Approval` (packages/acp/src/items.ts) the cards read. */
export interface ApprovalView {
  id: string;
  title: string;
  detail?: string;
  card?: string;
  data?: unknown;
  status: "waiting" | "allowed" | "denied" | "cancelled";
}

export interface CardProps {
  approval: ApprovalView;
  answer(d: "allow" | "deny"): void;
  /** Not in the contract yet: without it the run card offers only Allow once and Deny. */
  api?: CapApi;
}

export async function call<T>(api: CapApi, path: string, body?: unknown): Promise<T> {
  const res = await api.fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `The apps request failed (${res.status}).`);
  return data;
}

export const s = {
  root: { fontFamily: "var(--pk-font)", color: "var(--pk-text)", display: "grid", gap: 12, padding: 12 } satisfies CSSProperties,
  card: { fontFamily: "var(--pk-font)", color: "var(--pk-text)", background: "var(--pk-surface)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius)", padding: 12, display: "grid", gap: 8 } satisfies CSSProperties,
  h: { margin: 0, fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  muted: { margin: 0, fontSize: 12, color: "var(--pk-text-muted)" } satisfies CSSProperties,
  row: { display: "flex", gap: 8, alignItems: "center", padding: "6px 0", borderTop: "1px solid var(--pk-border)", fontSize: 13 } satisfies CSSProperties,
  grow: { flex: 1, wordBreak: "break-word" } satisfies CSSProperties,
  pre: { margin: 0, fontSize: 12, background: "var(--pk-surface-2)", borderRadius: "var(--pk-radius-sm)", padding: 8, maxHeight: 160, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word" } satisfies CSSProperties,
  actions: { display: "flex", gap: 8, flexWrap: "wrap" } satisfies CSSProperties,
  btn: { font: "inherit", fontSize: 12, border: "1px solid var(--pk-border)", background: "var(--pk-surface)", color: "var(--pk-text)", borderRadius: "var(--pk-radius-sm)", padding: "4px 10px", cursor: "pointer" } satisfies CSSProperties,
  primary: { font: "inherit", fontSize: 12, border: "1px solid var(--pk-accent)", background: "var(--pk-accent-soft)", color: "var(--pk-text)", borderRadius: "var(--pk-radius-sm)", padding: "4px 10px", cursor: "pointer" } satisfies CSSProperties,
  error: { margin: 0, fontSize: 13, color: "var(--pk-danger)", background: "var(--pk-danger-soft)", borderRadius: "var(--pk-radius-sm)", padding: "6px 10px" } satisfies CSSProperties,
  link: { color: "var(--pk-accent)", fontSize: 13, wordBreak: "break-all" } satisfies CSSProperties,
};
