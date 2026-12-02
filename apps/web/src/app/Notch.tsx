// `?surface=notch`: the macOS shell's notch panel. Closed, it is a small ink bar that grows out of
// the hardware notch; open, a compact light chat on the newest conversation. The background stays transparent, and the
// page tells the shell which parts take clicks (`panel.hitRects`, shells/macos/docs/bridge.md).

import type { ConfigOption, Conversation } from "@polly-kit/agui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Chat } from "../chat/Chat.tsx";
import { DitherMark } from "../ui/Dither.tsx";

interface ShellBridge {
  postMessage(message: unknown): void;
}

const shell = (): ShellBridge | undefined => (window as unknown as { webkit?: { messageHandlers?: { app?: ShellBridge } } }).webkit?.messageHandlers?.app;
const post = (message: unknown) => shell()?.postMessage(message);

interface Props {
  conversation: Conversation | null;
  onActivity(): void;
  onOptions(options: ConfigOption[]): void;
}

export function Notch({ conversation, onActivity, onOptions }: Props) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.classList.add("pk-surface-notch");
    return () => document.documentElement.classList.remove("pk-surface-notch");
  }, []);

  const toggle = (next: boolean) => {
    setOpen(next);
    post({ type: "panel.open", open: next });
  };

  // Only the visible box takes clicks; everything around it passes through to the desktop.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const report = () => {
      const r = el.getBoundingClientRect();
      post({ type: "panel.hitRects", rects: [[Math.max(0, r.x), Math.max(0, r.y), r.width, r.height]] });
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  return (
    <div className="pk-notch" data-open={open || undefined}>
      <div ref={box} className="pk-notch-box">
        {open && conversation ? (
          <>
            <div className="pk-notch-bar">
              <span className="pk-notch-title">{conversation.title}</span>
              <button type="button" className="pk-button pk-button-small" onClick={() => toggle(false)}>
                Close
              </button>
            </div>
            <Chat key={conversation.id} conversation={conversation} onActivity={onActivity} onOptions={onOptions} />
          </>
        ) : (
          <button type="button" className="pk-notch-open" onClick={() => toggle(true)} disabled={!conversation} data-state={conversation?.state}>
            <DitherMark size={16} live={conversation?.state === "working"} />
            <span>{conversation?.state === "needs_you" ? "The agent needs you" : conversation?.state === "working" ? "Working" : conversation?.state === "stuck" ? "Stopped with an error" : "Ask the agent"}</span>
          </button>
        )}
      </div>
    </div>
  );
}
