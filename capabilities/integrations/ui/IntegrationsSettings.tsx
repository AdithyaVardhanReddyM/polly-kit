import { useEffect, useState } from "react";
import { type CapApi, call, s } from "./shared.ts";

/** Settings section: where grants are kept. The key and the provider choice are the shell's own controls. */
export function IntegrationsSettings({ api }: { api: CapApi }) {
  const [info, setInfo] = useState<{ provider: string; grantsFile: string }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    call<{ provider: string; grantsFile: string }>(api, "/info").then(setInfo, (err: Error) => setError(err.message));
  }, [api]);
  return (
    <div style={{ fontFamily: "var(--pk-font)", color: "var(--pk-text)", display: "grid", gap: 4 }}>
      {error && <p style={s.error} role="alert">{error}</p>}
      {info && (
        <>
          <p style={{ ...s.muted, color: "var(--pk-text)" }}>Grants are saved in {info.grantsFile}</p>
          <p style={s.muted}>Remove a grant in the Apps panel, or edit the file by hand. It is read on every call.</p>
        </>
      )}
    </div>
  );
}
