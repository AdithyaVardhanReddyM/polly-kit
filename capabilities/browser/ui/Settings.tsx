import { useEffect, useState } from "react";
import type { CapApi } from "@polly-kit/capability-kit";

const NAMES: Record<string, string> = { standin: "built-in pages (stand-in)", browserbase: "Browserbase", local: "Chrome on this computer" };

export function BrowserSettings({ api }: { api: CapApi }) {
  const [provider, setProvider] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    api.fetch("/info").then((r) => r.json() as Promise<{ provider: string }>).then((b) => setProvider(b.provider), () => setNote("Could not read the browser settings."));
  }, [api]);

  const closeAll = async () => {
    const r = await api.fetch("/close-all", { method: "POST" }).catch(() => null);
    setNote(r?.ok ? "All browser tabs are closed." : "Could not close the browser tabs.");
  };

  return (
    <div style={{ fontFamily: "var(--pk-font)", fontSize: 14, color: "var(--pk-text)", display: "flex", flexDirection: "column", gap: 8 }}>
      {provider && <div>Pages open in {NAMES[provider] ?? provider}.</div>}
      <div style={{ color: "var(--pk-text-muted)", fontSize: 13 }}>
        Set BROWSERBASE_API_KEY for cloud browsers, or APP_BROWSER_LOCAL=1 to use the Chrome installed here (its profile lives in the app data folder).
        Typing a password and clicking send, pay, buy, delete or submit always ask you first.
      </div>
      <div>
        <button
          type="button"
          onClick={() => void closeAll()}
          style={{ font: "inherit", fontSize: 13, padding: "4px 10px", color: "var(--pk-text)", background: "var(--pk-surface)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)", cursor: "pointer" }}
        >
          Close all browser tabs
        </button>
      </div>
      {note && <div style={{ fontSize: 13, color: note.startsWith("Could") ? "var(--pk-danger)" : "var(--pk-text-muted)" }}>{note}</div>}
    </div>
  );
}
