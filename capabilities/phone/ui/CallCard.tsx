import { type FormEvent, useState } from "react";
import type { Brief } from "../src/brief.ts";
import type { Approval } from "@polly-kit/acp/items";
import { type CapApi, s, send } from "./shared.ts";

const FIELDS: { key: keyof Brief; label: string; long?: boolean }[] = [
  { key: "to", label: "Number" },
  { key: "callee", label: "Who" },
  { key: "goal", label: "Goal", long: true },
  { key: "details", label: "Details it may use", long: true },
  { key: "flexibility", label: "It may accept instead", long: true },
  { key: "never_agree_to", label: "Never agree to", long: true },
  { key: "may_share", label: "It may share about you", long: true },
];

/**
 * The `phone.call` approval card: the brief, editable, with Call now and Not now. Nothing dials
 * until Call now. Edits are saved (and screened again) on the server before the card answers.
 * `api` is optional because the card contract passes none; without it the brief is read-only.
 */
export function CallCard({ approval, answer, api }: { approval: Approval; answer(d: "allow" | "deny"): void; api?: CapApi }) {
  const data = approval.data as { callId: string; brief: Brief; standin?: boolean } | undefined;
  const [brief, setBrief] = useState<Brief | undefined>(data?.brief);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!data || !brief) return <div style={s.card}><p style={s.error} role="alert">This call card has no brief.</p></div>;
  const open = approval.status === "waiting";

  const callNow = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const changes = Object.fromEntries(FIELDS.filter((f) => brief[f.key] !== data.brief[f.key]).map((f) => [f.key, brief[f.key]]));
      if (api && Object.keys(changes).length) await send(api, "/calls/brief", { id: data.callId, brief: changes });
      answer("allow");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form style={s.card} onSubmit={callNow} aria-label={approval.title}>
      <h3 style={s.h}>{approval.title}</h3>
      <p style={s.muted}>The assistant says it is an AI assistant and knows only this brief.</p>
      {data.standin && <p style={s.note}>Stand-in: no call leaves this computer.</p>}
      {FIELDS.map((f) => (
        <label key={f.key} style={s.label}>
          {f.label}
          {f.long ? (
            <textarea style={{ ...s.input, minHeight: 44, resize: "vertical" }} value={String(brief[f.key] ?? "")} readOnly={!open || !api} maxLength={1200} onChange={(e) => setBrief({ ...brief, [f.key]: e.target.value })} />
          ) : (
            <input style={s.input} value={String(brief[f.key] ?? "")} readOnly={!open || !api} maxLength={120} onChange={(e) => setBrief({ ...brief, [f.key]: e.target.value })} />
          )}
        </label>
      ))}
      {brief.questions.length > 0 && <p style={s.muted}>It will ask: {brief.questions.join("; ")}</p>}
      {error && <p style={s.error} role="alert">{error}</p>}
      {open && (
        <div style={s.row}>
          <button style={s.primary} type="submit" disabled={busy}>Call now</button>
          <button style={s.btn} type="button" disabled={busy} onClick={() => answer("deny")}>Not now</button>
        </div>
      )}
      {approval.status === "denied" && <p style={s.muted}>Not placed.</p>}
    </form>
  );
}
