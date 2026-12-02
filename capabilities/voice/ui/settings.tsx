import { useEffect, useState } from "react";
import type { CapApi } from "@polly-kit/capability-kit";
import { SPACE_KEY, spaceToTalk } from "./panel.tsx";

const NAMES: Record<string, string> = { gemini: "Gemini Live", openai: "OpenAI Realtime" };

export function VoiceSettings({ api }: { api: CapApi }) {
  const [info, setInfo] = useState<{ provider: string; model: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [space, setSpace] = useState(spaceToTalk);

  useEffect(() => {
    let live = true;
    api
      .fetch("/info")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => live && setInfo(j as { provider: string; model: string }))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [api]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontFamily: "var(--pk-font)", color: "var(--pk-text)" }}>
      {failed && <p style={{ margin: 0, color: "var(--pk-danger)" }}>Could not read the voice settings.</p>}
      {info && (
        <p style={{ margin: 0, color: "var(--pk-text-muted)" }}>
          {info.provider === "standin"
            ? "Voice runs on its stand-in: scripted replies and a tone, no key. Add a Gemini or OpenAI key to use a real voice."
            : `Voice uses ${NAMES[info.provider] ?? info.provider} (${info.model}).`}
        </p>
      )}
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="checkbox"
          checked={space}
          onChange={(e) => {
            localStorage.setItem(SPACE_KEY, e.target.checked ? "on" : "off");
            setSpace(e.target.checked);
          }}
        />
        Hold Space to talk
      </label>
    </div>
  );
}
