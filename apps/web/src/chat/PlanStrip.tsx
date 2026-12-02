// The agent's plan as one strip ("Plan 2/5" and the entry in progress), replaced on each
// update. Opens to the whole list.

import type { Plan } from "@polly-kit/agui";
import { useState } from "react";

export function PlanStrip({ plan }: { plan: Plan }) {
  const [open, setOpen] = useState(false);
  const now = plan.entries.find((e) => e.status === "in_progress") ?? plan.entries.find((e) => e.status === "pending");
  return (
    <section className="pk-plan" aria-label="Plan">
      <button type="button" className="pk-plan-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="pk-plan-count">
          Plan {plan.done}/{plan.entries.length}
        </span>
        <span className="pk-plan-now">{now ? now.content : "All done"}</span>
        <span className="pk-chevron" data-open={open || undefined} aria-hidden />
      </button>
      {open && (
        <ol className="pk-plan-list">
          {plan.entries.map((e, i) => (
            <li key={i} data-status={e.status}>
              <span className="pk-plan-mark" aria-hidden>
                {e.status === "completed" ? "✓" : i + 1}
              </span>
              {e.content}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
