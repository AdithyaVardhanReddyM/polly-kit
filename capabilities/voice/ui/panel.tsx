import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { ServerFrame, VoiceState } from "../src/session.ts";
import { startAudio, type VoiceAudio } from "./audio.ts";

/** The page's handle on this capability's routes (docs/contracts.md, "Capability UI export"). */
export interface CapApi {
  base: string;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  ws(path: string): WebSocket;
}

export const SPACE_KEY = "pk.voice.space";
export const spaceToTalk = () => localStorage.getItem(SPACE_KEY) !== "off";

interface Line {
  who: "user" | "voice";
  text: string;
}

// Words appear only when something is wrong or needs the user.
const STATE_WORDS: Partial<Record<VoiceState, string>> = {
  reconnecting: "Reconnecting…",
  heard_nothing: "Heard nothing. Hold the button while you speak.",
};

const typingTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

export function VoicePanel({ conversationId, api }: { conversationId: string; api: CapApi }) {
  const [on, setOn] = useState(false);
  const [state, setState] = useState<VoiceState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [holding, setHolding] = useState(false);
  const ws = useRef<WebSocket | null>(null);
  const audio = useRef<VoiceAudio | null>(null);
  const held = useRef(false);
  const newLine = useRef(true);

  const sendJson = (f: object) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(f));
  };

  const hangUp = useCallback(() => {
    sendJson({ type: "stop" });
    ws.current?.close();
    ws.current = null;
    audio.current?.stop();
    audio.current = null;
    held.current = false;
    setHolding(false);
    setOn(false);
  }, []);

  const start = async () => {
    setError(null);
    setLines([]);
    const sock = api.ws(`/live?conversationId=${encodeURIComponent(conversationId)}`);
    sock.binaryType = "arraybuffer";
    ws.current = sock;
    try {
      audio.current = await startAudio((pcm) => {
        if (sock.readyState === WebSocket.OPEN) sock.send(pcm);
      });
    } catch {
      sock.close();
      ws.current = null;
      setError("The microphone is blocked or missing. Allow it in the browser and try again.");
      return;
    }
    setOn(true);
    sock.onopen = () => sock.send(JSON.stringify({ type: "start" }));
    if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "start" }));
    sock.onmessage = (m) => {
      if (typeof m.data !== "string") return audio.current?.play(m.data as ArrayBuffer);
      let f: ServerFrame;
      try {
        f = JSON.parse(m.data) as ServerFrame;
      } catch {
        return;
      }
      if (f.type === "state") {
        setState(f.state);
        if (f.state === "ended") hangUp();
      } else if (f.type === "error") setError(f.message);
      else if (f.type === "transcript") {
        setLines((ls) => {
          const last = ls[ls.length - 1];
          if (last && last.who === f.who && !newLine.current) return [...ls.slice(0, -1), { who: f.who, text: last.text + f.text }];
          newLine.current = false;
          return [...ls, { who: f.who, text: f.text }].slice(-50);
        });
      }
    };
    sock.onclose = () => {
      if (ws.current === sock) hangUp();
    };
  };

  const down = useCallback(() => {
    if (held.current || !audio.current) return;
    held.current = true;
    setHolding(true);
    newLine.current = true;
    audio.current.flush();
    sendJson({ type: "ptt.down" });
    audio.current.setSending(true);
  }, []);

  const up = useCallback(() => {
    if (!held.current) return;
    held.current = false;
    setHolding(false);
    newLine.current = true;
    audio.current?.setSending(false);
    sendJson({ type: "ptt.up" });
  }, []);

  useEffect(() => {
    if (!on || !spaceToTalk()) return;
    const kd = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || typingTarget(e.target)) return;
      e.preventDefault();
      down();
    };
    const ku = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      e.preventDefault();
      up();
    };
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
      window.removeEventListener("blur", up);
    };
  }, [on, down, up]);

  useEffect(() => hangUp, [conversationId, hangUp]);

  const words = error ?? (state ? STATE_WORDS[state] : undefined);

  return (
    <section style={S.panel} aria-label="Voice">
      {words && (
        <p role="status" style={error ? S.error : S.note}>
          {words}
        </p>
      )}
      {!on ? (
        <button type="button" style={S.primary} onClick={() => void start()}>
          Start voice
        </button>
      ) : (
        <div style={S.row}>
          <button
            type="button"
            style={{ ...S.talk, ...(holding ? S.talkHeld : null) }}
            aria-pressed={holding}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              down();
            }}
            onPointerUp={up}
            onPointerCancel={up}
            onLostPointerCapture={up}
          >
            {holding ? "Release to send" : spaceToTalk() ? "Hold to talk (Space)" : "Hold to talk"}
          </button>
          <button type="button" style={S.secondary} onClick={hangUp}>
            End
          </button>
        </div>
      )}
      <ol style={S.lines} aria-live="polite">
        {lines.map((l, i) => (
          <li key={i} style={S.line}>
            <span style={S.who}>{l.who === "user" ? "You" : "Voice"}</span> {l.text}
          </li>
        ))}
      </ol>
    </section>
  );
}

const S: Record<string, CSSProperties> = {
  panel: { display: "flex", flexDirection: "column", gap: 12, padding: 16, fontFamily: "var(--pk-font)", color: "var(--pk-text)" },
  row: { display: "flex", gap: 8 },
  primary: {
    padding: "10px 16px",
    borderRadius: "var(--pk-radius-sm)",
    border: "1px solid var(--pk-border)",
    background: "var(--pk-accent)",
    color: "var(--pk-surface)",
    font: "inherit",
    cursor: "pointer",
  },
  talk: {
    flex: 1,
    padding: "18px 16px",
    borderRadius: "var(--pk-radius)",
    border: "1px solid var(--pk-border)",
    background: "var(--pk-surface)",
    color: "var(--pk-text)",
    font: "inherit",
    cursor: "pointer",
    userSelect: "none",
    touchAction: "none",
    boxShadow: "var(--pk-shadow)",
  },
  talkHeld: { background: "var(--pk-accent-soft)", borderColor: "var(--pk-accent)" },
  secondary: {
    padding: "10px 16px",
    borderRadius: "var(--pk-radius-sm)",
    border: "1px solid var(--pk-border)",
    background: "var(--pk-surface-2)",
    color: "var(--pk-text)",
    font: "inherit",
    cursor: "pointer",
  },
  note: { margin: 0, padding: "8px 12px", borderRadius: "var(--pk-radius-sm)", background: "var(--pk-yellow-soft)", color: "var(--pk-text)" },
  error: { margin: 0, padding: "8px 12px", borderRadius: "var(--pk-radius-sm)", background: "var(--pk-danger-soft)", color: "var(--pk-danger)" },
  lines: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 },
  line: { lineHeight: 1.45 },
  who: { color: "var(--pk-text-muted)", fontWeight: 600 },
};
