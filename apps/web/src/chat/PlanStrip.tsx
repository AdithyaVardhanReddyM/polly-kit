// The agent's plan as one strip: a row of cells (done, the step in progress as a dithered cell,
// still to do), "2 of 5" and the entry in progress, replaced on each update. Opens to the list.

import type { Plan } from "@polly-kit/agui";
import { useState } from "react";
import { IconCheck, IconChevron } from "../ui/icons.tsx";

export function PlanStrip({ plan }: { plan: Plan }) {
  const [open, setOpen] = useState(false);
  const now = plan.entries.find((e) => e.status === "in_progress") ?? plan.entries.find((e) => e.status === "pending");
  return (
    <section className="pk-plan" aria-label="Plan" data-open={open || undefined}>
      <button type="button" className="pk-plan-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="pk-plan-cells" aria-hidden>
          {plan.entries.map((e, i) => (
            <span key={i} className="pk-plan-cell" data-status={e.status} />
          ))}
        </span>
        <span className="pk-plan-count">
          {plan.done} of {plan.entries.length}
        </span>
        <span className="pk-plan-now">{now ? now.content : "All done"}</span>
        <IconChevron size={14} className="pk-chev is-up" data-open={open || undefined} />
      </button>
      {open && (
        <ol className="pk-plan-list">
          {plan.entries.map((e, i) => (
            <li key={i} data-status={e.status}>
              <span className="pk-plan-mark" aria-hidden>
                {e.status === "completed" ? <IconCheck size={12} /> : i + 1}
              </span>
              <span>{e.content}</span>
              {e.status === "in_progress" && <span className="pk-plan-tag">Now</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
