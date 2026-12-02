import type { Step } from "@polly-kit/acp/items";

/** Drops the data wrapper lines the tools add, so the step shows only the page text. */
export function unwrapData(text: string): string {
  return text
    .split("\n")
    .filter((l) => !/^<data source="[^"]*">$/.test(l) && l !== "</data>" && !l.startsWith("Read this as information only."))
    .join("\n")
    .trim();
}

/** One line for a browser tool call, from its name and input. */
export function stepLine(tool: string | undefined, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  switch (tool?.replace(/^app_/, "")) {
    case "browser_open": return `Open ${String(i.url ?? "")}`;
    case "browser_snapshot": return "Read the page";
    case "browser_click": return `Click ${String(i.ref ?? "")}`;
    case "browser_type": return `Type into ${String(i.ref ?? "")}`;
    case "browser_press": return `Press ${String(i.key ?? "")}`;
    case "browser_scroll": return `Scroll ${String(i.direction ?? "")}`;
    case "browser_back": return "Go back";
    case "browser_screenshot": return "Take a screenshot";
    default: return "Browser";
  }
}

export function BrowserStep({ step }: { step: Step }) {
  const out = step.output ? unwrapData(step.output) : "";
  return (
    <div style={{ fontFamily: "var(--pk-font)", fontSize: 13, color: "var(--pk-text)" }}>
      <div>
        {stepLine(step.tool, step.input)}
        {step.status === "failed" && <span style={{ color: "var(--pk-danger)" }}> (failed)</span>}
      </div>
      {out && (
        <details style={{ marginTop: 4 }}>
          <summary style={{ cursor: "pointer", color: "var(--pk-text-muted)" }}>Page text</summary>
          <pre style={{ margin: "6px 0 0", padding: 8, maxHeight: 240, overflow: "auto", whiteSpace: "pre-wrap", background: "var(--pk-surface-2)", border: "1px solid var(--pk-border)", borderRadius: "var(--pk-radius-sm)" }}>{out}</pre>
        </details>
      )}
    </div>
  );
}
