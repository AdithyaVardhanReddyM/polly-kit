import type { Step } from "@polly-kit/acp/items";
import type { CapApi } from "./shared.ts";
import { LiveCall } from "./LiveCall.tsx";
import { s } from "./shared.ts";

/**
 * Chat renderer for the `app_place_call` step. With `api` and a known call id it shows the live
 * call card; otherwise one line. The renderer contract passes only `step`, so `api` is optional.
 */
export function PlaceCallStep({ step, api, callId }: { step: Step; api?: CapApi; callId?: string }) {
  const input = (step.input ?? {}) as { callee?: string; to?: string };
  const who = input.callee ?? "a number";
  if (api && callId) return <LiveCall api={api} callId={callId} />;
  return (
    <div style={{ ...s.card, padding: 10, boxShadow: "none" }}>
      <p style={s.line}>
        Phone call to {who}
        {input.to ? ` (${input.to})` : ""}
      </p>
      {step.status === "failed" && <p style={s.error} role="alert">The call step failed.</p>}
    </div>
  );
}
