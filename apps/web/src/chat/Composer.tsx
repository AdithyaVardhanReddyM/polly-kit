// Where you type. Enter sends, Shift+Enter starts a new line. While the agent works (or
// waits for you), Send becomes Stop.

import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";

export function Composer({ working, onSend, onStop }: { working: boolean; onSend(text: string): void; onStop(): void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const send = () => {
    const t = text.trim();
    if (!t || working) return;
    onSend(t);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <form
      className="pk-composer"
      onSubmit={(e) => {
        e.preventDefault();
        if (working) onStop();
        else send();
      }}
    >
      <textarea ref={ref} rows={1} value={text} placeholder="Message the agent" aria-label="Message" onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
      {working ? (
        <button type="submit" className="pk-button">
          Stop
        </button>
      ) : (
        <button type="submit" className="pk-button is-primary" disabled={!text.trim()}>
          Send
        </button>
      )}
    </form>
  );
}
