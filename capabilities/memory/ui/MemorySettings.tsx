import { useEffect, useState } from "react";
import type { CapApi } from "@polly-kit/capability-kit";

interface Info {
  provider: string;
  location: string;
  note?: string;
}

const NAMES: Record<string, string> = { file: "File memory", glen: "Glen", mem0: "Mem0", zep: "Zep" };

/** Memory's Settings section: where memory lives. Keys and the provider choice are the shell's own controls. */
export function MemorySettings({ api }: { api: CapApi }) {
  const [info, setInfo] = useState<Info>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    api
      .fetch("/info")
      .then(async (r) => {
        if (!r.ok) throw new Error(`Could not read memory settings (${r.status}).`);
        setInfo((await r.json()) as Info);
      })
      .catch((err: Error) => setError(err.message));
  }, [api]);

  const p = { margin: "4px 0", fontSize: 13, color: "var(--pk-text-muted)" };
  return (
    <div style={{ fontFamily: "var(--pk-font)", color: "var(--pk-text)" }}>
      {error && <p style={{ ...p, color: "var(--pk-danger)" }} role="alert">{error}</p>}
      {info && (
        <>
          <p style={{ ...p, color: "var(--pk-text)" }}>
            {NAMES[info.provider] ?? info.provider}: {info.location}
          </p>
          {info.provider === "file" && <p style={p}>Plain markdown files, one line per entry. You can open and edit them by hand.</p>}
          {info.note && <p style={p}>{info.note}</p>}
        </>
      )}
    </div>
  );
}
