// A permission ask: what the agent wants to do, its input, and one button per option the
// harness offered. A capability can draw its own card for `approval.card` (slots.ts).

import type { Approval } from "@polly-kit/agui";
import { useState } from "react";
import { capApi } from "../app/api.ts";
import { slots } from "../app/slots.ts";

export function ApprovalCard({ approval, answer }: { approval: Approval; answer(decision: string): Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = async (decision: string) => {
    setBusy(decision);
    setError(null);
    try {
      await answer(decision);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  const owner = approval.card ? slots.find((s) => s.ui.cards?.[approval.card!]) : undefined;
  const Custom = owner && approval.card ? owner.ui.cards?.[approval.card] : undefined;
  if (owner && Custom) return <Custom approval={approval} answer={(d) => void pick(d)} api={capApi(owner.id)} />;

  // One main button: the first allow option the harness offered.
  const primary = approval.options.find((o) => o.kind === "allow_once" || o.kind === "allow_always")?.id;
  return (
    <section className="pk-ask" aria-label="Permission request">
      <header>
        <span className="pk-ask-label">Needs your permission</span>
        <h3>{approval.title}</h3>
      </header>
      {approval.detail && <pre className="pk-pre">{approval.detail}</pre>}
      <div className="pk-ask-actions">
        {approval.options.map((o) => (
          <button key={o.id} type="button" className={o.id === primary ? "pk-button is-primary" : "pk-button"} disabled={busy !== null} onClick={() => void pick(o.id)}>
            {busy === o.id ? "Sending…" : o.label}
          </button>
        ))}
      </div>
      {error && <p className="pk-step-error">{error}</p>}
    </section>
  );
}
