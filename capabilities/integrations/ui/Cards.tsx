import { useState } from "react";
import { call, type CardProps, s } from "./shared.ts";

interface RunData {
  nonce: string;
  app: string;
  name: string;
  action: string;
  args: unknown;
  class: "read" | "write" | "ask";
  choices: ("once" | "conversation" | "always")[];
}
interface ConnectData {
  app: string;
  name: string;
  url: string;
}

const LEVEL: Record<string, string> = { read: "reading", write: "reading and changing" };

/** `integrations.run`: Allow once, For this chat, Always, Deny. Always-ask actions get once or deny. */
export function RunCard({ approval, answer, api }: CardProps) {
  const d = approval.data as RunData | undefined;
  const [error, setError] = useState<string>();
  const waiting = approval.status === "waiting";
  const args = d?.args && JSON.stringify(d.args) !== "{}" ? JSON.stringify(d.args, null, 2) : undefined;
  const grant = async (choice: "conversation" | "always") => {
    if (!api || !d) return;
    try {
      await call(api, "/choice", { nonce: d.nonce, choice });
      answer("allow");
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const can = (c: "conversation" | "always") => Boolean(api && d?.choices.includes(c));
  return (
    <div style={s.card} role="group" aria-label={approval.title}>
      <p style={s.h}>{approval.title}</p>
      {d && <p style={s.muted}>{d.name}: {d.action}</p>}
      {approval.detail && <p style={s.muted}>{approval.detail}</p>}
      {args && <pre style={s.pre}>{args}</pre>}
      {error && <p style={s.error} role="alert">{error}</p>}
      {waiting && (
        <div style={s.actions}>
          <button style={s.primary} type="button" onClick={() => answer("allow")}>Allow once</button>
          {can("conversation") && d && (
            <button style={s.btn} type="button" onClick={() => grant("conversation")}>Allow {LEVEL[d.class]} {d.name} in this chat</button>
          )}
          {can("always") && d && (
            <button style={s.btn} type="button" onClick={() => grant("always")}>Always allow {LEVEL[d.class]} {d.name}</button>
          )}
          <button style={s.btn} type="button" onClick={() => answer("deny")}>Deny</button>
        </div>
      )}
      {approval.status === "denied" && <p style={s.muted}>Denied.</p>}
    </div>
  );
}

/** `integrations.connect`: open the sign-in link, then Done. */
export function ConnectCard({ approval, answer }: CardProps) {
  const d = approval.data as ConnectData | undefined;
  const safe = d && /^https:\/\//i.test(d.url) ? d.url : undefined;
  return (
    <div style={s.card} role="group" aria-label={approval.title}>
      <p style={s.h}>{approval.title}</p>
      {approval.detail && <p style={s.muted}>{approval.detail}</p>}
      {safe ? (
        <a style={s.link} href={safe} target="_blank" rel="noopener noreferrer">Open the {d?.name} sign-in</a>
      ) : (
        <p style={s.error} role="alert">The sign-in link is missing or not secure.</p>
      )}
      {approval.status === "waiting" && (
        <div style={s.actions}>
          <button style={s.primary} type="button" onClick={() => answer("allow")}>Done</button>
          <button style={s.btn} type="button" onClick={() => answer("deny")}>Not now</button>
        </div>
      )}
    </div>
  );
}
