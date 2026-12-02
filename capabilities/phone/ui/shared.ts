import type { CSSProperties } from "react";
import type { Call } from "../src/service.ts";

// Local copies of the contract shapes (docs/contracts.md); `@polly-kit/acp` has no package yet.
export interface CapApi {
  base: string; // "/cap/phone"
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}

export interface ApprovalLike {
  id: string;
  title: string;
  detail?: string;
  card?: string;
  data?: unknown;
  status: "waiting" | "allowed" | "denied" | "cancelled";
}

export interface StepLike {
  id: string;
  tool?: string;
  title: string;
  status: "pending" | "running" | "done" | "failed";
  input?: unknown;
  output?: string;
}

export async function send<T>(api: CapApi, path: string, body?: unknown): Promise<T> {
  const res = await api.fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Phone request failed (${res.status}).`);
  return data;
}

/** The call's state in words. */
export function said(c: Call): string {
  switch (c.status) {
    case "waiting":
      return "Waiting for you";
    case "ringing":
      return "Ringing";
    case "live":
      return "On the call";
    case "wrapping":
      return "Call over, reading the result";
    case "done":
      return c.endedBy === "takeover" ? "You took the call over" : c.endedBy === "you" ? "You ended the call" : "Call ended";
    case "failed":
      return `Did not go through: ${c.error}`;
    case "cancelled":
      return "Not placed";
  }
}

export const s = {
  card: { fontFamily: "var(--pk-font)", color: "var(--pk-text)", background: "var(--pk-surface)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius)", boxShadow: "var(--pk-shadow)", padding: 14, display: "grid", gap: 10 } satisfies CSSProperties,
  h: { margin: 0, fontSize: 15, fontWeight: 600 } satisfies CSSProperties,
  muted: { margin: 0, fontSize: 12, color: "var(--pk-text-muted)" } satisfies CSSProperties,
  label: { display: "grid", gap: 4, fontSize: 12, color: "var(--pk-text-muted)" } satisfies CSSProperties,
  input: { font: "inherit", fontSize: 13, border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)", padding: "6px 8px", background: "var(--pk-bg)", color: "var(--pk-text)" } satisfies CSSProperties,
  row: { display: "flex", gap: 8, flexWrap: "wrap" } satisfies CSSProperties,
  primary: { font: "inherit", fontSize: 13, fontWeight: 600, border: "1px solid var(--pk-accent)", background: "var(--pk-accent)", color: "var(--pk-bg)", borderRadius: "var(--pk-radius-sm)", padding: "6px 14px", cursor: "pointer" } satisfies CSSProperties,
  btn: { font: "inherit", fontSize: 13, border: "1px solid var(--pk-border)", background: "var(--pk-surface)", color: "var(--pk-text)", borderRadius: "var(--pk-radius-sm)", padding: "6px 14px", cursor: "pointer" } satisfies CSSProperties,
  error: { margin: 0, fontSize: 13, color: "var(--pk-danger)", background: "var(--pk-danger-soft)", borderRadius: "var(--pk-radius-sm)", padding: "6px 10px" } satisfies CSSProperties,
  note: { margin: 0, fontSize: 12, color: "var(--pk-text-muted)", background: "var(--pk-yellow-soft)", borderRadius: "var(--pk-radius-sm)", padding: "6px 10px" } satisfies CSSProperties,
  line: { margin: 0, fontSize: 13, lineHeight: 1.45 } satisfies CSSProperties,
  who: { fontWeight: 600, marginRight: 6 } satisfies CSSProperties,
};
