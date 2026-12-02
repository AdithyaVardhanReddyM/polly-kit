import { useEffect, useState } from "react";
import type { Call } from "../src/service.ts";
import { CallView } from "./LiveCall.tsx";
import { type CapApi, s, send } from "./shared.ts";

/** Side panel tab: this conversation's calls, newest first, each as a live card. */
export function CallsPanel({ conversationId, api }: { conversationId: string; api: CapApi }) {
  const [calls, setCalls] = useState<Call[]>([]);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const q = `conversationId=${encodeURIComponent(conversationId)}`;
    send<Call[]>(api, `/calls?${q}`).then((c) => live && setCalls(c), (err: Error) => live && setError(err.message));
    const ws = api.ws(`/live?${q}`);
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as { type: string; call: Call };
      if (msg.type !== "call") return;
      setCalls((all) => [msg.call, ...all.filter((c) => c.id !== msg.call.id)].sort((a, b) => b.createdAt - a.createdAt));
    };
    return () => {
      live = false;
      ws.close();
    };
  }, [api, conversationId]);
  return (
    <div style={{ fontFamily: "var(--pk-font)", display: "grid", gap: 12, padding: 12 }}>
      {error && <p style={s.error} role="alert">{error}</p>}
      {!error && calls.length === 0 && <p style={s.muted}>No calls in this conversation yet.</p>}
      {calls.map((c) => (
        <CallView key={c.id} api={api} call={c} onChange={(n) => setCalls((all) => all.map((x) => (x.id === n.id ? n : x)))} />
      ))}
    </div>
  );
}
