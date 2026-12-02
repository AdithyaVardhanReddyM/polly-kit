import { useCallback, useEffect, useState, type CSSProperties } from "react";
import type { CapApi } from "@polly-kit/capability-kit";

interface View {
  provider: string;
  open: boolean;
  url: string;
  title: string;
  at: number;
  shot: string | null;
}

const POLL_MS = 2000;

const box: CSSProperties = {
  fontFamily: "var(--pk-font)", color: "var(--pk-text)", display: "flex", flexDirection: "column", gap: 10, padding: 12,
};
const bar: CSSProperties = {
  display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", background: "var(--pk-surface-2)",
  border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)", fontSize: 13, minWidth: 0,
};
const button: CSSProperties = {
  font: "inherit", fontSize: 13, padding: "4px 10px", color: "var(--pk-text)", background: "var(--pk-surface)",
  border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)", cursor: "pointer",
};

/** Side panel: the URL and the last screenshot of this conversation's tab. */
export function BrowserPanel({ conversationId, api }: { conversationId: string; api: CapApi }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const q = `?conversationId=${encodeURIComponent(conversationId)}`;

  const load = useCallback(async () => {
    try {
      const r = await api.fetch(`/view${q}`);
      if (!r.ok) throw new Error(String(r.status));
      setView((await r.json()) as View);
      setError("");
    } catch {
      setError("Could not load the browser view.");
    }
  }, [api, q]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const refresh = async () => {
    const r = await api.fetch(`/refresh${q}`, { method: "POST" }).catch(() => null);
    if (!r?.ok) setError("Could not take a new screenshot.");
    await load();
  };

  return (
    <div style={box}>
      <div style={bar}>
        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: view?.url ? "var(--pk-text)" : "var(--pk-text-muted)" }} title={view?.url}>
          {view?.open ? view.url : "No page open in this conversation."}
        </span>
        {view?.open && <button type="button" style={button} onClick={() => void refresh()}>Refresh</button>}
      </div>
      {error && <div role="alert" style={{ fontSize: 13, color: "var(--pk-danger)", background: "var(--pk-danger-soft)", padding: "6px 10px", borderRadius: "var(--pk-radius-sm)" }}>{error}</div>}
      {view?.shot ? (
        <img
          src={`data:image/jpeg;base64,${view.shot}`}
          alt={view.title ? `Screenshot of ${view.title}` : "Screenshot of the page"}
          style={{ width: "100%", borderRadius: "var(--pk-radius)", border: "1px solid var(--pk-border)", boxShadow: "var(--pk-shadow)", background: "var(--pk-surface)" }}
        />
      ) : view?.open ? (
        <div style={{ fontSize: 13, color: "var(--pk-text-muted)" }}>No screenshot yet. Press Refresh to take one.</div>
      ) : null}
      {view?.title && <div style={{ fontSize: 13, color: "var(--pk-text-muted)" }}>{view.title}</div>}
    </div>
  );
}
