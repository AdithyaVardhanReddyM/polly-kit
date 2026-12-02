// The one list of keyboard shortcuts. The listener below and the Keyboard card in Settings both
// read it, so a shortcut added here is documented by adding it. Browser-reserved keys (Cmd+N,
// Cmd+T, Cmd+W) are avoided on purpose.

import { useEffect, useRef } from "react";

export type HotkeyId = "new-chat" | "settings" | "focus-composer" | "toggle-panel" | "stop";

export interface Hotkey {
  id: HotkeyId;
  label: string;
  /** Lower-case key, as in KeyboardEvent.key. */
  key: string;
  mod?: boolean; // Cmd on macOS, Ctrl elsewhere
  shift?: boolean;
  /** Fires even while typing in a field. */
  inFields?: boolean;
}

export const HOTKEYS: readonly Hotkey[] = [
  { id: "new-chat", label: "New chat", key: "o", mod: true, shift: true, inFields: true },
  { id: "settings", label: "Settings", key: ",", mod: true, inFields: true },
  { id: "toggle-panel", label: "Show or hide the side panel", key: ".", mod: true, inFields: true },
  { id: "focus-composer", label: "Write a message", key: "/" },
  { id: "stop", label: "Stop the agent", key: "escape", inFields: true },
];

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The keys as the user's platform writes them, e.g. ["⌘", "⇧", "O"] or ["Ctrl", "Shift", "O"]. */
export function keysOf(h: Hotkey): string[] {
  const out: string[] = [];
  if (h.mod) out.push(isMac ? "⌘" : "Ctrl");
  if (h.shift) out.push(isMac ? "⇧" : "Shift");
  out.push(h.key === "escape" ? "Esc" : h.key.length === 1 ? h.key.toUpperCase() : h.key);
  return out;
}

export function matches(h: Hotkey, e: KeyboardEvent): boolean {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  return e.key.toLowerCase() === h.key && !!h.mod === mod && !!h.shift === e.shiftKey && !e.altKey;
}

const typing = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Calls `on[id]` for each shortcut pressed. Handlers can change between renders. */
export function useHotkeys(on: Partial<Record<HotkeyId, () => boolean | void>>): void {
  const ref = useRef(on);
  ref.current = on;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      for (const h of HOTKEYS) {
        if (!matches(h, e)) continue;
        if (!h.inFields && typing(e.target)) continue;
        const run = ref.current[h.id];
        if (!run) continue;
        // A handler returns false when it had nothing to do, so the key keeps its usual job.
        if (run() === false) continue;
        e.preventDefault();
        return;
      }
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);
}
