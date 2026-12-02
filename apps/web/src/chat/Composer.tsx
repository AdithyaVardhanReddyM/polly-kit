// Where you type. Enter sends, Shift+Enter starts a new line, / from anywhere focuses it. While
// the agent works, Enter queues the message: queued messages go as one follow-up when the turn
// ends, so you can steer without stopping. Stop (or Esc) cancels the turn. A dithered comet runs
// along the top edge while the agent works.

import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { HOTKEYS, keysOf, useHotkeys } from "../app/hotkeys.ts";
import { DitherScan } from "../ui/Dither.tsx";
import { IconArrowUp, IconStop, IconX } from "../ui/icons.tsx";

interface Props {
  working: boolean;
  /** The agent waits on an answer from you. */
  waiting?: boolean;
  queued?: string[];
  disabled?: boolean;
  onSend(text: string): void;
  onQueue?(text: string): void;
  onUnqueue?(index: number): void;
  onStop(): void;
}

const stopKeys = keysOf(HOTKEYS.find((h) => h.id === "stop")!).join(" ");

export function Composer({ working, waiting = false, queued = [], disabled = false, onSend, onQueue, onUnqueue, onStop }: Props) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  useHotkeys({
    "focus-composer": () => {
      if (!ref.current || disabled) return false;
      ref.current.focus();
    },
  });

  const submit = () => {
    const t = text.trim();
    if (!t || disabled) return;
    if (working) {
      if (!onQueue) return;
      onQueue(t);
    } else onSend(t);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const status = waiting ? "Waiting for your answer" : working ? "Working" : null;
  const placeholder = disabled ? "Install the agent to start" : working ? (onQueue ? "Add a follow-up; it goes when this turn ends" : "The agent is working") : "Message the agent";

  return (
    <form
      className="pk-composer"
      data-working={working || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <DitherScan active={working && !waiting} />
      {queued.length > 0 && (
        <ul className="pk-queue" aria-label="Queued messages">
          {queued.map((q, i) => (
            <li key={i}>
              <span className="pk-queue-label">Next</span>
              <span className="pk-queue-text">{q}</span>
              {onUnqueue && (
                <button type="button" className="pk-icon-button is-small" aria-label="Remove from the queue" onClick={() => onUnqueue(i)}>
                  <IconX size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <textarea
        id="pk-composer-input"
        ref={ref}
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label="Message"
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
      />
      <div className="pk-composer-bar">
        <span className="pk-composer-status" aria-live="polite">
          {status ? (
            <>
              <strong>{status}</strong>
              {working && !waiting && <span className="pk-muted"> · {stopKeys} to stop</span>}
            </>
          ) : (
            <span className="pk-muted">
              <kbd className="pk-kbd">Enter</kbd> to send · <kbd className="pk-kbd">Shift</kbd> <kbd className="pk-kbd">Enter</kbd> for a new line
            </span>
          )}
        </span>
        {working && (
          <button type="button" className="pk-button pk-stop" onClick={onStop}>
            <IconStop size={14} />
            Stop
          </button>
        )}
        {(!working || text.trim()) && (
          <button type="submit" className="pk-send" disabled={!text.trim() || disabled || (working && !onQueue)} aria-label={working ? "Queue message" : "Send"} title={working ? "Queue message" : "Send"}>
            <IconArrowUp size={18} />
          </button>
        )}
      </div>
    </form>
  );
}
