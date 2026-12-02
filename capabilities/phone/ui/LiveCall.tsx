import { useEffect, useState } from "react";
import type { Call } from "../src/service.ts";
import { type CapApi, s, said, send } from "./shared.ts";

/** Keeps one call up to date over the `/live` socket. */
export function useCall(api: CapApi, id: string): [Call | undefined, (c: Call) => void] {
  const [call, setCall] = useState<Call>();
  useEffect(() => {
    let live = true;
    void send<Call>(api, `/call?id=${encodeURIComponent(id)}`).then((c) => live && setCall(c), () => undefined);
    const ws = api.ws("/live");
    ws.onmessage = (e) => {
      const msg = JSON.parse(String(e.data)) as { type: string; call: Call };
      if (msg.type === "call" && msg.call.id === id) setCall(msg.call);
    };
    return () => {
      live = false;
      ws.close();
    };
  }, [api, id]);
  return [call, setCall];
}

/** One call, kept live by its own socket. */
export function LiveCall({ api, callId }: { api: CapApi; callId: string }) {
  const [call, setCall] = useCall(api, callId);
  return call ? <CallView api={api} call={call} onChange={setCall} /> : null;
}

/** A call on its way or over: status in words, the transcript, End call and Take over. */
export function CallView({ api, call, onChange }: { api: CapApi; call: Call; onChange(c: Call): void }) {
  const [error, setError] = useState<string>();
  const act = async (path: string) => {
    setError(undefined);
    try {
      onChange(await send<Call>(api, path, { id: call.id }));
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const on = call.status === "ringing" || call.status === "live";
  return (
    <section style={s.card} aria-label={`Call to ${call.brief.callee}`}>
      <h3 style={s.h}>Call to {call.brief.callee}</h3>
      <p style={call.status === "failed" ? s.error : s.muted} role={call.status === "failed" ? "alert" : undefined}>
        {said(call)}
        {call.duration > 0 ? `, ${Math.floor(call.duration / 60)}:${String(call.duration % 60).padStart(2, "0")}` : ""}
      </p>
      {call.transcript.length > 0 && (
        <div style={{ display: "grid", gap: 4, maxHeight: 240, overflowY: "auto" }} aria-live="polite">
          {call.transcript.map((l, i) => (
            <p key={i} style={s.line}>
              <span style={s.who}>{l.role === "agent" ? "Assistant" : "Them"}</span>
              {l.text}
            </p>
          ))}
        </div>
      )}
      {call.result && (
        <div style={{ display: "grid", gap: 2 }}>
          {call.result.summary && <p style={s.line}>{call.result.summary}</p>}
          {call.result.reference && <p style={s.muted}>Reference: {call.result.reference}</p>}
          {call.result.follow_up && <p style={s.muted}>Still to do: {call.result.follow_up}</p>}
        </div>
      )}
      {error && <p style={s.error} role="alert">{error}</p>}
      {on && (
        <div style={s.row}>
          <button style={s.btn} type="button" onClick={() => act("/calls/end")}>End call</button>
          {call.status === "live" && <button style={s.btn} type="button" onClick={() => act("/calls/takeover")}>Take over</button>}
        </div>
      )}
    </section>
  );
}
