// What an opened step shows, by its kind: an edit's diff, a command's last lines, where a read
// or search looked, else the step's own text. Each body gets the whole step (the tool call's
// arguments), so a capability's renderer has the same input.

import { useState } from "react";
import type { FileDiff, Step } from "@polly-kit/agui";
import { type DiffLine, diffOf } from "./diff.ts";

/** Lines shown before "Show all". */
export const FOLD = 14;

export const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;

/** The last `n` lines of `text` and how many were left out. */
export function lastLines(text: string, n = FOLD): { lines: string[]; hidden: number } {
  const all = text.replace(/\s+$/, "").split("\n");
  if (all.length === 1 && all[0] === "") return { lines: [], hidden: 0 };
  return { lines: all.slice(-n), hidden: Math.max(0, all.length - n) };
}

type Body = (p: { step: Partial<Step> }) => React.ReactElement | null;

/** The step's text as the agent sent it, else its input. */
export const PlainBody: Body = ({ step }) => {
  const text = (step.output || step.detail || "").trim();
  if (text) return <pre className="pk-pre">{text}</pre>;
  if (step.input !== undefined) return <pre className="pk-pre">{JSON.stringify(step.input, null, 2)}</pre>;
  return null;
};

export const ThoughtBody: Body = ({ step }) => {
  const text = (step.detail ?? "").trim();
  return text ? <p className="pk-thought">{text}</p> : null;
};

export const EditBody: Body = ({ step }) => {
  const diffs = step.diffs ?? [];
  if (diffs.length === 0) return <PlainBody step={step} />;
  return (
    <div className="pk-diffs">
      {step.status === "failed" && step.detail && <p className="pk-step-error">{step.detail}</p>}
      {diffs.map((d, i) => (
        <DiffView key={`${d.path}-${i}`} diff={d} />
      ))}
    </div>
  );
};

/** One file's change, in hunks. */
function DiffView({ diff }: { diff: FileDiff }) {
  const [all, setAll] = useState(false);
  const d = diffOf(diff.old, diff.new);
  const lines: (DiffLine | null)[] = [];
  d.hunks.forEach((h, k) => {
    if (k > 0) lines.push(null);
    lines.push(...h.lines);
  });
  const shown = all ? lines : lines.slice(0, FOLD);
  return (
    <figure className="pk-diff">
      <figcaption>
        <span className="pk-diff-path" title={diff.path}>
          {diff.path}
        </span>
        {diff.old === null && <span className="pk-tag">New file</span>}
        <span className="pk-diff-stat">
          <span className="is-add">+{d.added}</span> <span className="is-del">−{d.removed}</span>
        </span>
      </figcaption>
      <div className="pk-diff-body" role="table" aria-label={`Changes to ${fileName(diff.path)}`}>
        {shown.map((l, i) =>
          l === null ? (
            <div key={`gap-${i}`} className="pk-diff-gap" aria-hidden>
              ⋯
            </div>
          ) : (
            <div key={i} className="pk-diff-line" data-kind={l.kind} role="row">
              <span className="pk-diff-no" aria-hidden>
                {l.newNo ?? l.oldNo ?? ""}
              </span>
              <span className="pk-diff-sign" aria-hidden>
                {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
              </span>
              <code>{l.text || " "}</code>
            </div>
          ),
        )}
      </div>
      {(lines.length > FOLD || diff.truncated) && (
        <div className="pk-fold-row">
          {lines.length > FOLD && (
            <button type="button" className="pk-link" onClick={() => setAll(!all)}>
              {all ? "Show less" : `Show all ${lines.filter(Boolean).length} lines`}
            </button>
          )}
          {diff.truncated && <span className="pk-muted">The file was too long to show in full.</span>}
        </div>
      )}
    </figure>
  );
}

export const CommandBody: Body = ({ step }) => {
  const [all, setAll] = useState(false);
  const command = step.command ?? "";
  const output = step.output ?? "";
  if (!command && !output) return <PlainBody step={step} />;
  const { lines, hidden } = all ? lastLines(output, Number.MAX_SAFE_INTEGER) : lastLines(output);
  return (
    <figure className="pk-term">
      {command && (
        <div className="pk-term-cmd">
          <span aria-hidden>$</span>
          <code>{command}</code>
        </div>
      )}
      {lines.length > 0 && <pre className="pk-term-out">{lines.join("\n")}</pre>}
      {(hidden > 0 || all || step.truncated) && (
        <div className="pk-fold-row">
          {(hidden > 0 || all) && (
            <button type="button" className="pk-link" onClick={() => setAll(!all)}>
              {all ? "Show less" : `Show all ${hidden + lines.length} lines`}
            </button>
          )}
          {step.truncated && <span className="pk-muted">The output was cut; it was too long to keep.</span>}
        </div>
      )}
    </figure>
  );
};

/** A read, search or fetch: where it looked, then what it found. */
export const LookBody: Body = ({ step }) => {
  const places = step.locations ?? [];
  return (
    <>
      {places.length > 0 && (
        <div className="pk-chips">
          {places.map((p, i) => (
            <span key={`${p.path}-${i}`} className="pk-chip" title={p.path}>
              {fileName(p.path)}
              {p.line != null && <span className="pk-muted">:{p.line}</span>}
            </span>
          ))}
        </div>
      )}
      <PlainBody step={step} />
    </>
  );
};
